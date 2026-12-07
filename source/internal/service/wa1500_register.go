package service

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/wa1500"
)

const (
	wa1500CacheTTL           = 5 * time.Minute
	wa1500CacheMax           = 200
	wa1500RateWindow         = time.Minute
	wa1500RateMax            = 10
	wa1500MaxQueryRunes      = 100
	shooterSyncLayout        = "2006-01-02T15:04:05Z"
	addEntryRefreshAfter     = 24 * time.Hour
	addEntryRefreshTimeout   = 3 * time.Second
	backgroundRefreshAfter   = 24 * time.Hour
	backgroundSyncInterval   = time.Hour
	backgroundSyncJitter     = 15 * time.Minute
	backgroundSyncBatch      = 20
	backgroundSyncPace       = 2 * time.Second
	shooterRefreshBackoff    = 15 * time.Minute
	backgroundRefreshTimeout = 15 * time.Second
	clubBatchMinShooters     = 2
	clubBatchMinRunes        = 3
	clubCooldownDuration     = 12 * time.Hour
)

var (
	ErrRateLimited   = errors.New("too many wa1500 searches")
	errNotInRegister = errors.New("shooter not found in the wa1500 register")
)

type ShooterImport struct {
	Shooter         repository.Shooter
	UpdateShooterID int64
	CreateNew       bool
}

type ShooterImportResult struct {
	ID      int64
	Created bool
}

type ArchivedShooterError struct {
	Shooter repository.Shooter
}

func (e *ArchivedShooterError) Error() string { return ErrShooterArchived.Error() }

func (e *ArchivedShooterError) Is(target error) bool { return target == ErrShooterArchived }

type NameConflictError struct {
	Candidates []repository.Shooter
}

func (e *NameConflictError) Error() string { return "shooter name matches existing shooters" }

func (e *NameConflictError) Is(target error) bool { return target == ErrConflict }

type wa1500Cached struct {
	results []wa1500.Shooter
	expires time.Time
}

type dueShooter struct {
	shooter repository.Shooter
	order   int
}

type clubBatch struct {
	key        string
	query      string
	firstOrder int
	shooters   []dueShooter
}

type WA1500Register struct {
	repo     *repository.Repository
	changes  *ChangeRecorder
	searcher wa1500.Searcher
	now      func() time.Time
	syncPace time.Duration

	mu           sync.Mutex
	cache        map[string]wa1500Cached
	calls        []time.Time
	backoff      map[int64]time.Time
	clubCooldown map[string]time.Time
}

func NewWA1500Register(repo *repository.Repository, changes *ChangeRecorder, searcher wa1500.Searcher) *WA1500Register {
	return &WA1500Register{
		repo:         repo,
		changes:      changes,
		searcher:     searcher,
		now:          time.Now,
		syncPace:     backgroundSyncPace,
		cache:        map[string]wa1500Cached{},
		backoff:      map[int64]time.Time{},
		clubCooldown: map[string]time.Time{},
	}
}

func WithShooterRegister(r wa1500.Searcher) Option {
	return func(s *Service) { s.wa1500.searcher = r }
}

func WithClock(now func() time.Time) Option {
	return func(s *Service) { s.wa1500.now = now }
}

func WithShooterSyncPace(d time.Duration) Option {
	return func(s *Service) { s.wa1500.syncPace = d }
}

func (s *Service) SearchWA1500(ctx context.Context, query string) ([]wa1500.Shooter, error) {
	return s.wa1500.Search(ctx, query)
}

func (s *Service) ImportShooter(ctx context.Context, in ShooterImport) (ShooterImportResult, error) {
	return s.wa1500.ImportShooter(ctx, in)
}

func (s *Service) RefreshShooter(ctx context.Context, sh repository.Shooter) error {
	return s.wa1500.RefreshShooter(ctx, sh)
}

func (s *Service) SyncDueShooters(ctx context.Context) {
	s.wa1500.SyncDueShooters(ctx)
}

func (s *Service) RunShooterSync(ctx context.Context) {
	s.wa1500.RunSync(ctx)
}

func (r *WA1500Register) Search(ctx context.Context, query string) ([]wa1500.Shooter, error) {
	query = strings.Join(strings.Fields(query), " ")
	if query == "" || len([]rune(query)) > wa1500MaxQueryRunes {
		return nil, ErrInvalid
	}
	if r == nil || r.searcher == nil {
		return nil, wa1500.ErrUpstream
	}
	key := strings.ToLower(query)
	if results, ok := r.cached(key); ok {
		return results, nil
	}
	if !r.allow() {
		return nil, ErrRateLimited
	}
	results, err := r.searcher.Search(ctx, query)
	if err != nil {
		slog.WarnContext(ctx, "wa1500 lookup failed", "error", err)
		return nil, errors.Join(wa1500.ErrUpstream, err)
	}
	if results == nil {
		results = []wa1500.Shooter{}
	}
	r.store(key, results)
	return results, nil
}

func (r *WA1500Register) LookupByWAID(ctx context.Context, waid string) (wa1500.Shooter, error) {
	if r == nil || r.searcher == nil {
		return wa1500.Shooter{}, wa1500.ErrUpstream
	}
	rows, err := r.searcher.Search(ctx, waid)
	if err != nil {
		return wa1500.Shooter{}, errors.Join(wa1500.ErrUpstream, err)
	}
	for _, row := range rows {
		if row.WAID == waid {
			return row, nil
		}
	}
	return wa1500.Shooter{}, ErrWAIDNotFound
}

func (r *WA1500Register) ImportShooter(ctx context.Context, in ShooterImport) (ShooterImportResult, error) {
	sh := in.Shooter
	sh.FirstName, sh.LastName = NormalizeFirstName(sh.FirstName), NormalizeLastName(sh.LastName)
	sh.WAID = strings.TrimSpace(sh.WAID)
	if sh.WAID == "" || !validShooter(sh) || (in.CreateNew && in.UpdateShooterID != 0) {
		return ShooterImportResult{}, ErrInvalid
	}

	existing, err := r.repo.FindShooterByWAID(ctx, sh.WAID)
	switch {
	case err == nil:
		return r.importUpdate(ctx, existing, sh)
	case !errors.Is(err, repository.ErrNotFound):
		return ShooterImportResult{}, mapRepoErr(err)
	}

	if in.CreateNew {
		return r.importCreate(ctx, sh)
	}
	matches, err := r.repo.FindShootersByName(ctx, sh.FirstName, sh.LastName)
	if err != nil {
		return ShooterImportResult{}, err
	}
	if in.UpdateShooterID != 0 {
		for _, m := range matches {
			if m.ID == in.UpdateShooterID {
				return r.importUpdate(ctx, m, sh)
			}
		}
		return ShooterImportResult{}, ErrInvalid
	}
	if len(matches) > 0 {
		return ShooterImportResult{}, &NameConflictError{Candidates: matches}
	}
	return r.importCreate(ctx, sh)
}

func (r *WA1500Register) importUpdate(ctx context.Context, existing, sh repository.Shooter) (ShooterImportResult, error) {
	if existing.Archived {
		return ShooterImportResult{}, &ArchivedShooterError{Shooter: existing}
	}
	id := existing.ID
	sh.ID = id
	if err := r.repo.UpdateShooter(ctx, sh); err != nil {
		return ShooterImportResult{}, mapRepoErr(err)
	}
	if r.changes != nil {
		r.changes.Record(ctx, Change{Audit: AuditEvent{Action: "shooter.update", Target: idTarget("shooter", sh.ID)}, Live: LiveAll, Reemit: &repository.LockedSegmentFilter{ShooterID: sh.ID}})
	}
	r.refreshImported(ctx, id)
	return ShooterImportResult{ID: id}, nil
}

func (r *WA1500Register) importCreate(ctx context.Context, sh repository.Shooter) (ShooterImportResult, error) {
	id, err := r.repo.CreateShooter(ctx, sh)
	if err != nil {
		return ShooterImportResult{}, mapRepoErr(err)
	}
	if r.changes != nil {
		r.changes.Record(ctx, Change{Audit: AuditEvent{Action: "shooter.create", Target: idTarget("shooter", id)}})
	}
	r.refreshImported(ctx, id)
	return ShooterImportResult{ID: id, Created: true}, nil
}

func (r *WA1500Register) refreshImported(ctx context.Context, id int64) {
	if r.searcher == nil {
		return
	}
	sh, err := r.repo.GetShooter(ctx, id)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, addEntryRefreshTimeout)
	defer cancel()
	_ = r.RefreshShooter(ctx, sh)
}

func (r *WA1500Register) RefreshShooter(ctx context.Context, sh repository.Shooter) error {
	if r == nil || r.searcher == nil || sh.WAID == "" {
		return nil
	}
	if r.inBackoff(sh.ID) {
		return errors.New("shooter refresh is backing off")
	}
	err := r.refreshShooter(ctx, sh)
	if err != nil {
		r.setBackoff(sh.ID)
		slog.WarnContext(ctx, "wa1500 shooter refresh failed", "shooter_id", sh.ID, "waid", sh.WAID, "error", err)
	}
	return err
}

func (r *WA1500Register) RefreshStale(ctx context.Context, sh repository.Shooter) (bool, error) {
	if r == nil || r.searcher == nil || sh.WAID == "" || !r.syncedBefore(sh, addEntryRefreshAfter) {
		return false, nil
	}
	return true, r.RefreshShooter(ctx, sh)
}

func (r *WA1500Register) RefreshStaleBestEffort(ctx context.Context, sh repository.Shooter) {
	if r == nil || r.searcher == nil || sh.WAID == "" || !r.syncedBefore(sh, addEntryRefreshAfter) {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, addEntryRefreshTimeout)
	defer cancel()
	_ = r.RefreshShooter(ctx, sh)
}

func (r *WA1500Register) refreshShooter(ctx context.Context, sh repository.Shooter) error {
	rows, err := r.searcher.Search(ctx, sh.WAID)
	if err != nil {
		return err
	}
	var found *wa1500.Shooter
	for i := range rows {
		if rows[i].WAID == sh.WAID {
			found = &rows[i]
			break
		}
	}
	if found == nil {
		return errNotInRegister
	}
	return r.applyRegisterRow(ctx, sh, *found)
}

func (r *WA1500Register) applyRegisterRow(ctx context.Context, sh repository.Shooter, found wa1500.Shooter) error {
	in := repository.ShooterRefresh{
		LastName: NormalizeLastName(found.LastName), FirstName: NormalizeFirstName(found.FirstName),
		Country: strings.TrimSpace(found.Country), Club: strings.TrimSpace(found.Club),
		Classes:  map[string]int{},
		SyncedAt: r.now().UTC().Format(shooterSyncLayout),
	}
	if in.LastName == "" {
		in.LastName = sh.LastName
	}
	if in.FirstName == "" {
		in.FirstName = sh.FirstName
	}
	if in.Country == "" {
		in.Country = sh.Country
	}
	for category, class := range found.Classes {
		if class.Valid() {
			in.Classes[category] = int(class)
		}
	}
	return r.repo.RefreshShooter(ctx, sh.ID, in)
}

func (r *WA1500Register) syncedBefore(sh repository.Shooter, age time.Duration) bool {
	if sh.SyncedAt == "" {
		return true
	}
	at, err := time.Parse(shooterSyncLayout, sh.SyncedAt)
	return err != nil || r.now().Sub(at) > age
}

func (r *WA1500Register) SyncDueShooters(ctx context.Context) {
	if r == nil || r.searcher == nil {
		return
	}
	active, err := r.repo.ListActiveShootersWithWAID(ctx)
	if err != nil {
		slog.WarnContext(ctx, "wa1500 background refresh list failed", "error", err)
		return
	}
	byWAID := make(map[string]repository.Shooter, len(active))
	var due []dueShooter
	for _, sh := range active {
		byWAID[sh.WAID] = sh
		if r.syncedBefore(sh, backgroundRefreshAfter) && !r.inBackoff(sh.ID) {
			due = append(due, dueShooter{shooter: sh, order: len(due)})
		}
	}
	if len(due) == 0 {
		return
	}

	clubGroups := map[string]*clubBatch{}
	var waidQueue []dueShooter
	for _, ds := range due {
		query := strings.TrimSpace(ds.shooter.Club)
		key := strings.ToLower(query)
		if len([]rune(key)) < clubBatchMinRunes || r.inClubCooldown(key) {
			waidQueue = append(waidQueue, ds)
			continue
		}
		g, ok := clubGroups[key]
		if !ok {
			g = &clubBatch{key: key, query: query, firstOrder: ds.order}
			clubGroups[key] = g
		}
		g.shooters = append(g.shooters, ds)
	}

	var batches []*clubBatch
	for _, g := range clubGroups {
		if len(g.shooters) >= clubBatchMinShooters {
			batches = append(batches, g)
		} else {
			waidQueue = append(waidQueue, g.shooters...)
		}
	}
	sort.Slice(batches, func(i, j int) bool {
		if len(batches[i].shooters) != len(batches[j].shooters) {
			return len(batches[i].shooters) > len(batches[j].shooters)
		}
		return batches[i].firstOrder < batches[j].firstOrder
	})

	requests, clubRequests, waidRequests, refreshed, failed := 0, 0, 0, 0, 0
	updatedIDs := map[int64]bool{}
	defer func() {
		if requests > 0 {
			slog.InfoContext(ctx, "wa1500 background refresh",
				"due", len(due), "requests", requests,
				"club_requests", clubRequests, "waid_requests", waidRequests,
				"refreshed", refreshed, "failed", failed)
		}
	}()

	pace := func() bool {
		if requests == 0 || r.syncPace <= 0 {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(r.syncPace):
			return true
		}
	}

	for _, batch := range batches {
		if ctx.Err() != nil || requests >= backgroundSyncBatch {
			return
		}
		var remaining []dueShooter
		for _, ds := range batch.shooters {
			if !updatedIDs[ds.shooter.ID] && !r.inBackoff(ds.shooter.ID) {
				remaining = append(remaining, ds)
			}
		}
		if len(remaining) < clubBatchMinShooters {
			waidQueue = append(waidQueue, remaining...)
			continue
		}
		if !pace() {
			return
		}
		requests++
		clubRequests++
		reqCtx, cancel := context.WithTimeout(ctx, backgroundRefreshTimeout)
		rows, searchErr := r.searcher.Search(reqCtx, batch.query)
		if searchErr != nil {
			cancel()
			failed++
			slog.WarnContext(ctx, "wa1500 club refresh failed", "club", batch.query, "error", searchErr)
			if errors.Is(searchErr, wa1500.ErrResponseTooLarge) {
				r.setClubCooldown(batch.key)
				waidQueue = append(waidQueue, remaining...)
			} else {
				for _, ds := range remaining {
					r.setBackoff(ds.shooter.ID)
				}
			}
			continue
		}
		r.setClubCooldown(batch.key)
		seenWAID := map[string]bool{}
		for _, row := range rows {
			if seenWAID[row.WAID] {
				continue
			}
			seenWAID[row.WAID] = true
			local, ok := byWAID[row.WAID]
			if !ok || updatedIDs[local.ID] {
				continue
			}
			if applyErr := r.applyRegisterRow(reqCtx, local, row); applyErr != nil {
				failed++
				slog.WarnContext(ctx, "wa1500 club refresh save failed", "shooter_id", local.ID, "waid", local.WAID, "error", applyErr)
				continue
			}
			updatedIDs[local.ID] = true
			refreshed++
		}
		cancel()
		for _, ds := range remaining {
			if !updatedIDs[ds.shooter.ID] {
				waidQueue = append(waidQueue, ds)
			}
		}
	}

	sort.Slice(waidQueue, func(i, j int) bool {
		return waidQueue[i].order < waidQueue[j].order
	})
	for _, ds := range waidQueue {
		if ctx.Err() != nil || requests >= backgroundSyncBatch {
			return
		}
		if updatedIDs[ds.shooter.ID] || r.inBackoff(ds.shooter.ID) {
			continue
		}
		if !pace() {
			return
		}
		requests++
		waidRequests++
		reqCtx, cancel := context.WithTimeout(ctx, backgroundRefreshTimeout)
		if r.RefreshShooter(reqCtx, ds.shooter) != nil {
			failed++
		} else {
			updatedIDs[ds.shooter.ID] = true
			refreshed++
		}
		cancel()
	}
}

func (r *WA1500Register) RunSync(ctx context.Context) {
	if r == nil || r.searcher == nil {
		return
	}
	slog.InfoContext(ctx, "wa1500 background refresh started",
		"interval", backgroundSyncInterval.String(),
		"refresh_after", backgroundRefreshAfter.String(),
		"max_jitter", backgroundSyncJitter.String())
	ticker := time.NewTicker(backgroundSyncInterval)
	defer ticker.Stop()
	for {
		if delay := rand.N(backgroundSyncJitter); delay > 0 {
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-timer.C:
			}
		}
		r.SyncDueShooters(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (r *WA1500Register) cached(key string) ([]wa1500.Shooter, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	entry, ok := r.cache[key]
	if !ok || !r.now().Before(entry.expires) {
		delete(r.cache, key)
		return nil, false
	}
	return entry.results, true
}

func (r *WA1500Register) store(key string, results []wa1500.Shooter) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	if len(r.cache) >= wa1500CacheMax {
		for k, e := range r.cache {
			if !now.Before(e.expires) {
				delete(r.cache, k)
			}
		}
		if len(r.cache) >= wa1500CacheMax {
			clear(r.cache)
		}
	}
	r.cache[key] = wa1500Cached{results: results, expires: now.Add(wa1500CacheTTL)}
}

func (r *WA1500Register) allow() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	kept := r.calls[:0]
	for _, t := range r.calls {
		if now.Sub(t) < wa1500RateWindow {
			kept = append(kept, t)
		}
	}
	r.calls = kept
	if len(r.calls) >= wa1500RateMax {
		return false
	}
	r.calls = append(r.calls, now)
	return true
}

func (r *WA1500Register) inBackoff(id int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	until, ok := r.backoff[id]
	if !ok {
		return false
	}
	if !r.now().Before(until) {
		delete(r.backoff, id)
		return false
	}
	return true
}

func (r *WA1500Register) setBackoff(id int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.backoff == nil {
		r.backoff = map[int64]time.Time{}
	}
	r.backoff[id] = r.now().Add(shooterRefreshBackoff)
}

func (r *WA1500Register) inClubCooldown(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	until, ok := r.clubCooldown[key]
	if !ok {
		return false
	}
	if !r.now().Before(until) {
		delete(r.clubCooldown, key)
		return false
	}
	return true
}

func (r *WA1500Register) setClubCooldown(key string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.clubCooldown == nil {
		r.clubCooldown = map[string]time.Time{}
	}
	r.clubCooldown[key] = r.now().Add(clubCooldownDuration)
}

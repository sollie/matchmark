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
	shooterSyncLayout       = "2006-01-02T15:04:05Z"
	addEntryRefreshAfter    = 24 * time.Hour
	addEntryRefreshTimeout  = 3 * time.Second
	backgroundRefreshAfter  = 24 * time.Hour
	backgroundSyncInterval  = time.Hour
	backgroundSyncJitter    = 15 * time.Minute
	backgroundSyncBatch     = 20
	backgroundSyncPace      = 2 * time.Second
	shooterRefreshBackoff   = 15 * time.Minute
	backgroundRefreshTimout = 15 * time.Second
	clubBatchMinShooters    = 2
	clubBatchMinRunes       = 3
	clubCooldownDuration    = 12 * time.Hour
)

var errNotInRegister = errors.New("shooter not found in the wa1500 register")

type shooterSync struct {
	mu           sync.Mutex
	backoff      map[int64]time.Time
	clubCooldown map[string]time.Time
}

func WithShooterRegister(r wa1500.Searcher) Option {
	return func(s *Service) { s.register = r }
}

func WithClock(now func() time.Time) Option {
	return func(s *Service) { s.now = now }
}

func WithShooterSyncPace(d time.Duration) Option {
	return func(s *Service) { s.syncPace = d }
}

func (s *Service) RefreshShooter(ctx context.Context, sh repository.Shooter) error {
	if s.register == nil || sh.WAID == "" {
		return nil
	}
	if s.inBackoff(sh.ID) {
		return errors.New("shooter refresh is backing off")
	}
	err := s.refreshShooter(ctx, sh)
	if err != nil {
		s.setBackoff(sh.ID)
		slog.WarnContext(ctx, "wa1500 shooter refresh failed", "shooter_id", sh.ID, "waid", sh.WAID, "error", err)
	}
	return err
}

func (s *Service) refreshShooter(ctx context.Context, sh repository.Shooter) error {
	rows, err := s.register.Search(ctx, sh.WAID)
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
	return s.applyRegisterRow(ctx, sh, *found)
}

func (s *Service) applyRegisterRow(ctx context.Context, sh repository.Shooter, found wa1500.Shooter) error {
	in := repository.ShooterRefresh{
		LastName: NormalizeLastName(found.LastName), FirstName: NormalizeFirstName(found.FirstName),
		Country: strings.TrimSpace(found.Country), Club: strings.TrimSpace(found.Club),
		Classes:  map[string]int{},
		SyncedAt: s.now().UTC().Format(shooterSyncLayout),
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
	return s.repo.RefreshShooter(ctx, sh.ID, in)
}

func (s *Service) refreshStaleShooter(ctx context.Context, sh repository.Shooter) {
	if s.register == nil || sh.WAID == "" || !s.syncedBefore(sh, addEntryRefreshAfter) {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, addEntryRefreshTimeout)
	defer cancel()
	_ = s.RefreshShooter(ctx, sh)
}

func (s *Service) syncedBefore(sh repository.Shooter, age time.Duration) bool {
	if sh.SyncedAt == "" {
		return true
	}
	at, err := time.Parse(shooterSyncLayout, sh.SyncedAt)
	return err != nil || s.now().Sub(at) > age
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

func (s *Service) SyncDueShooters(ctx context.Context) {
	if s.register == nil {
		return
	}
	active, err := s.repo.ListActiveShootersWithWAID(ctx)
	if err != nil {
		slog.WarnContext(ctx, "wa1500 background refresh list failed", "error", err)
		return
	}
	byWAID := make(map[string]repository.Shooter, len(active))
	var due []dueShooter
	for _, sh := range active {
		byWAID[sh.WAID] = sh
		if s.syncedBefore(sh, backgroundRefreshAfter) && !s.inBackoff(sh.ID) {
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
		if len([]rune(key)) < clubBatchMinRunes || s.inClubCooldown(key) {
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
		if requests == 0 || s.syncPace <= 0 {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(s.syncPace):
			return true
		}
	}

	for _, batch := range batches {
		if ctx.Err() != nil || requests >= backgroundSyncBatch {
			return
		}
		var remaining []dueShooter
		for _, ds := range batch.shooters {
			if !updatedIDs[ds.shooter.ID] && !s.inBackoff(ds.shooter.ID) {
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
		reqCtx, cancel := context.WithTimeout(ctx, backgroundRefreshTimout)
		rows, searchErr := s.register.Search(reqCtx, batch.query)
		if searchErr != nil {
			cancel()
			failed++
			slog.WarnContext(ctx, "wa1500 club refresh failed", "club", batch.query, "error", searchErr)
			if errors.Is(searchErr, wa1500.ErrResponseTooLarge) {
				s.setClubCooldown(batch.key)
				waidQueue = append(waidQueue, remaining...)
			} else {
				for _, ds := range remaining {
					s.setBackoff(ds.shooter.ID)
				}
			}
			continue
		}
		s.setClubCooldown(batch.key)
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
			if applyErr := s.applyRegisterRow(reqCtx, local, row); applyErr != nil {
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
		if updatedIDs[ds.shooter.ID] || s.inBackoff(ds.shooter.ID) {
			continue
		}
		if !pace() {
			return
		}
		requests++
		waidRequests++
		reqCtx, cancel := context.WithTimeout(ctx, backgroundRefreshTimout)
		if s.RefreshShooter(reqCtx, ds.shooter) != nil {
			failed++
		} else {
			updatedIDs[ds.shooter.ID] = true
			refreshed++
		}
		cancel()
	}
}

func (s *Service) RunShooterSync(ctx context.Context) {
	if s.register == nil {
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
		s.SyncDueShooters(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Service) inBackoff(id int64) bool {
	s.sync.mu.Lock()
	defer s.sync.mu.Unlock()
	until, ok := s.sync.backoff[id]
	if !ok {
		return false
	}
	if !s.now().Before(until) {
		delete(s.sync.backoff, id)
		return false
	}
	return true
}

func (s *Service) setBackoff(id int64) {
	s.sync.mu.Lock()
	defer s.sync.mu.Unlock()
	if s.sync.backoff == nil {
		s.sync.backoff = map[int64]time.Time{}
	}
	s.sync.backoff[id] = s.now().Add(shooterRefreshBackoff)
}

func (s *Service) inClubCooldown(key string) bool {
	s.sync.mu.Lock()
	defer s.sync.mu.Unlock()
	until, ok := s.sync.clubCooldown[key]
	if !ok {
		return false
	}
	if !s.now().Before(until) {
		delete(s.sync.clubCooldown, key)
		return false
	}
	return true
}

func (s *Service) setClubCooldown(key string) {
	s.sync.mu.Lock()
	defer s.sync.mu.Unlock()
	if s.sync.clubCooldown == nil {
		s.sync.clubCooldown = map[string]time.Time{}
	}
	s.sync.clubCooldown[key] = s.now().Add(clubCooldownDuration)
}

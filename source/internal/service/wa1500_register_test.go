package service_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/sollie/matchmark/internal/db"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

type fakeWA1500Searcher struct {
	mu          sync.Mutex
	results     []wa1500.Shooter
	err         error
	byQuery     func(string) ([]wa1500.Shooter, error)
	queries     []string
	hadDeadline bool
}

func (f *fakeWA1500Searcher) Search(ctx context.Context, q string) ([]wa1500.Shooter, error) {
	_, ok := ctx.Deadline()
	f.mu.Lock()
	f.queries = append(f.queries, q)
	f.hadDeadline = ok
	fn, results, err := f.byQuery, f.results, f.err
	f.mu.Unlock()
	if fn != nil {
		return fn(q)
	}
	return results, err
}

func (f *fakeWA1500Searcher) calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.queries)
}

func (f *fakeWA1500Searcher) recordedQueries() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, len(f.queries))
	copy(out, f.queries)
	return out
}

func (f *fakeWA1500Searcher) set(results []wa1500.Shooter, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.results, f.err = results, err
}

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func newTestClock() *testClock {
	return &testClock{now: time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)}
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newWA1500TestService(t *testing.T, searcher wa1500.Searcher) (*service.Service, *repository.Repository, *testClock) {
	t.Helper()
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	repo := repository.New(conn)
	clock := newTestClock()
	opts := []service.Option{
		service.WithClock(clock.Now),
		service.WithShooterSyncPace(0),
	}
	if searcher != nil {
		opts = append(opts, service.WithShooterRegister(searcher))
	}
	return service.New(repo, opts...), repo, clock
}

func TestWA1500SearchCachesAndExpires(t *testing.T) {
	fake := &fakeWA1500Searcher{
		results: []wa1500.Shooter{{WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "CCSC"}},
	}
	svc, _, clock := newWA1500TestService(t, fake)
	ctx := context.Background()

	got, err := svc.SearchWA1500(ctx, "  Mike   Anderson ")
	if err != nil || len(got) != 1 || got[0].WAID != "3289" {
		t.Fatalf("first search: got %v err %v", got, err)
	}
	if fake.calls() != 1 || fake.recordedQueries()[0] != "Mike Anderson" {
		t.Fatalf("queries: %v", fake.recordedQueries())
	}

	got, err = svc.SearchWA1500(ctx, "mike anderson")
	if err != nil || len(got) != 1 || fake.calls() != 1 {
		t.Fatalf("cached search: got %v err %v calls %d", got, err, fake.calls())
	}

	clock.Advance(6 * time.Minute)
	got, err = svc.SearchWA1500(ctx, "mike anderson")
	if err != nil || len(got) != 1 || fake.calls() != 2 {
		t.Fatalf("after ttl: got %v err %v calls %d", got, err, fake.calls())
	}
}

func TestWA1500SearchRateLimitsAndRecovers(t *testing.T) {
	fake := &fakeWA1500Searcher{}
	svc, _, clock := newWA1500TestService(t, fake)
	ctx := context.Background()

	for i := 0; i < 10; i++ {
		if _, err := svc.SearchWA1500(ctx, fmt.Sprintf("query-%d", i)); err != nil {
			t.Fatalf("call %d: %v", i, err)
		}
	}
	if _, err := svc.SearchWA1500(ctx, "query-10"); !errors.Is(err, service.ErrRateLimited) {
		t.Fatalf("expected ErrRateLimited, got %v", err)
	}

	clock.Advance(time.Minute)
	if _, err := svc.SearchWA1500(ctx, "query-10"); err != nil {
		t.Fatalf("after window: %v", err)
	}
}

func TestWA1500SearchValidationAndErrors(t *testing.T) {
	fake := &fakeWA1500Searcher{err: errors.New("boom")}
	svc, _, _ := newWA1500TestService(t, fake)
	ctx := context.Background()

	if _, err := svc.SearchWA1500(ctx, "   "); !errors.Is(err, service.ErrInvalid) {
		t.Fatalf("empty query: %v", err)
	}
	if _, err := svc.SearchWA1500(ctx, strings.Repeat("a", 101)); !errors.Is(err, service.ErrInvalid) {
		t.Fatalf("long query: %v", err)
	}
	if _, err := svc.SearchWA1500(ctx, "anderson"); !errors.Is(err, wa1500.ErrUpstream) {
		t.Fatalf("upstream error: %v", err)
	}

	unconfigured, _, _ := newWA1500TestService(t, nil)
	if _, err := unconfigured.SearchWA1500(ctx, "anderson"); !errors.Is(err, wa1500.ErrUpstream) {
		t.Fatalf("nil searcher: %v", err)
	}
}

func TestWA1500ImportOutcomesAndRefresh(t *testing.T) {
	fake := &fakeWA1500Searcher{
		results: []wa1500.Shooter{{
			WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "CCSC",
			Classes: map[string]wa1500.Classification{"Revolver 1500": wa1500.Master},
		}},
	}
	svc, repo, _ := newWA1500TestService(t, fake)
	ctx := context.Background()

	res, err := svc.ImportShooter(ctx, service.ShooterImport{
		Shooter: repository.Shooter{WAID: " 3289 ", FirstName: "  mike ", LastName: "anderson", Country: "Canada", Club: "Old"},
	})
	if err != nil || !res.Created {
		t.Fatalf("create import: res %+v err %v", res, err)
	}
	sh, err := repo.GetShooter(ctx, res.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sh.FirstName != "Mike" || sh.LastName != "ANDERSON" || sh.Club != "CCSC" || sh.Classes["Revolver 1500"] != int(wa1500.Master) {
		t.Fatalf("imported shooter: %+v", sh)
	}

	fake.set(nil, wa1500.ErrUpstream)
	upd, err := svc.ImportShooter(ctx, service.ShooterImport{
		Shooter: repository.Shooter{WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "Updated Club"},
	})
	if err != nil || upd.Created || upd.ID != res.ID {
		t.Fatalf("waid update import: res %+v err %v", upd, err)
	}
	sh, err = repo.GetShooter(ctx, res.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sh.Club != "Updated Club" || sh.Classes["Revolver 1500"] != int(wa1500.Master) {
		t.Fatalf("after failed refresh on update: %+v", sh)
	}

	if _, err := svc.ArchiveShooter(ctx, res.ID); err != nil {
		t.Fatal(err)
	}
	_, err = svc.ImportShooter(ctx, service.ShooterImport{
		Shooter: repository.Shooter{WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "CCSC"},
	})
	var archivedErr *service.ArchivedShooterError
	if !errors.As(err, &archivedErr) || archivedErr.Shooter.ID != res.ID {
		t.Fatalf("expected ArchivedShooterError, got %v", err)
	}

	manualID, err := svc.CreateShooter(ctx, repository.Shooter{FirstName: "Jane", LastName: "DOE", Country: "Norway", Club: "Local"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = svc.ImportShooter(ctx, service.ShooterImport{
		Shooter: repository.Shooter{WAID: "5555", FirstName: "jane", LastName: "doe", Country: "Norway", Club: "Remote"},
	})
	var conflictErr *service.NameConflictError
	if !errors.As(err, &conflictErr) || len(conflictErr.Candidates) != 1 || conflictErr.Candidates[0].ID != manualID {
		t.Fatalf("expected NameConflictError, got %v", err)
	}

	resolved, err := svc.ImportShooter(ctx, service.ShooterImport{
		Shooter:         repository.Shooter{WAID: "5555", FirstName: "Jane", LastName: "DOE", Country: "Norway", Club: "Remote"},
		UpdateShooterID: manualID,
	})
	if err != nil || resolved.Created || resolved.ID != manualID {
		t.Fatalf("resolve conflict update: %+v %v", resolved, err)
	}

	second, err := svc.ImportShooter(ctx, service.ShooterImport{
		Shooter:   repository.Shooter{WAID: "6666", FirstName: "Jane", LastName: "DOE", Country: "Norway", Club: "Other"},
		CreateNew: true,
	})
	if err != nil || !second.Created || second.ID == manualID {
		t.Fatalf("resolve conflict create_new: %+v %v", second, err)
	}
}

func TestWA1500RefreshRetentionAndBackoff(t *testing.T) {
	fake := &fakeWA1500Searcher{
		results: []wa1500.Shooter{{
			WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "CCSC",
			Classes: map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert, "Pistol 1500": wa1500.Marksman},
		}},
	}
	svc, repo, clock := newWA1500TestService(t, fake)
	ctx := context.Background()

	id, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Norway", Club: "Local"})
	if err != nil {
		t.Fatal(err)
	}
	sh, err := repo.GetShooter(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RefreshShooter(ctx, sh); err != nil {
		t.Fatalf("first refresh: %v", err)
	}

	fake.set(nil, wa1500.ErrUpstream)
	sh, _ = repo.GetShooter(ctx, id)
	if err := svc.RefreshShooter(ctx, sh); err == nil {
		t.Fatalf("expected error on upstream failure")
	}
	if err := svc.RefreshShooter(ctx, sh); err == nil {
		t.Fatalf("expected backoff error")
	}
	if fake.calls() != 2 {
		t.Fatalf("expected 2 upstream calls (backoff suppressed 3rd), got %d", fake.calls())
	}

	sh, _ = repo.GetShooter(ctx, id)
	if sh.Club != "CCSC" || sh.Classes["Revolver 1500"] != int(wa1500.Expert) || sh.Classes["Pistol 1500"] != int(wa1500.Marksman) {
		t.Fatalf("failure corrupted local data: %+v", sh)
	}

	clock.Advance(16 * time.Minute)
	fake.set([]wa1500.Shooter{{
		WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Canada", Club: "CCSC",
		Classes: map[string]wa1500.Classification{"Revolver 1500": wa1500.Master},
	}}, nil)
	if err := svc.RefreshShooter(ctx, sh); err != nil {
		t.Fatalf("refresh after backoff: %v", err)
	}
	sh, _ = repo.GetShooter(ctx, id)
	if sh.Classes["Revolver 1500"] != int(wa1500.Master) || sh.Classes["Pistol 1500"] != int(wa1500.Marksman) {
		t.Fatalf("missing class should retain old value: %+v", sh.Classes)
	}
}

func TestWA1500BackgroundClubBatchAndCooldown(t *testing.T) {
	fake := &fakeWA1500Searcher{}
	fake.byQuery = func(q string) ([]wa1500.Shooter, error) {
		if q == "Nordic Club" {
			return []wa1500.Shooter{
				{WAID: "1001", FirstName: "Alice", LastName: "ONE", Country: "Norway", Club: "Nordic Club", Classes: map[string]wa1500.Classification{"Revolver 1500": wa1500.Master}},
				{WAID: "1002", FirstName: "Bob", LastName: "TWO", Country: "Norway", Club: "Nordic Club", Classes: map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert}},
			}, nil
		}
		return nil, nil
	}
	svc, repo, clock := newWA1500TestService(t, fake)
	ctx := context.Background()

	id1, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "1001", FirstName: "Alice", LastName: "ONE", Country: "Norway", Club: "Nordic Club"})
	if err != nil {
		t.Fatal(err)
	}
	id2, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "1002", FirstName: "Bob", LastName: "TWO", Country: "Norway", Club: "Nordic Club"})
	if err != nil {
		t.Fatal(err)
	}

	svc.SyncDueShooters(ctx)
	if qs := fake.recordedQueries(); len(qs) != 1 || qs[0] != "Nordic Club" {
		t.Fatalf("expected single club query, got %v", qs)
	}
	sh1, _ := repo.GetShooter(ctx, id1)
	sh2, _ := repo.GetShooter(ctx, id2)
	if sh1.Classes["Revolver 1500"] != int(wa1500.Master) || sh2.Classes["Revolver 1500"] != int(wa1500.Expert) {
		t.Fatalf("club batch did not update both shooters: %+v %+v", sh1.Classes, sh2.Classes)
	}

	if _, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "1003", FirstName: "Carl", LastName: "THREE", Country: "Norway", Club: "Nordic Club"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "1004", FirstName: "Dana", LastName: "FOUR", Country: "Norway", Club: "Nordic Club"}); err != nil {
		t.Fatal(err)
	}

	svc.SyncDueShooters(ctx)
	qs := fake.recordedQueries()
	if len(qs) != 3 || qs[1] != "1003" || qs[2] != "1004" {
		t.Fatalf("during club cooldown expected individual WAID lookups, got %v", qs)
	}

	clock.Advance(25 * time.Hour)
	svc.SyncDueShooters(ctx)
	qs = fake.recordedQueries()
	if len(qs) < 4 || qs[3] != "Nordic Club" {
		t.Fatalf("after 12h cooldown expected club query again, got %v", qs)
	}
}

func TestOfficialStaleRefreshUsesBoundedTimeoutAndFallsBack(t *testing.T) {
	fake := &fakeWA1500Searcher{err: wa1500.ErrUpstream}
	svc, repo, _ := newWA1500TestService(t, fake)
	ctx := context.Background()

	if _, err := svc.CreateShooter(ctx, repository.Shooter{WAID: "3289", FirstName: "Mike", LastName: "ANDERSON", Country: "Norway", Club: "Local"}); err != nil {
		t.Fatal(err)
	}
	matchID, err := svc.CreateMatch(ctx, repository.Match{
		Name:     "Club Match",
		Date:     "2026-06-01",
		Course:   "150",
		Referees: []repository.Official{{WAID: "3289"}},
	})
	if err != nil {
		t.Fatalf("create match with stale official on upstream failure: %v", err)
	}
	if !fake.hadDeadline {
		t.Fatal("stale official refresh did not set a bounded context deadline")
	}
	if fake.calls() != 1 {
		t.Fatalf("expected 1 upstream call, got %d", fake.calls())
	}
	m, err := repo.GetMatch(ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Referees) != 1 || m.Referees[0].Name != "Mike ANDERSON" {
		t.Fatalf("referees = %+v, want Mike ANDERSON", m.Referees)
	}
}


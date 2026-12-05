package handler_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/sollie/matchmark/internal/apitest"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

type fakeRegister struct {
	mu      sync.Mutex
	rows    []wa1500.Shooter
	err     error
	byQuery func(string) ([]wa1500.Shooter, error)
	queries []string
}

func (f *fakeRegister) Search(_ context.Context, q string) ([]wa1500.Shooter, error) {
	f.mu.Lock()
	f.queries = append(f.queries, q)
	fn, rows, err := f.byQuery, f.rows, f.err
	f.mu.Unlock()
	if fn != nil {
		return fn(q)
	}
	return rows, err
}

func (f *fakeRegister) recordedQueries() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, len(f.queries))
	copy(out, f.queries)
	return out
}

func (f *fakeRegister) resetQueries() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.queries = nil
}

func (f *fakeRegister) set(rows []wa1500.Shooter, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rows, f.err = rows, err
}

func (f *fakeRegister) calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.queries)
}

func registerShooter(waid, last, club string, classes map[string]wa1500.Classification) wa1500.Shooter {
	return wa1500.Shooter{WAID: waid, LastName: last, FirstName: "Mike", Country: "Canada", Club: club, Classes: classes}
}

func newRegisterEnv(t *testing.T, fake *fakeRegister) *apitest.Env {
	t.Helper()
	return apitest.NewAdminWithService(t, []service.Option{service.WithShooterRegister(fake), service.WithShooterSyncPace(0)})
}

func createShooter(env *apitest.Env, waid string) int {
	body := map[string]any{"last_name": "ANDERSON", "first_name": "Mike", "country": "Norway", "club": "Local"}
	if waid != "" {
		body["waid"] = waid
	}
	return env.ID("POST", "/api/shooters", body)
}

func addToMatch(env *apitest.Env, match, shooter int, category string, lane int) (int, map[string]any) {
	return env.Do("POST", fmt.Sprintf("/api/matches/%d/entries", match), map[string]any{"shooter_id": shooter, "category": category, "lane": lane})
}

func newMatch(env *apitest.Env) int {
	return env.ID("POST", "/api/matches", map[string]any{"name": "Club Match", "date": "2026-05-01", "course": "150"})
}

func classOf(t *testing.T, env *apitest.Env, shooter int, category string) any {
	t.Helper()
	_, got := env.Do("GET", fmt.Sprintf("/api/shooters/%d", shooter), nil)
	classes, _ := got["classifications"].(map[string]any)
	return classes[category]
}

func TestAddEntryRefreshesStaleShooterFromRegister(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{
		registerShooter("33289", "DECOY", "Other", map[string]wa1500.Classification{"Revolver 1500": wa1500.HighMaster}),
		registerShooter("3289", "anderson", "CCSC", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master, "Carbine 1500": wa1500.Unclassified}),
	}, nil)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	match := newMatch(env)

	if status, out := addToMatch(env, match, shooter, "Revolver 1500", 1); status != http.StatusCreated {
		t.Fatalf("add: %d %v", status, out)
	}
	_, got := env.Do("GET", fmt.Sprintf("/api/shooters/%d", shooter), nil)
	revolver := got["classifications"].(map[string]any)["Revolver 1500"].(map[string]any)
	if revolver["value"] != float64(4) || revolver["name"] != "Master" {
		t.Fatalf("revolver %v", revolver)
	}
	carbine := got["classifications"].(map[string]any)["Carbine 1500"].(map[string]any)
	if carbine["value"] != float64(0) || carbine["name"] != "Unclassified" {
		t.Fatalf("carbine %v", carbine)
	}
	if _, ok := got["classifications"].(map[string]any)["Pistol 1500"]; ok {
		t.Fatalf("unfetched category present: %v", got["classifications"])
	}
	if got["club"] != "CCSC" || got["last_name"] != "ANDERSON" || got["country"] != "Canada" || got["wa1500_synced_at"] == nil {
		t.Fatalf("overwritten fields %v", got)
	}
}

func TestAddEntryDoesNotRefreshFreshShooter(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", nil)}, nil)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	match := newMatch(env)
	other := newMatch(env)
	addToMatch(env, match, shooter, "Revolver 1500", 1)
	env.Advance(23 * time.Hour)
	env.Login()
	addToMatch(env, other, shooter, "Revolver 1500", 1)
	if fake.calls() != 1 {
		t.Fatalf("calls %d", fake.calls())
	}
	env.Advance(2 * time.Hour)
	env.Login()
	third := newMatch(env)
	addToMatch(env, third, shooter, "Revolver 1500", 1)
	if fake.calls() != 2 {
		t.Fatalf("calls after 25h %d", fake.calls())
	}
}

func TestAddEntrySurvivesRegisterFailure(t *testing.T) {
	fake := &fakeRegister{}
	fake.set(nil, wa1500.ErrUpstream)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	match := newMatch(env)
	if status, out := addToMatch(env, match, shooter, "Revolver 1500", 1); status != http.StatusCreated {
		t.Fatalf("add: %d %v", status, out)
	}
	_, got := env.Do("GET", fmt.Sprintf("/api/shooters/%d", shooter), nil)
	if got["club"] != "Local" || got["wa1500_synced_at"] != nil {
		t.Fatalf("stored changed after failure: %v", got)
	}
}

func TestRefreshWithoutExactWAIDMatchIsAFailure(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("32890", "OTHER", "X", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master})}, nil)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	if status, _ := addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1); status != http.StatusCreated {
		t.Fatalf("status %d", status)
	}
	_, got := env.Do("GET", fmt.Sprintf("/api/shooters/%d", shooter), nil)
	if got["last_name"] != "ANDERSON" || got["wa1500_synced_at"] != nil || classOf(t, env, shooter, "Revolver 1500") != nil {
		t.Fatalf("stored %v", got)
	}
}

func TestRefreshKeepsOldValueForMissingOrUnknownClass(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert, "Pistol 1500": wa1500.Marksman})}, nil)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1)

	env.Advance(48 * time.Hour)
	env.Login()
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master})}, nil)
	addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1)

	if v := classOf(t, env, shooter, "Revolver 1500").(map[string]any)["value"]; v != float64(4) {
		t.Fatalf("revolver %v", v)
	}
	if v := classOf(t, env, shooter, "Pistol 1500").(map[string]any)["value"]; v != float64(1) {
		t.Fatalf("pistol kept %v", v)
	}
}

func TestShooterWithoutWAIDIsNeverRefreshed(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", nil)}, nil)
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "")
	if status, _ := addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1); status != http.StatusCreated || fake.calls() != 0 {
		t.Fatalf("status %d calls %d", status, fake.calls())
	}
}

func TestFailedRefreshIsBackedOff(t *testing.T) {
	fake := &fakeRegister{}
	fake.set(nil, errors.New("boom"))
	env := newRegisterEnv(t, fake)
	shooter := createShooter(env, "3289")
	addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1)
	addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1)
	if fake.calls() != 1 {
		t.Fatalf("calls %d", fake.calls())
	}
	env.Advance(time.Hour)
	env.Login()
	addToMatch(env, newMatch(env), shooter, "Revolver 1500", 1)
	if fake.calls() != 2 {
		t.Fatalf("calls after backoff %d", fake.calls())
	}
}

func TestImportStoresClassifications(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", map[string]wa1500.Classification{"Pistol Optical Sight 1500": wa1500.Sharpshooter})}, nil)
	env := newRegisterEnv(t, fake)
	status, out := env.Do("POST", "/api/shooters/import", importBody(nil))
	if status != http.StatusCreated {
		t.Fatalf("import %d %v", status, out)
	}
	if v := classOf(t, env, int(out["id"].(float64)), "Pistol Optical Sight 1500").(map[string]any)["name"]; v != "Sharpshooter" {
		t.Fatalf("pistol os %v", v)
	}
}

func TestImportSurvivesRegisterFailure(t *testing.T) {
	fake := &fakeRegister{}
	fake.set(nil, wa1500.ErrUpstream)
	env := newRegisterEnv(t, fake)
	if status, out := env.Do("POST", "/api/shooters/import", importBody(nil)); status != http.StatusCreated {
		t.Fatalf("import %d %v", status, out)
	}
}

func TestBackgroundBatchRefreshesDueShootersOnly(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("3289", "ANDERSON", "CCSC", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert})}, nil)
	env := newRegisterEnv(t, fake)
	due := createShooter(env, "3289")
	archived := env.ID("POST", "/api/shooters", map[string]any{"last_name": "OLD", "first_name": "A", "country": "N", "club": "C", "waid": "5"})
	noWAID := env.ID("POST", "/api/shooters", map[string]any{"last_name": "NONE", "first_name": "A", "country": "N", "club": "C"})
	env.Do("POST", fmt.Sprintf("/api/shooters/%d/archive", archived), nil)

	env.RunShooterSyncBatch()
	if classOf(t, env, due, "Revolver 1500") == nil {
		t.Fatal("due shooter not refreshed")
	}
	if classOf(t, env, archived, "Revolver 1500") != nil || classOf(t, env, noWAID, "Revolver 1500") != nil {
		t.Fatal("archived or WAID-less shooter refreshed")
	}
	calls := fake.calls()
	env.Advance(6 * 24 * time.Hour)
	env.Login()
	env.RunShooterSyncBatch()
	if fake.calls() != calls {
		t.Fatal("refreshed before 7 days")
	}
	env.Advance(2 * 24 * time.Hour)
	env.Login()
	env.RunShooterSyncBatch()
	if fake.calls() != calls+1 {
		t.Fatalf("calls %d want %d", fake.calls(), calls+1)
	}
}

func TestResultsShowClassForEntryCategory(t *testing.T) {
	fake := &fakeRegister{}
	fake.set([]wa1500.Shooter{registerShooter("1001", "ALPHA", "Club", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master, "Pistol 1500": wa1500.Marksman})}, nil)
	f := newFixture(t, "150")
	f.env = newRegisterEnv(t, fake)
	f.comp = newMatch(f.env)
	revolver := f.addShooterEntry(t, "ALPHA", "1001", "Revolver 1500", 1)
	f.addShooterEntry(t, "Echo", "", "Pistol 1500", 2)
	f.activate(t)
	f.scoreAccepted(t, revolver, 1, map[string]any{"x": 24})
	f.finishActive(t)

	f.env.Do("PUT", fmt.Sprintf("/api/matches/%d/visibility", f.comp), map[string]any{"show_names": true})
	_, public := publicGet(t, f, resultsPath(f))
	pub := public["categories"].([]any)
	class := pub[0].(map[string]any)["groups"].([]any)[0].(map[string]any)["rows"].([]any)[0].(map[string]any)["classification"].(map[string]any)
	if class["value"] != float64(4) || class["name"] != "Master" {
		t.Fatalf("revolver row class %v", class)
	}
	if pistol := pub[1].(map[string]any)["groups"].([]any)[0].(map[string]any)["rows"].([]any)[0].(map[string]any); pistol["classification"] != nil {
		t.Fatalf("shooter without WAID has class %v", pistol)
	}
}

func createClubShooter(env *apitest.Env, last, waid, club string) int {
	body := map[string]any{"last_name": last, "first_name": "Test", "country": "Norway", "club": club}
	if waid != "" {
		body["waid"] = waid
	}
	return env.ID("POST", "/api/shooters", body)
}

func TestBackgroundClubBatchAndOpportunisticRefresh(t *testing.T) {
	fake := &fakeRegister{
		byQuery: func(q string) ([]wa1500.Shooter, error) {
			switch q {
			case "Oslo PK":
				return []wa1500.Shooter{
					registerShooter("101", "ONE", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert}),
					registerShooter("102", "TWO", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master}),
					registerShooter("103", "THREE", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.HighMaster}),
					registerShooter("104", "ARCHIVED", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master}),
					registerShooter("999", "FOREIGN", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Marksman}),
				}, nil
			case "201":
				return []wa1500.Shooter{registerShooter("201", "SOLO", "Bergen PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Marksman})}, nil
			case "301":
				return []wa1500.Shooter{registerShooter("301", "NOCLUB", "", map[string]wa1500.Classification{"Revolver 1500": wa1500.Sharpshooter})}, nil
			case "401":
				return []wa1500.Shooter{registerShooter("401", "SHORTA", "PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Marksman})}, nil
			case "402":
				return []wa1500.Shooter{registerShooter("402", "SHORTB", "PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert})}, nil
			default:
				return nil, nil
			}
		},
	}
	env := newRegisterEnv(t, fake)
	noclub := createClubShooter(env, "NOCLUB", "301", "Temp Club")
	addToMatch(env, newMatch(env), noclub, "Revolver 1500", 1)
	env.Advance(6 * 24 * time.Hour)
	env.Login()

	fresh := createClubShooter(env, "THREE", "103", "Oslo PK")
	fake.byQuery = func(prev func(string) ([]wa1500.Shooter, error)) func(string) ([]wa1500.Shooter, error) {
		return func(q string) ([]wa1500.Shooter, error) {
			if q == "103" {
				return []wa1500.Shooter{registerShooter("103", "THREE", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Marksman})}, nil
			}
			return prev(q)
		}
	}(fake.byQuery)
	addToMatch(env, newMatch(env), fresh, "Revolver 1500", 1)
	env.Advance(2 * 24 * time.Hour)
	env.Login()
	fake.resetQueries()

	due1 := createClubShooter(env, "ONE", "101", "Oslo PK")
	due2 := createClubShooter(env, "TWO", "102", "oslo pk")
	archived := createClubShooter(env, "ARCHIVED", "104", "Oslo PK")
	env.Do("POST", fmt.Sprintf("/api/shooters/%d/archive", archived), nil)
	solo := createClubShooter(env, "SOLO", "201", "Bergen PK")
	short1 := createClubShooter(env, "SHORTA", "401", "PK")
	short2 := createClubShooter(env, "SHORTB", "402", "PK")

	env.RunShooterSyncBatch()

	gotQueries := fake.recordedQueries()
	wantQueries := []string{"Oslo PK", "201", "401", "402", "301"}
	if len(gotQueries) != len(wantQueries) {
		t.Fatalf("queries = %v, want %v", gotQueries, wantQueries)
	}
	for i := range wantQueries {
		if gotQueries[i] != wantQueries[i] {
			t.Fatalf("queries = %v, want %v", gotQueries, wantQueries)
		}
	}
	if classOf(t, env, due1, "Revolver 1500").(map[string]any)["name"] != "Expert" {
		t.Fatal("due1 not updated")
	}
	if classOf(t, env, due2, "Revolver 1500").(map[string]any)["name"] != "Master" {
		t.Fatal("due2 not updated")
	}
	if classOf(t, env, fresh, "Revolver 1500").(map[string]any)["name"] != "High Master" {
		t.Fatal("fresh clubmate not opportunistically updated")
	}
	if classOf(t, env, archived, "Revolver 1500") != nil {
		t.Fatal("archived clubmate was updated")
	}
	for _, id := range []int{solo, noclub, short1, short2} {
		if classOf(t, env, id, "Revolver 1500") == nil {
			t.Fatalf("shooter %d not updated", id)
		}
	}
}

func TestBackgroundClubMissFallbackClearsClubAndRespectsCooldown(t *testing.T) {
	fake := &fakeRegister{
		byQuery: func(q string) ([]wa1500.Shooter, error) {
			switch q {
			case "Oslo PK":
				return []wa1500.Shooter{
					registerShooter("501", "STAY", "Oslo PK", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert}),
				}, nil
			case "502":
				return []wa1500.Shooter{
					registerShooter("502", "LEFT", "", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master}),
				}, nil
			default:
				return nil, nil
			}
		},
	}
	env := newRegisterEnv(t, fake)
	stay := createClubShooter(env, "STAY", "501", "Oslo PK")
	left := createClubShooter(env, "LEFT", "502", "Oslo PK")
	missing1 := createClubShooter(env, "GHOSTA", "503", "Oslo PK")
	missing2 := createClubShooter(env, "GHOSTB", "504", "Oslo PK")

	env.RunShooterSyncBatch()

	gotQueries := fake.recordedQueries()
	wantQueries := []string{"Oslo PK", "502", "503", "504"}
	if fmt.Sprint(gotQueries) != fmt.Sprint(wantQueries) {
		t.Fatalf("queries = %v, want %v", gotQueries, wantQueries)
	}
	if classOf(t, env, stay, "Revolver 1500") == nil {
		t.Fatal("stay shooter not updated")
	}
	_, leftGot := env.Do("GET", fmt.Sprintf("/api/shooters/%d", left), nil)
	if leftGot["club"] != "" {
		t.Fatalf("left club = %q, want empty", leftGot["club"])
	}
	if classOf(t, env, missing1, "Revolver 1500") != nil || classOf(t, env, missing2, "Revolver 1500") != nil {
		t.Fatal("missing shooters unexpectedly updated")
	}

	env.Advance(time.Hour)
	env.Login()
	fake.resetQueries()
	env.RunShooterSyncBatch()

	gotAfterHour := fake.recordedQueries()
	wantAfterHour := []string{"503", "504"}
	if fmt.Sprint(gotAfterHour) != fmt.Sprint(wantAfterHour) {
		t.Fatalf("queries during club cooldown = %v, want %v", gotAfterHour, wantAfterHour)
	}
}

func TestBackgroundClubTooLargeFallsBackButTransientErrorBacksOff(t *testing.T) {
	fake := &fakeRegister{
		byQuery: func(q string) ([]wa1500.Shooter, error) {
			switch q {
			case "Huge Club":
				return nil, fmt.Errorf("%w: %w", wa1500.ErrUpstream, wa1500.ErrResponseTooLarge)
			case "Flaky Club":
				return nil, wa1500.ErrUpstream
			case "601":
				return []wa1500.Shooter{registerShooter("601", "HUGEA", "Huge Club", map[string]wa1500.Classification{"Revolver 1500": wa1500.Expert})}, nil
			case "602":
				return []wa1500.Shooter{registerShooter("602", "HUGEB", "Huge Club", map[string]wa1500.Classification{"Revolver 1500": wa1500.Master})}, nil
			default:
				return nil, nil
			}
		},
	}
	env := newRegisterEnv(t, fake)
	createClubShooter(env, "FLAKYA", "701", "Flaky Club")
	createClubShooter(env, "FLAKYB", "702", "Flaky Club")
	createClubShooter(env, "FLAKYC", "703", "Flaky Club")
	huge1 := createClubShooter(env, "HUGEA", "601", "Huge Club")
	huge2 := createClubShooter(env, "HUGEB", "602", "Huge Club")

	env.RunShooterSyncBatch()

	gotQueries := fake.recordedQueries()
	wantQueries := []string{"Flaky Club", "Huge Club", "601", "602"}
	if fmt.Sprint(gotQueries) != fmt.Sprint(wantQueries) {
		t.Fatalf("queries = %v, want %v", gotQueries, wantQueries)
	}
	if classOf(t, env, huge1, "Revolver 1500") == nil || classOf(t, env, huge2, "Revolver 1500") == nil {
		t.Fatal("huge club shooters did not fall back to WAID")
	}
}

package service_test

import (
	"context"
	"testing"

	"github.com/sollie/matchmark/internal/db"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

func TestStandingsAndResultsUnifyDNFClassGroupRule(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	repo := repository.New(conn)
	svc := service.New(repo)
	ctx := context.Background()

	compID, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Club Open", StartDate: "2026-05-01", EndDate: "2026-05-02"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	matchID, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: compID, Name: "Match 1", Date: "2026-05-01", Course: "150", Classified: true})
	if err != nil {
		t.Fatal(err)
	}

	add := func(last, waid string, lane int, class *int) int64 {
		t.Helper()
		shID, err := repo.CreateShooter(ctx, repository.Shooter{LastName: last, FirstName: "A", Club: "Club " + last, Country: "NOR", WAID: waid})
		if err != nil {
			t.Fatal(err)
		}
		if class != nil {
			if _, err := conn.ExecContext(ctx, `UPDATE shooters SET class_revolver = ? WHERE id = ?`, *class, shID); err != nil {
				t.Fatal(err)
			}
		}
		entryID, err := svc.AddEntry(ctx, repository.Entry{MatchID: matchID, ShooterID: shID, Category: "Revolver 1500", Lane: lane})
		if err != nil {
			t.Fatal(err)
		}
		return entryID
	}

	hm := int(wa1500.HighMaster)
	mk := int(wa1500.Marksman)
	eHM := add("ALPHA", "1001", 1, &hm)
	eMK := add("BRAVO", "1002", 2, &mk)
	eDNF := add("CHARLIE", "", 3, nil)

	if err := svc.SetMatchStatus(ctx, matchID, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, `UPDATE entries SET club = NULL, country = NULL, classification_at_match = NULL, class = NULL WHERE match_id = ?`, matchID); err != nil {
		t.Fatal(err)
	}
	score := func(entryID int64, c repository.RingCounts) {
		t.Helper()
		if err := svc.AdminSetRingCounts(ctx, matchID, entryID, 1, c); err != nil {
			t.Fatal(err)
		}
		if _, err := svc.AdminLockSegment(ctx, matchID, entryID, 1); err != nil {
			t.Fatal(err)
		}
	}
	score(eHM, repository.RingCounts{X: 10, Ten: 14})
	score(eMK, repository.RingCounts{X: 4, Ten: 20})
	score(eDNF, repository.RingCounts{X: 24})
	if err := svc.WithdrawEntry(ctx, matchID, eDNF); err != nil {
		t.Fatal(err)
	}

	standings, err := svc.Standings(ctx, matchID)
	if err != nil {
		t.Fatalf("standings: %v", err)
	}
	byLane := map[int]service.StandingView{}
	for _, s := range standings {
		byLane[s.Lane] = s
	}
	if byLane[1].ClassGroup == nil || *byLane[1].ClassGroup != wa1500.HighMaster {
		t.Fatalf("lane 1 class_group = %v, want HighMaster", byLane[1].ClassGroup)
	}
	if byLane[2].ClassGroup == nil || *byLane[2].ClassGroup != wa1500.Marksman {
		t.Fatalf("lane 2 class_group = %v, want Marksman", byLane[2].ClassGroup)
	}
	if byLane[3].ClassGroup != nil || !byLane[3].Withdrawn {
		t.Fatalf("lane 3 = %+v, want withdrawn with nil class_group", byLane[3])
	}

	snap, err := svc.SpectatorSnapshot(ctx, matchID)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	if len(snap.Standings) != 3 {
		t.Fatalf("snapshot standings = %d, want 3", len(snap.Standings))
	}

	if err := svc.SetMatchStatus(ctx, matchID, service.StatusFinished); err != nil {
		t.Fatal(err)
	}
	res, err := svc.PublicResults(ctx, matchID)
	if err != nil {
		t.Fatalf("public results: %v", err)
	}
	if len(res.Categories) != 1 || len(res.Categories[0].Groups) != 2 || len(res.Categories[0].DidNotFinish) != 1 {
		t.Fatalf("results categories = %+v", res.Categories)
	}
	if res.Categories[0].Groups[0].Class != wa1500.HighMaster || res.Categories[0].Groups[1].Class != wa1500.Marksman {
		t.Fatalf("group classes = %+v", res.Categories[0].Groups)
	}
}

func TestAdminResultsIgnoresPublicVisibilityFlags(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	repo := repository.New(conn)
	svc := service.New(repo)
	ctx := context.Background()

	compID, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Club Open", StartDate: "2026-05-01", EndDate: "2026-05-02"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	matchID, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: compID, Name: "Match 1", Date: "2026-05-01", Course: "150", Classified: false})
	if err != nil {
		t.Fatal(err)
	}
	shID, err := repo.CreateShooter(ctx, repository.Shooter{LastName: "NEWBIE", FirstName: "Ada", Club: "Oslo", Country: "NOR"})
	if err != nil {
		t.Fatal(err)
	}
	remarks := "First match"
	entryID, err := svc.AddEntry(ctx, repository.Entry{MatchID: matchID, ShooterID: shID, Category: "Revolver 1500", Lane: 1, Remarks: &remarks})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.SetMatchStatus(ctx, matchID, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	if err := svc.AdminSetRingCounts(ctx, matchID, entryID, 1, repository.RingCounts{X: 6, Ten: 18}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.AdminLockSegment(ctx, matchID, entryID, 1); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetMatchStatus(ctx, matchID, service.StatusFinished); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetVisibility(ctx, matchID, repository.Visibility{}); err != nil {
		t.Fatal(err)
	}

	pub, err := svc.PublicResults(ctx, matchID)
	if err != nil {
		t.Fatalf("public results: %v", err)
	}
	pubRow := pub.Categories[0].Groups[0].Rows[0]
	if pubRow.LastName != nil || pubRow.Club != nil || pubRow.Country != nil || pubRow.Remarks != nil || pubRow.XCount != nil || pubRow.Segments[0].Score != nil || len(pub.NewShooters) != 0 {
		t.Fatalf("public results leaked hidden fields: %+v new=%+v", pubRow, pub.NewShooters)
	}

	admin, err := svc.AdminResults(ctx, matchID)
	if err != nil {
		t.Fatalf("admin results: %v", err)
	}
	adminRow := admin.Categories[0].Groups[0].Rows[0]
	if *adminRow.LastName != "NEWBIE" || *adminRow.Club != "Oslo" || *adminRow.Country != "NOR" || *adminRow.Remarks != "First match" || *adminRow.XCount != 6 || *adminRow.Segments[0].Score != 240 || adminRow.Segments[0].RingCounts == nil {
		t.Fatalf("admin results missing fields: %+v", adminRow)
	}
	if len(admin.NewShooters) != 1 || admin.NewShooters[0].LastName != "NEWBIE" {
		t.Fatalf("admin new shooters = %+v", admin.NewShooters)
	}
}

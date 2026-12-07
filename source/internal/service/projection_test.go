package service

import (
	"reflect"
	"testing"

	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/wa1500"
)

func intPtr(v int) *int       { return &v }
func strPtr(v string) *string { return &v }

func reportEntry(lane int, lastName, waid, category string, withdrawn bool, segments ...repository.ReportSegment) repository.ReportEntry {
	return repository.ReportEntry{
		Entry: repository.Entry{
			ID:        int64(lane),
			Lane:      lane,
			Category:  category,
			Withdrawn: withdrawn,
		},
		Shooter: repository.Shooter{
			ID:        int64(lane),
			LastName:  lastName,
			FirstName: "First",
			Club:      "Club " + lastName,
			Country:   "NOR",
			WAID:      waid,
		},
		Segments: segments,
	}
}

func reportSegment(number int, status repository.SegmentStatus, counts repository.RingCounts) repository.ReportSegment {
	return repository.ReportSegment{Number: number, Status: status, Counts: counts}
}

func TestMatchProjectionUnacceptedSegmentsContributeZero(t *testing.T) {
	counts := repository.RingCounts{X: 2, Ten: 4, Nine: 6}
	tests := []struct {
		name        string
		status      repository.SegmentStatus
		number      int
		wantState   SegmentState
		wantTotal   int
		wantX       int
		wantAccept  bool
		wantNoScore bool
	}{
		{"accepted", repository.StatusAccepted, 1, SegmentAccepted, counts.Score(), 2, true, false},
		{"awaiting acceptance", repository.StatusAwaitingAcceptance, 1, SegmentAwaitingAcceptance, 0, 0, false, true},
		{"open current segment", repository.StatusOpen, 1, SegmentInProgress, 0, 0, false, true},
		{"open future segment", repository.StatusOpen, 2, SegmentNotStarted, 0, 0, false, true},
	}
	match := repository.Match{ID: 1, Name: "Club Match", Date: "2026-05-01", Course: "150", CurrentSegment: 1}
	vis := repository.Visibility{Names: true, SegmentScores: true, RingCounts: true}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			entry := reportEntry(1, "ALPHA", "1001", "Pistol 1500", false, reportSegment(tt.number, tt.status, counts))
			proj := NewMatchProjection(match, vis, []repository.ReportEntry{entry})

			standings := proj.Standings()
			if len(standings) != 1 {
				t.Fatalf("standings len = %d, want 1", len(standings))
			}
			sv := standings[0].Segments[0]
			if standings[0].Total != tt.wantTotal || *standings[0].XCount != tt.wantX || sv.State != tt.wantState || sv.Accepted != tt.wantAccept || (sv.Score == nil) != tt.wantNoScore {
				t.Fatalf("standing total=%d x=%d seg=%+v", standings[0].Total, *standings[0].XCount, sv)
			}

			results, err := proj.Results("Main Range")
			if err != nil {
				t.Fatalf("results: %v", err)
			}
			row := results.Categories[0].Rows[0]
			rs := row.Segments[0]
			if row.Total != tt.wantTotal || *row.XCount != tt.wantX || (rs.Score == nil) != tt.wantNoScore || (rs.RingCounts == nil) != tt.wantNoScore {
				t.Fatalf("results row total=%d x=%d seg=%+v", row.Total, *row.XCount, rs)
			}
		})
	}
}

func TestMatchProjectionOrderingAndRankTieBreaking(t *testing.T) {
	tie := repository.RingCounts{X: 3, Ten: 3, Nine: 6}
	moreX := repository.RingCounts{X: 5, Ten: 1, Nine: 6}
	low := repository.RingCounts{Nine: 6}
	high := repository.RingCounts{X: 6, Ten: 6}

	entries := []repository.ReportEntry{
		reportEntry(1, "ALPHA", "1001", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, tie)),
		reportEntry(2, "BRAVO", "1002", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, tie)),
		reportEntry(3, "CHARLIE", "", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, moreX)),
		reportEntry(4, "DELTA", "1004", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, low)),
		reportEntry(5, "ECHO", "1005", "Pistol 1500", true, reportSegment(1, repository.StatusAccepted, high)),
		reportEntry(6, "FOXTROT", "1006", "Revolver 1500", false, reportSegment(1, repository.StatusAccepted, high)),
	}
	match := repository.Match{ID: 1, Name: "Club Match", Date: "2026-05-01", Course: "150", CurrentSegment: 1, Classified: false}
	vis := repository.Visibility{Names: true, Clubs: true, Countries: true, SegmentScores: true, RingCounts: true}
	proj := NewMatchProjection(match, vis, entries)

	standings := proj.Standings()
	var lanes []int
	for _, s := range standings {
		lanes = append(lanes, s.Lane)
	}
	if !reflect.DeepEqual(lanes, []int{5, 6, 3, 1, 2, 4}) {
		t.Fatalf("standings lanes = %v, want [5 6 3 1 2 4]", lanes)
	}
	if !standings[0].Withdrawn || standings[0].Category != "Pistol 1500" {
		t.Fatalf("withdrawn standing = %+v", standings[0])
	}

	results, err := proj.Results("Main Range")
	if err != nil {
		t.Fatalf("results: %v", err)
	}
	if results.Match.Range != "Main Range" || len(results.Categories) != 2 {
		t.Fatalf("results meta/cats = %+v", results)
	}
	if results.Categories[0].Category != "Revolver 1500" || results.Categories[1].Category != "Pistol 1500" {
		t.Fatalf("category order = %s, %s", results.Categories[0].Category, results.Categories[1].Category)
	}
	pistol := results.Categories[1]
	var names []string
	var ranks []int
	for _, r := range pistol.Rows {
		names = append(names, *r.LastName)
		ranks = append(ranks, r.Rank)
	}
	if !reflect.DeepEqual(names, []string{"CHARLIE", "ALPHA", "BRAVO", "DELTA"}) {
		t.Fatalf("names = %v", names)
	}
	if !reflect.DeepEqual(ranks, []int{1, 2, 2, 4}) {
		t.Fatalf("ranks = %v, want [1 2 2 4]", ranks)
	}
	if len(pistol.DidNotFinish) != 1 || *pistol.DidNotFinish[0].LastName != "ECHO" || *pistol.DidNotFinish[0].Segments[0].Score != high.Score() || pistol.DidNotFinish[0].Segments[0].RingCounts != nil {
		t.Fatalf("dnf = %+v", pistol.DidNotFinish)
	}
	if len(results.NewShooters) != 1 || results.NewShooters[0].LastName != "CHARLIE" {
		t.Fatalf("new shooters = %+v", results.NewShooters)
	}
}

func TestMatchProjectionClassGroupEligibility(t *testing.T) {
	score := repository.RingCounts{X: 4, Ten: 8}
	frozenEntry := func(lane int, last, cat string, withdrawn bool, classAtMatch, competeAs *int) repository.ReportEntry {
		e := reportEntry(lane, last, "1000", cat, withdrawn, reportSegment(1, repository.StatusAccepted, score))
		e.Club = strPtr("Frozen Club")
		e.Country = strPtr("SWE")
		e.ClassificationAtMatch = classAtMatch
		e.Class = competeAs
		e.Shooter.Club = "Live Club"
		e.Shooter.Country = "NOR"
		e.Shooter.Classes = map[string]int{cat: int(wa1500.HighMaster)}
		return e
	}

	t.Run("DNF without class keeps class groups active for ranked entries", func(t *testing.T) {
		entries := []repository.ReportEntry{
			frozenEntry(1, "HM", "Revolver 1500", false, intPtr(int(wa1500.HighMaster)), intPtr(int(wa1500.HighMaster))),
			frozenEntry(2, "UNCL", "Revolver 1500", false, intPtr(int(wa1500.Unclassified)), intPtr(int(wa1500.Master))),
			frozenEntry(3, "MK", "Revolver 1500", false, intPtr(int(wa1500.Marksman)), intPtr(int(wa1500.Marksman))),
			reportEntry(4, "DNF", "", "Revolver 1500", true, reportSegment(1, repository.StatusAccepted, score)),
		}
		match := repository.Match{ID: 1, Course: "150", CurrentSegment: 1, Classified: true}
		proj := NewMatchProjection(match, repository.Visibility{Names: true, Clubs: true, Countries: true}, entries)

		standings := proj.Standings()
		byLane := map[int]StandingView{}
		for _, s := range standings {
			byLane[s.Lane] = s
		}
		if byLane[1].ClassGroup == nil || *byLane[1].ClassGroup != wa1500.HighMaster {
			t.Fatalf("lane 1 class_group = %v, want HighMaster", byLane[1].ClassGroup)
		}
		if byLane[2].ClassGroup == nil || *byLane[2].ClassGroup != wa1500.Master {
			t.Fatalf("lane 2 class_group = %v, want Master", byLane[2].ClassGroup)
		}
		if byLane[3].ClassGroup == nil || *byLane[3].ClassGroup != wa1500.Marksman {
			t.Fatalf("lane 3 class_group = %v, want Marksman", byLane[3].ClassGroup)
		}
		if byLane[4].ClassGroup != nil {
			t.Fatalf("withdrawn classless entry class_group = %v, want nil", byLane[4].ClassGroup)
		}
		if *byLane[2].Club != "Frozen Club" || *byLane[2].Country != "SWE" || *byLane[2].Class != wa1500.Unclassified || *byLane[2].CompeteAs != wa1500.Master {
			t.Fatalf("frozen snapshot not used: %+v", byLane[2])
		}

		results, err := proj.Results("")
		if err != nil {
			t.Fatalf("results: %v", err)
		}
		cat := results.Categories[0]
		if len(cat.Rows) != 0 || len(cat.Groups) != 3 {
			t.Fatalf("rows=%d groups=%+v", len(cat.Rows), cat.Groups)
		}
		gotOrder := []wa1500.Classification{cat.Groups[0].Class, cat.Groups[1].Class, cat.Groups[2].Class}
		wantOrder := []wa1500.Classification{wa1500.HighMaster, wa1500.Master, wa1500.Marksman}
		if !reflect.DeepEqual(gotOrder, wantOrder) {
			t.Fatalf("group order = %v, want %v", gotOrder, wantOrder)
		}
		for _, g := range cat.Groups {
			if g.Rows[0].Rank != 1 {
				t.Fatalf("group %v rank = %d, want 1", g.Class, g.Rows[0].Rank)
			}
		}
		if len(cat.DidNotFinish) != 1 || *cat.DidNotFinish[0].LastName != "DNF" {
			t.Fatalf("dnf = %+v", cat.DidNotFinish)
		}
	})

	t.Run("ranked entry without class falls back to flat list in both views", func(t *testing.T) {
		entries := []repository.ReportEntry{
			frozenEntry(1, "HASCLASS", "Revolver 1500", false, intPtr(int(wa1500.Expert)), intPtr(int(wa1500.Expert))),
			reportEntry(2, "NOCLASS", "", "Revolver 1500", false, reportSegment(1, repository.StatusAccepted, score)),
		}
		match := repository.Match{ID: 1, Course: "150", CurrentSegment: 1, Classified: true}
		proj := NewMatchProjection(match, repository.Visibility{Names: true}, entries)

		for _, s := range proj.Standings() {
			if s.ClassGroup != nil {
				t.Fatalf("lane %d class_group = %v, want nil", s.Lane, s.ClassGroup)
			}
		}
		results, err := proj.Results("")
		if err != nil {
			t.Fatalf("results: %v", err)
		}
		if len(results.Categories[0].Groups) != 0 || len(results.Categories[0].Rows) != 2 {
			t.Fatalf("expected flat rows, got rows=%d groups=%d", len(results.Categories[0].Rows), len(results.Categories[0].Groups))
		}
	})

	t.Run("unfrozen entry falls back to live shooter classification", func(t *testing.T) {
		e := reportEntry(1, "LIVE", "1001", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, score))
		e.Shooter.Classes = map[string]int{"Pistol 1500": int(wa1500.Sharpshooter), "Revolver 1500": int(wa1500.HighMaster)}
		match := repository.Match{ID: 1, Course: "150", CurrentSegment: 1, Classified: true}
		proj := NewMatchProjection(match, repository.Visibility{Names: true}, []repository.ReportEntry{e})

		s := proj.Standings()[0]
		if s.ClassGroup == nil || *s.ClassGroup != wa1500.Sharpshooter || s.Class == nil || *s.Class != wa1500.Sharpshooter {
			t.Fatalf("standing = %+v", s)
		}
		results, err := proj.Results("")
		if err != nil {
			t.Fatalf("results: %v", err)
		}
		if len(results.Categories[0].Groups) != 1 || results.Categories[0].Groups[0].Class != wa1500.Sharpshooter {
			t.Fatalf("groups = %+v", results.Categories[0].Groups)
		}
	})

	t.Run("unclassified match and non-classified category stay flat", func(t *testing.T) {
		e1500 := frozenEntry(1, "ONE", "Revolver 1500", false, intPtr(int(wa1500.Master)), intPtr(int(wa1500.Master)))
		eOpen := frozenEntry(2, "TWO", "Open", false, intPtr(int(wa1500.Master)), intPtr(int(wa1500.Master)))

		unclassified := NewMatchProjection(repository.Match{ID: 1, Course: "150", CurrentSegment: 1, Classified: false}, repository.Visibility{}, []repository.ReportEntry{e1500})
		if unclassified.Standings()[0].ClassGroup != nil {
			t.Fatal("unclassified match set class_group")
		}
		res, err := unclassified.Results("")
		if err != nil || len(res.Categories[0].Groups) != 0 || len(res.Categories[0].Rows) != 1 {
			t.Fatalf("unclassified results = %+v, err=%v", res, err)
		}

		nonClassifiedCat := NewMatchProjection(repository.Match{ID: 2, Course: "60", CurrentSegment: 1, Classified: true}, repository.Visibility{}, []repository.ReportEntry{eOpen})
		if nonClassifiedCat.Standings()[0].ClassGroup != nil {
			t.Fatal("non-classified category set class_group")
		}
		res2, err := nonClassifiedCat.Results("")
		if err != nil || len(res2.Categories[0].Groups) != 0 || len(res2.Categories[0].Rows) != 1 {
			t.Fatalf("non-classified category results = %+v, err=%v", res2, err)
		}
	})
}

func TestMatchProjectionVisibilityMasking(t *testing.T) {
	counts := repository.RingCounts{X: 2, Ten: 4, Nine: 6}
	ranked := reportEntry(1, "ALPHA", "", "Pistol 1500", false, reportSegment(1, repository.StatusAccepted, counts))
	ranked.Remarks = strPtr("Note")
	ranked.Shooter.Classes = map[string]int{"Pistol 1500": int(wa1500.Expert)}
	dnf := reportEntry(2, "BRAVO", "1002", "Pistol 1500", true, reportSegment(1, repository.StatusAccepted, counts))
	dnf.Remarks = strPtr("Withdrew")
	match := repository.Match{ID: 1, Course: "150", CurrentSegment: 1, Classified: false}

	tests := []struct {
		name  string
		vis   repository.Visibility
		check func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, fresh []ResultsNewShooter)
	}{
		{
			name: "nothing visible",
			vis:  repository.Visibility{},
			check: func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, fresh []ResultsNewShooter) {
				if s.LastName != nil || s.Club != nil || s.Country != nil || s.Class != nil || s.RingCounts != nil || s.XCount != nil || s.Segments[0].Score != nil || s.Segments[0].Counts != nil {
					t.Fatalf("standing leaked fields: %+v", s)
				}
				if r.LastName != nil || r.WAID != nil || r.Club != nil || r.Country != nil || r.Class != nil || r.Remarks != nil || r.XCount != nil || r.Segments[0].Score != nil || r.Segments[0].RingCounts != nil {
					t.Fatalf("results row leaked fields: %+v", r)
				}
				if d.LastName != nil || d.WAID != nil || d.Club != nil || d.Country != nil || d.Remarks != nil || d.Segments[0].Score != nil {
					t.Fatalf("dnf row leaked fields: %+v", d)
				}
				if len(fresh) != 0 {
					t.Fatalf("new shooters leaked without names: %+v", fresh)
				}
			},
		},
		{
			name: "names clubs countries",
			vis:  repository.Visibility{Names: true, Clubs: true, Countries: true},
			check: func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, fresh []ResultsNewShooter) {
				if *s.LastName != "ALPHA" || *s.FirstName != "First" || *s.Club != "Club ALPHA" || *s.Country != "NOR" || *s.Class != wa1500.Expert || s.Segments[0].Score != nil {
					t.Fatalf("standing = %+v", s)
				}
				if *r.LastName != "ALPHA" || *r.Club != "Club ALPHA" || *r.Country != "NOR" || *r.Class != wa1500.Expert || *r.Remarks != "Note" || r.XCount != nil {
					t.Fatalf("results row = %+v", r)
				}
				if *d.LastName != "BRAVO" || *d.WAID != "1002" || *d.Remarks != "Withdrew" || d.Segments[0].Score != nil {
					t.Fatalf("dnf row = %+v", d)
				}
				if len(fresh) != 1 || fresh[0].LastName != "ALPHA" || *fresh[0].Club != "Club ALPHA" || fresh[0].XCount != nil {
					t.Fatalf("new shooters = %+v", fresh)
				}
			},
		},
		{
			name: "segment scores without ring counts",
			vis:  repository.Visibility{SegmentScores: true},
			check: func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, _ []ResultsNewShooter) {
				if *s.Segments[0].Score != counts.Score() || s.Segments[0].Counts != nil || s.RingCounts != nil {
					t.Fatalf("standing = %+v", s)
				}
				if *r.Segments[0].Score != counts.Score() || r.Segments[0].RingCounts != nil || r.XCount != nil {
					t.Fatalf("results row = %+v", r)
				}
				if *d.Segments[0].Score != counts.Score() {
					t.Fatalf("dnf row = %+v", d)
				}
			},
		},
		{
			name: "ring counts without segment scores",
			vis:  repository.Visibility{RingCounts: true},
			check: func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, _ []ResultsNewShooter) {
				if s.Segments[0].Score != nil || s.Segments[0].Counts != nil || *s.XCount != 2 || s.RingCounts.Ten != 4 {
					t.Fatalf("standing = %+v", s)
				}
				if r.Segments[0].Score != nil || r.Segments[0].RingCounts == nil || r.Segments[0].RingCounts.Ten != 4 || *r.XCount != 2 {
					t.Fatalf("results row = %+v", r)
				}
				if d.Segments[0].Score != nil || d.Segments[0].RingCounts != nil {
					t.Fatalf("dnf row = %+v", d)
				}
			},
		},
		{
			name: "all visible",
			vis:  showAll,
			check: func(t *testing.T, s StandingView, r ResultsRow, d ResultsDNFRow, fresh []ResultsNewShooter) {
				if *s.Segments[0].Score != counts.Score() || s.Segments[0].Counts.Nine != 6 || s.RingCounts.X != 2 {
					t.Fatalf("standing = %+v", s)
				}
				if *r.Segments[0].Score != counts.Score() || r.Segments[0].RingCounts.Nine != 6 || *r.XCount != 2 {
					t.Fatalf("results row = %+v", r)
				}
				if *d.Segments[0].Score != counts.Score() || d.Segments[0].RingCounts != nil {
					t.Fatalf("dnf row = %+v", d)
				}
				if len(fresh) != 1 || *fresh[0].XCount != 2 {
					t.Fatalf("new shooters = %+v", fresh)
				}
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			proj := NewMatchProjection(match, tt.vis, []repository.ReportEntry{ranked, dnf})
			standings := proj.Standings()
			var s StandingView
			for _, st := range standings {
				if !st.Withdrawn {
					s = st
				}
			}
			res, err := proj.Results("")
			if err != nil {
				t.Fatalf("results: %v", err)
			}
			tt.check(t, s, res.Categories[0].Rows[0], res.Categories[0].DidNotFinish[0], res.NewShooters)
		})
	}
}

func TestMatchProjectionResultsPDFData(t *testing.T) {
	hm := int(wa1500.HighMaster)
	mk := int(wa1500.Marksman)
	remark := "Check grip"
	match := repository.Match{
		ID:         7,
		Name:       "Spring 1500",
		Date:       "2026-05-01",
		Course:     "150",
		Status:     string(StatusFinished),
		Classified: true,
		EffectiveReferees: []repository.Official{
			{WAID: "W900", Name: "Ref One"},
			{WAID: "W901", Name: ""},
		},
		EffectiveRangeOfficers: []repository.Official{
			{WAID: "W902", Name: "RO One"},
		},
	}
	eHM := reportEntry(1, "ALPHA", "1001", "Revolver 1500", false,
		reportSegment(1, repository.StatusAccepted, repository.RingCounts{X: 10, Ten: 14}),
		reportSegment(2, repository.StatusOpen, repository.RingCounts{X: 18}),
	)
	eHM.Club = strPtr("Oslo PPC")
	eHM.Country = strPtr("NOR")
	eHM.ClassificationAtMatch = &hm
	eHM.Class = &hm
	eHM.Remarks = &remark
	eMK := reportEntry(2, "BRAVO", "", "Revolver 1500", false,
		reportSegment(1, repository.StatusAccepted, repository.RingCounts{X: 4, Ten: 20}),
	)
	eMK.Club = strPtr("Oslo PPC")
	eMK.Country = strPtr("NOR")
	eMK.ClassificationAtMatch = &mk
	eMK.Class = &mk
	eDNF := reportEntry(3, "CHARLIE", "1003", "Revolver 1500", true,
		reportSegment(1, repository.StatusAccepted, repository.RingCounts{X: 24}),
	)

	meta := PDFMeta{
		Competition: "Spring Cup",
		Range:       "Main Range",
		ClubName:    "Oslo PPC",
		Logo:        []byte("pngbytes"),
		LogoType:    "image/png",
	}
	data, err := NewMatchProjection(match, showAll, []repository.ReportEntry{eHM, eMK, eDNF}).ResultsPDFData(meta)
	if err != nil {
		t.Fatalf("ResultsPDFData: %v", err)
	}
	if data.Competition != "Spring Cup" || data.Range != "Main Range" || data.ClubName != "Oslo PPC" || data.LogoType != "image/png" {
		t.Fatalf("metadata = %+v", data)
	}
	if len(data.Referees) != 2 || data.Referees[0] != "Ref One" || data.Referees[1] != "W901" {
		t.Fatalf("referees = %v", data.Referees)
	}
	if len(data.RangeOfficers) != 1 || data.RangeOfficers[0] != "RO One" {
		t.Fatalf("range officers = %v", data.RangeOfficers)
	}
	if len(data.Segments) == 0 || len(data.Headings) != len(data.Segments) || len(data.SumGroups) == 0 {
		t.Fatalf("course layout missing: segs=%d headings=%d sumGroups=%d", len(data.Segments), len(data.Headings), len(data.SumGroups))
	}
	if len(data.Categories) != 1 || len(data.Categories[0].Groups) != 2 {
		t.Fatalf("categories = %+v", data.Categories)
	}
	g0 := data.Categories[0].Groups[0]
	if g0.Class != "High Master" || len(g0.Rows) != 1 || g0.Rows[0].Total != 240 || *g0.Rows[0].Classification != "High Master" || *g0.Rows[0].Remarks != "Check grip" {
		t.Fatalf("group 0 = %+v", g0)
	}
	if g0.Rows[0].Segments[1].Score != nil {
		t.Fatalf("unaccepted segment 2 must have nil score, got %v", *g0.Rows[0].Segments[1].Score)
	}
	g1 := data.Categories[0].Groups[1]
	if g1.Class != "Marksman" || len(g1.Rows) != 2 || g1.Rows[0].DNF || !g1.Rows[1].DNF || *g1.Rows[1].LastName != "CHARLIE" {
		t.Fatalf("group 1 (with DNF appended) = %+v", g1)
	}
	if len(data.NewShooters) != 1 || data.NewShooters[0].LastName != "BRAVO" || data.NewShooters[0].Total != 240 {
		t.Fatalf("new shooters = %+v", data.NewShooters)
	}

	hidden, err := NewMatchProjection(match, repository.Visibility{}, []repository.ReportEntry{eHM, eMK, eDNF}).ResultsPDFData(meta)
	if err != nil {
		t.Fatalf("hidden ResultsPDFData: %v", err)
	}
	row := hidden.Categories[0].Groups[0].Rows[0]
	if row.LastName != nil || row.Club != nil || row.Country != nil || row.Classification != nil || row.XCount != nil || row.Segments[0].Score != nil {
		t.Fatalf("hidden row leaked fields: %+v", row)
	}
	if len(hidden.NewShooters) != 0 {
		t.Fatalf("hidden new shooters = %+v, want empty", hidden.NewShooters)
	}
}

func TestMatchProjectionAcceptedEntries(t *testing.T) {
	accepted := repository.RingCounts{X: 4, Ten: 8}
	unaccepted := repository.RingCounts{X: 12}
	entries := []repository.ReportEntry{
		reportEntry(1, "ALPHA", "1001", "Revolver 1500", false,
			reportSegment(1, repository.StatusAccepted, accepted),
			reportSegment(2, repository.StatusAwaitingAcceptance, unaccepted),
			reportSegment(3, repository.StatusOpen, unaccepted),
		),
	}
	got := NewMatchProjection(repository.Match{ID: 1, Course: "150"}, showAll, entries).AcceptedEntries()
	if len(got) != 1 || len(got[0].Segments) != 3 {
		t.Fatalf("accepted entries = %+v", got)
	}
	if got[0].Segments[0].Counts != accepted {
		t.Fatalf("accepted segment counts = %+v, want %+v", got[0].Segments[0].Counts, accepted)
	}
	if got[0].Segments[1].Counts != (repository.RingCounts{}) || got[0].Segments[2].Counts != (repository.RingCounts{}) {
		t.Fatalf("unaccepted segment counts not zeroed: %+v", got[0].Segments)
	}
	if entries[0].Segments[1].Counts != unaccepted {
		t.Fatal("AcceptedEntries mutated input slice")
	}
}

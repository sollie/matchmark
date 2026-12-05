package service_test

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"sort"
	"strings"
	"testing"

	"github.com/sollie/matchmark/internal/db"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/rulebook"
	"github.com/sollie/matchmark/internal/service"
	"github.com/xuri/excelize/v2"
)

func TestCompetitionDownloadNamesAndSkips(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	svc := service.New(repository.New(conn))
	ctx := context.Background()

	comp, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Nationals", StartDate: "2026-10-19", EndDate: "2026-10-19"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		id, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: comp, Name: "Same", Date: "2026-10-19", Course: "150"})
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			continue
		}
		for _, s := range []service.MatchStatus{service.StatusActive, service.StatusFinished} {
			if err := svc.SetMatchStatus(ctx, id, s); err != nil {
				t.Fatal(err)
			}
		}
	}

	if _, err := svc.CompetitionDownload(ctx, comp, "tar"); !errors.Is(err, service.ErrInvalid) {
		t.Fatalf("bad format: %v", err)
	}
	if _, err := svc.CompetitionDownload(ctx, comp, "pdf"); !errors.Is(err, service.ErrInvalid) {
		t.Fatalf("pdf format must be rejected: %v", err)
	}
	file, err := svc.CompetitionDownload(ctx, comp, service.FormatCSV)
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(file.Data), int64(len(file.Data)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
	}
	sort.Strings(names)
	if got := strings.Join(names, "|"); got != "SKIPPED.txt|Same-2026-10-19-150.csv" {
		t.Fatalf("files %s", got)
	}

	allFile, err := svc.CompetitionDownload(ctx, comp, service.FormatAll)
	if err != nil {
		t.Fatal(err)
	}
	allReader, err := zip.NewReader(bytes.NewReader(allFile.Data), int64(len(allFile.Data)))
	if err != nil {
		t.Fatal(err)
	}
	var allNames []string
	for _, f := range allReader.File {
		allNames = append(allNames, f.Name)
	}
	sort.Strings(allNames)
	wantAll := "Nationals-2026-10-19-results.pdf|SKIPPED.txt|Same-2026-10-19-150/Same-2026-10-19-150.csv|Same-2026-10-19-150/Same-2026-10-19-150.xlsx"
	if got := strings.Join(allNames, "|"); got != wantAll {
		t.Fatalf("all files %s, want %s", got, wantAll)
	}

	emptyComp, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Open Only", StartDate: "2026-10-21", EndDate: "2026-10-21"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: emptyComp, Name: "Draft", Date: "2026-10-21", Course: "150"}); err != nil {
		t.Fatal(err)
	}
	openAll, err := svc.CompetitionDownload(ctx, emptyComp, service.FormatAll)
	if err != nil {
		t.Fatal(err)
	}
	openReader, err := zip.NewReader(bytes.NewReader(openAll.Data), int64(len(openAll.Data)))
	if err != nil {
		t.Fatal(err)
	}
	var openNames []string
	for _, f := range openReader.File {
		openNames = append(openNames, f.Name)
	}
	if got := strings.Join(openNames, "|"); got != "SKIPPED.txt" {
		t.Fatalf("open-only all files %s, want SKIPPED.txt", got)
	}
}

func TestCompetitionResultsPDF(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	svc := service.New(repository.New(conn))
	ctx := context.Background()

	if _, err := svc.CompetitionResultsPDF(ctx, 99999); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("unknown competition: %v", err)
	}
	comp, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Nationals", StartDate: "2026-10-19", EndDate: "2026-10-20"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CompetitionResultsPDF(ctx, comp); !errors.Is(err, service.ErrNothingToReport) {
		t.Fatalf("empty competition: %v", err)
	}

	if _, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: comp, Name: "Draft", Date: "2026-10-19", Course: "150"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CompetitionResultsPDF(ctx, comp); !errors.Is(err, service.ErrNothingToReport) {
		t.Fatalf("no finished match: %v", err)
	}

	for _, m := range []repository.Match{
		{CompetitionID: comp, Name: "Day one", Date: "2026-10-19", Course: "150"},
		{CompetitionID: comp, Name: "Day two", Date: "2026-10-20", Course: "40"},
	} {
		id, err := svc.CreateMatch(ctx, m)
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range []service.MatchStatus{service.StatusActive, service.StatusFinished} {
			if err := svc.SetMatchStatus(ctx, id, s); err != nil {
				t.Fatal(err)
			}
		}
	}

	file, err := svc.CompetitionResultsPDF(ctx, comp)
	if err != nil {
		t.Fatal(err)
	}
	if file.BaseName != "Nationals-2026-10-19-results" {
		t.Fatalf("base name %q", file.BaseName)
	}
	if !bytes.HasPrefix(file.Data, []byte("%PDF-")) {
		t.Fatalf("not a PDF: %q", file.Data[:8])
	}
}

func TestCompetitionWorkbook1500SelectionAndRepeatShooters(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	svc := service.New(repository.New(conn))
	ctx := context.Background()

	comp, err := svc.CreateCompetition(ctx, repository.Competition{Name: "Nationals", StartDate: "2026-10-19", EndDate: "2026-10-20"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CompetitionWorkbook1500(ctx, 99999); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("unknown competition: %v", err)
	}
	if _, err := svc.CompetitionWorkbook1500(ctx, comp); !errors.Is(err, service.ErrNothingToReport) {
		t.Fatalf("empty competition: %v", err)
	}

	shooter, err := svc.CreateShooter(ctx, repository.Shooter{LastName: "BERG", FirstName: "Ola", Country: "NOR", Club: "Oslo PPC", WAID: "W100"})
	if err != nil {
		t.Fatal(err)
	}
	add := func(name, date, course string, finish bool) {
		id, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: comp, Name: name, Date: date, Course: course})
		if err != nil {
			t.Fatal(err)
		}
		categories, err := rulebook.CategoriesForCourse(course)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.AddEntry(ctx, repository.Entry{MatchID: id, ShooterID: shooter, Category: categories[0], Lane: 1}); err != nil {
			t.Fatal(err)
		}
		if !finish {
			return
		}
		for _, s := range []service.MatchStatus{service.StatusActive, service.StatusFinished} {
			if err := svc.SetMatchStatus(ctx, id, s); err != nil {
				t.Fatal(err)
			}
		}
	}
	add("Unfinished", "2026-10-19", "150", false)
	add("Short", "2026-10-19", "40", true)
	if _, err := svc.CompetitionWorkbook1500(ctx, comp); !errors.Is(err, service.ErrNothingToReport) {
		t.Fatalf("no finished 1500 match: %v", err)
	}

	if id, err := svc.CreateMatch(ctx, repository.Match{CompetitionID: comp, Name: "Empty", Date: "2026-10-19", Course: "150"}); err != nil {
		t.Fatal(err)
	} else {
		for _, st := range []service.MatchStatus{service.StatusActive, service.StatusFinished} {
			if err := svc.SetMatchStatus(ctx, id, st); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := svc.CompetitionWorkbook1500(ctx, comp); !errors.Is(err, service.ErrNothingToReport) {
		t.Fatalf("finished 1500 match without entries: %v", err)
	}

	add("Day one", "2026-10-19", "150", true)
	add("Day two", "2026-10-20", "150", true)
	file, err := svc.CompetitionWorkbook1500(ctx, comp)
	if err != nil {
		t.Fatal(err)
	}
	if file.BaseName != "Nationals-2026-10-19-1500" {
		t.Fatalf("base name %q", file.BaseName)
	}
	f, err := excelize.OpenReader(bytes.NewReader(file.Data))
	if err != nil {
		t.Fatal(err)
	}
	for _, ref := range []string{"A3", "A4"} {
		if v, _ := f.GetCellValue("Revolver", ref); v != "W100" {
			t.Fatalf("%s = %q, want one row per match", ref, v)
		}
	}
	if v, _ := f.GetCellValue("Revolver", "A5"); v != "" {
		t.Fatalf("A5 = %q, want only two rows", v)
	}
}

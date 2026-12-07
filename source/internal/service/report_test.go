package service_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"image"
	"image/color"
	"image/png"
	"io"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"

	"github.com/sollie/matchmark/internal/db"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

type stubRegister map[string]wa1500.Shooter

func (r stubRegister) Search(_ context.Context, q string) ([]wa1500.Shooter, error) {
	if s, ok := r[q]; ok {
		return []wa1500.Shooter{s}, nil
	}
	return nil, nil
}

type reportFixture struct {
	repo  *repository.Repository
	audit *service.Audit
	svc   *service.Service
	ctx   context.Context
}

func newReportFixture(t *testing.T) *reportFixture {
	t.Helper()
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	repo := repository.New(conn)
	audit := service.NewAudit(repo, nil)
	reg := stubRegister{
		"W900": {WAID: "W900", LastName: "ALPHA", FirstName: "Ref"},
		"W901": {WAID: "W901", LastName: "BETA", FirstName: "Ro"},
	}
	svc := service.New(repo, service.WithAudit(audit), service.WithShooterRegister(reg))
	ctx := service.WithActor(context.Background(), service.Actor{UserID: 1, Username: "admin"})
	return &reportFixture{repo: repo, audit: audit, svc: svc, ctx: ctx}
}

func (f *reportFixture) downloadAuditDetails(t *testing.T) []string {
	t.Helper()
	page, err := f.audit.List(f.ctx, service.AuditQuery{Action: "report.download", Page: 1, PageSize: 50})
	if err != nil {
		t.Fatal(err)
	}
	out := make([]string, len(page.Entries))
	for i, e := range page.Entries {
		out[i] = e.Details
	}
	return out
}

func TestResultsWorkbookAndCSVShareAcceptedSnapshotAndAudit(t *testing.T) {
	f := newReportFixture(t)
	compID, err := f.svc.CreateCompetition(f.ctx, repository.Competition{Name: "Spring Cup", StartDate: "2026-05-01", EndDate: "2026-05-01"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	matchID, err := f.svc.CreateMatch(f.ctx, repository.Match{CompetitionID: compID, Name: "Main 1500", Date: "2026-05-01", Course: "150"})
	if err != nil {
		t.Fatal(err)
	}
	shKnown, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "BERG", FirstName: "Ola", Country: "NOR", Club: "Oslo PPC", WAID: "W100"})
	if err != nil {
		t.Fatal(err)
	}
	shNew, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "NYHUS", FirstName: "Kari", Country: "NOR", Club: "Oslo PPC"})
	if err != nil {
		t.Fatal(err)
	}
	eKnown, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: shKnown, Category: "Revolver 1500", Lane: 1})
	if err != nil {
		t.Fatal(err)
	}
	eNew, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: shNew, Category: "Revolver 1500", Lane: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, matchID, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	accepted := repository.RingCounts{X: 6, Ten: 8, Nine: 6, Eight: 2, Seven: 2}
	unaccepted := repository.RingCounts{X: 18}
	for _, eid := range []int64{eKnown, eNew} {
		if err := f.svc.AdminSetRingCounts(f.ctx, matchID, eid, 1, accepted); err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.AdminLockSegment(f.ctx, matchID, eid, 1); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.AdminSetRingCounts(f.ctx, matchID, eid, 2, unaccepted); err != nil {
			t.Fatal(err)
		}
	}

	xlsx, err := f.svc.ResultsWorkbook(f.ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if xlsx.BaseName != "Main-1500-2026-05-01" {
		t.Fatalf("xlsx base name = %q", xlsx.BaseName)
	}
	wb, err := excelize.OpenReader(bytes.NewReader(xlsx.Data))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := wb.GetCellValue("Revolver", "B3"); got != "224" {
		t.Fatalf("known shooter total = %q, want 224 (unaccepted segment 2 must be zeroed)", got)
	}
	if got, _ := wb.GetCellValue("Revolver", "G14"); got != "224" {
		t.Fatalf("new shooter total = %q, want 224 (unaccepted segment 2 must be zeroed)", got)
	}

	csvFile, err := f.svc.ResultsCSV(f.ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if csvFile.BaseName != "Main-1500-2026-05-01" {
		t.Fatalf("csv base name = %q", csvFile.BaseName)
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(csvFile.Data), "\ufeff"))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	foundSeg1, foundSeg2 := false, false
	for _, r := range rows[1:] {
		if r[2] != "BERG" {
			continue
		}
		switch r[6] {
		case "1":
			foundSeg1 = true
			if r[15] != "224" || r[16] != "true" {
				t.Fatalf("seg 1 total=%s accepted=%s, want 224 true", r[15], r[16])
			}
		case "2":
			foundSeg2 = true
			if r[8] != "0" || r[15] != "0" || r[16] != "false" {
				t.Fatalf("seg 2 X=%s total=%s accepted=%s, want 0 0 false", r[8], r[15], r[16])
			}
		}
	}
	if !foundSeg1 || !foundSeg2 {
		t.Fatalf("missing segments in CSV: seg1=%v seg2=%v", foundSeg1, foundSeg2)
	}

	details := f.downloadAuditDetails(t)
	if len(details) != 2 || details[0] != "csv" || details[1] != "xlsx" {
		t.Fatalf("audit details = %v, want [csv xlsx]", details)
	}
}

func tinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	img.Set(0, 0, color.RGBA{R: 10, G: 20, B: 30, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestResultsPDFPublicAdminVisibilityAndAudit(t *testing.T) {
	f := newReportFixture(t)
	clubName := "Oslo PPC"
	if _, err := f.svc.SetClub(f.ctx, &clubName, nil, nil, service.OptionalID{}); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetClubLogo(f.ctx, "image/png", tinyPNG(t)); err != nil {
		t.Fatal(err)
	}
	rangeID, err := f.svc.CreateRange(f.ctx, "North Range")
	if err != nil {
		t.Fatal(err)
	}
	compID, err := f.svc.CreateCompetition(f.ctx, repository.Competition{
		Name:      "Autumn Open",
		StartDate: "2026-09-10",
		EndDate:   "2026-09-10",
		Referees:  []repository.Official{{WAID: "W900", Name: "Ref Alpha"}},
	}, service.OptionalID{Set: true, ID: &rangeID})
	if err != nil {
		t.Fatal(err)
	}
	matchID, err := f.svc.CreateMatch(f.ctx, repository.Match{
		CompetitionID: compID,
		Name:          "PPC 1500",
		Date:          "2026-09-10",
		Course:        "150",
		Classified:    true,
		RangeOfficers: []repository.Official{{WAID: "W901", Name: "RO Beta"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	sh1, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "BERG", FirstName: "Ola", Country: "NOR", Club: "Oslo PPC", WAID: "W100"})
	if err != nil {
		t.Fatal(err)
	}
	sh2, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "NYHUS", FirstName: "Kari", Country: "NOR", Club: "Oslo PPC"})
	if err != nil {
		t.Fatal(err)
	}
	e1, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: sh1, Category: "Revolver 1500", Lane: 1})
	if err != nil {
		t.Fatal(err)
	}
	e2, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: sh2, Category: "Revolver 1500", Lane: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, matchID, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, matchID, e1, 1, repository.RingCounts{X: 10, Ten: 14}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AdminLockSegment(f.ctx, matchID, e1, 1); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, matchID, e2, 1, repository.RingCounts{X: 24}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AdminLockSegment(f.ctx, matchID, e2, 1); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.WithdrawEntry(f.ctx, matchID, e2); err != nil {
		t.Fatal(err)
	}

	if _, err := f.svc.PublicResultsPDF(f.ctx, matchID); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("unfinished PublicResultsPDF = %v, want ErrNotFound", err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, matchID, service.StatusFinished); err != nil {
		t.Fatal(err)
	}

	pubShown, err := f.svc.PublicResultsPDF(f.ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if pubShown.BaseName != "PPC-1500-2026-09-10-results" || !bytes.HasPrefix(pubShown.Data, []byte("%PDF-")) {
		t.Fatalf("public PDF invalid: name=%q len=%d", pubShown.BaseName, len(pubShown.Data))
	}
	if got := f.downloadAuditDetails(t); len(got) != 0 {
		t.Fatalf("public PDF should not audit, got %v", got)
	}

	if err := f.svc.SetVisibility(f.ctx, matchID, repository.Visibility{}); err != nil {
		t.Fatal(err)
	}
	pubHidden, err := f.svc.PublicResultsPDF(f.ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if len(pubHidden.Data) >= len(pubShown.Data) {
		t.Fatalf("hidden public PDF %d >= shown %d", len(pubHidden.Data), len(pubShown.Data))
	}

	adminPDF, err := f.svc.AdminResultsPDF(f.ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(adminPDF.Data, []byte("%PDF-")) || len(adminPDF.Data) <= len(pubHidden.Data) {
		t.Fatalf("admin PDF len=%d, hidden len=%d", len(adminPDF.Data), len(pubHidden.Data))
	}
	if got := f.downloadAuditDetails(t); len(got) != 1 || got[0] != "pdf" {
		t.Fatalf("audit details = %v, want [pdf]", got)
	}
}

func TestScorecardSummaryAndPNGUseAcceptedSnapshot(t *testing.T) {
	f := newReportFixture(t)
	clubName := "Oslo PPC"
	if _, err := f.svc.SetClub(f.ctx, &clubName, nil, nil, service.OptionalID{}); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetClubLogo(f.ctx, "image/png", tinyPNG(t)); err != nil {
		t.Fatal(err)
	}
	compID, err := f.svc.CreateCompetition(f.ctx, repository.Competition{Name: "Card Cup", StartDate: "2026-06-01", EndDate: "2026-06-01"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	matchID, err := f.svc.CreateMatch(f.ctx, repository.Match{CompetitionID: compID, Name: "Card Match", Date: "2026-06-01", Course: "150"})
	if err != nil {
		t.Fatal(err)
	}
	sh1, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "BERG", FirstName: "Ola", Country: "NOR", Club: "Oslo PPC", WAID: "W100"})
	if err != nil {
		t.Fatal(err)
	}
	sh2, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "DAHL", FirstName: "Eva", Country: "NOR", Club: "Oslo PPC", WAID: "W200"})
	if err != nil {
		t.Fatal(err)
	}
	e1, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: sh1, Category: "Revolver 1500", Lane: 1})
	if err != nil {
		t.Fatal(err)
	}
	e2, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: matchID, ShooterID: sh2, Category: "Revolver 1500", Lane: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, matchID, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, matchID, e1, 1, repository.RingCounts{X: 10, Ten: 14}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AdminLockSegment(f.ctx, matchID, e1, 1); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, matchID, e2, 1, repository.RingCounts{X: 24}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AdminLockSegment(f.ctx, matchID, e2, 1); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.WithdrawEntry(f.ctx, matchID, e2); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, matchID, e1, 2, repository.RingCounts{X: 18}); err != nil {
		t.Fatal(err)
	}

	if _, err := f.svc.ScorecardSummary(f.ctx, matchID, 1); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("unfinished summary = %v, want ErrNotFound", err)
	}
	if _, err := f.svc.ScorecardPNG(f.ctx, matchID, 1); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("unfinished png = %v, want ErrNotFound", err)
	}

	if err := f.svc.SetMatchStatus(f.ctx, matchID, service.StatusFinished); err != nil {
		t.Fatal(err)
	}
	summary, err := f.svc.ScorecardSummary(f.ctx, matchID, 1)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Shooter != "Ola BERG" || summary.Lane != 1 || len(summary.Scorers) != 1 || summary.Scorers[0].Segment != 1 {
		t.Fatalf("summary = %+v, want only accepted segment 1", summary)
	}
	card, err := f.svc.ScorecardPNG(f.ctx, matchID, 1)
	if err != nil {
		t.Fatal(err)
	}
	if card.BaseName != "Card-Match-2026-06-01-lane-1" {
		t.Fatalf("base name = %q", card.BaseName)
	}
	if _, err := png.Decode(bytes.NewReader(card.Data)); err != nil {
		t.Fatalf("invalid png: %v", err)
	}
	if _, err := f.svc.ScorecardPNG(f.ctx, matchID, 2); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("withdrawn lane = %v, want ErrNotFound", err)
	}
	if _, err := f.svc.ScorecardPNG(f.ctx, matchID, 9); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("empty lane = %v, want ErrNotFound", err)
	}
}

func readZipFile(t *testing.T, data []byte, name string) []byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range zr.File {
		if f.Name == name {
			rc, err := f.Open()
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = rc.Close() }()
			out, err := io.ReadAll(rc)
			if err != nil {
				t.Fatal(err)
			}
			return out
		}
	}
	t.Fatalf("zip missing %q", name)
	return nil
}

func TestCompetitionDownloadsShareAcceptedSnapshotAndAudit(t *testing.T) {
	f := newReportFixture(t)
	compID, err := f.svc.CreateCompetition(f.ctx, repository.Competition{Name: "Nationals", StartDate: "2026-10-19", EndDate: "2026-10-20"}, service.OptionalID{})
	if err != nil {
		t.Fatal(err)
	}
	sh, err := f.svc.CreateShooter(f.ctx, repository.Shooter{LastName: "BERG", FirstName: "Ola", Country: "NOR", Club: "Oslo PPC", WAID: "W100"})
	if err != nil {
		t.Fatal(err)
	}

	m150, err := f.svc.CreateMatch(f.ctx, repository.Match{CompetitionID: compID, Name: "Main 1500", Date: "2026-10-19", Course: "150"})
	if err != nil {
		t.Fatal(err)
	}
	e150, err := f.svc.AddEntry(f.ctx, repository.Entry{MatchID: m150, ShooterID: sh, Category: "Revolver 1500", Lane: 1})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, m150, service.StatusActive); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, m150, e150, 1, repository.RingCounts{X: 6, Ten: 8, Nine: 6, Eight: 2, Seven: 2}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AdminLockSegment(f.ctx, m150, e150, 1); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AdminSetRingCounts(f.ctx, m150, e150, 2, repository.RingCounts{X: 18}); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.SetMatchStatus(f.ctx, m150, service.StatusFinished); err != nil {
		t.Fatal(err)
	}

	m40, err := f.svc.CreateMatch(f.ctx, repository.Match{CompetitionID: compID, Name: "Short 40", Date: "2026-10-20", Course: "40"})
	if err != nil {
		t.Fatal(err)
	}
	for _, st := range []service.MatchStatus{service.StatusActive, service.StatusFinished} {
		if err := f.svc.SetMatchStatus(f.ctx, m40, st); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.svc.CreateMatch(f.ctx, repository.Match{CompetitionID: compID, Name: "Pending", Date: "2026-10-20", Course: "150"}); err != nil {
		t.Fatal(err)
	}

	allZip, err := f.svc.CompetitionDownload(f.ctx, compID, service.FormatAll)
	if err != nil {
		t.Fatal(err)
	}
	pdfBytes := readZipFile(t, allZip.Data, "Nationals-2026-10-19-results.pdf")
	if !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		t.Fatalf("zip PDF invalid")
	}
	skipped := string(readZipFile(t, allZip.Data, "SKIPPED.txt"))
	if !strings.Contains(skipped, "Pending") {
		t.Fatalf("SKIPPED.txt = %q", skipped)
	}
	xlsxBytes := readZipFile(t, allZip.Data, "Main-1500-2026-10-19-150/Main-1500-2026-10-19-150.xlsx")
	wb, err := excelize.OpenReader(bytes.NewReader(xlsxBytes))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := wb.GetCellValue("Revolver", "B3"); got != "224" {
		t.Fatalf("zip xlsx total = %q, want 224", got)
	}
	csvBytes := readZipFile(t, allZip.Data, "Main-1500-2026-10-19-150/Main-1500-2026-10-19-150.csv")
	csvRows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(csvBytes), "\ufeff"))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range csvRows[1:] {
		if r[6] == "2" && (r[15] != "0" || r[16] != "false") {
			t.Fatalf("zip csv seg 2 = total:%s accepted:%s, want 0 false", r[15], r[16])
		}
	}

	wb1500, err := f.svc.CompetitionWorkbook1500(f.ctx, compID)
	if err != nil {
		t.Fatal(err)
	}
	combined, err := excelize.OpenReader(bytes.NewReader(wb1500.Data))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := combined.GetCellValue("Revolver", "B3"); got != "224" {
		t.Fatalf("combined 1500 total = %q, want 224", got)
	}

	if _, err := f.svc.CompetitionResultsPDF(f.ctx, compID); err != nil {
		t.Fatal(err)
	}
	details := f.downloadAuditDetails(t)
	if len(details) != 3 || details[0] != "pdf" || details[1] != "xlsx 1500" || details[2] != "zip all" {
		t.Fatalf("audit details = %v, want [pdf, xlsx 1500, zip all]", details)
	}
}

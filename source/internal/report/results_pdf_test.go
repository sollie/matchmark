package report

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"image"
	"image/png"
	"io"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/johnfercher/maroto/v2/pkg/components/row"
	"github.com/johnfercher/maroto/v2/pkg/core"
)

var pdfPage = regexp.MustCompile(`/Type /Page[^s]`)

func pageCount(pdf []byte) int {
	return len(pdfPage.FindAll(pdf, -1))
}

func ptr[T any](v T) *T { return &v }

func sampleResults() ResultsPDFData {
	row := func(rank int, last string) ResultsPDFRow {
		return ResultsPDFRow{
			Rank: rank, LastName: ptr(last), FirstName: ptr("Åse"), WAID: ptr("1001"), Club: ptr("Łódź SK"), Country: ptr("NOR"),
			Segments: []ResultsPDFSegment{{Segment: 1, Score: ptr(90)}, {Segment: 2, Score: ptr(88)}}, Total: 178, XCount: ptr(9),
		}
	}
	return ResultsPDFData{
		ClubName:    "Test Club",
		Generated:   time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC),
		Name:        "Autumn Match",
		Date:        "2026-10-24",
		CourseLabel: "WA1500 150",
		Segments:    []int{1, 2},
		Categories: []ResultsPDFCategory{
			{Category: "Revolver 1500", Groups: []ResultsPDFGroup{{Rows: []ResultsPDFRow{row(1, "Ørn"), row(2, "Berg")}}}},
			{Category: "Pistol 1500", Groups: []ResultsPDFGroup{{Rows: []ResultsPDFRow{row(1, "Dahl")}}}},
		},
		NewShooters: []ResultsPDFNewShooter{{LastName: "Ny", FirstName: "Nina", Category: "Pistol 1500", Club: ptr("Łódź SK"), Total: 170, XCount: ptr(4)}},
	}
}

func TestResultsPDFFlowsCategoriesBeforeNewShootersPage(t *testing.T) {
	out, err := ResultsPDF(sampleResults())
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(out, []byte("%PDF-")) {
		t.Fatalf("not a PDF: %q", out[:8])
	}
	if got := pageCount(out); got != 2 {
		t.Fatalf("pages = %d, want one page of categories and one of new shooters", got)
	}
}

func TestResultsPDFWithHiddenColumnsAndLogo(t *testing.T) {
	d := sampleResults()
	for i := range d.Categories {
		for j := range d.Categories[i].Groups[0].Rows {
			r := &d.Categories[i].Groups[0].Rows[j]
			r.LastName, r.FirstName, r.WAID, r.Club, r.Country, r.XCount = nil, nil, nil, nil, nil, nil
			for k := range r.Segments {
				r.Segments[k].Score = nil
			}
		}
	}
	d.NewShooters = nil
	var logo bytes.Buffer
	if err := png.Encode(&logo, image.NewRGBA(image.Rect(0, 0, 40, 20))); err != nil {
		t.Fatal(err)
	}
	d.Logo = logo.Bytes()
	d.LogoType = "image/png"
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got != 1 {
		t.Fatalf("pages = %d", got)
	}
}

func TestResultsPDFPaginatesLongCategories(t *testing.T) {
	d := sampleResults()
	var rows []ResultsPDFRow
	for i := 1; i <= 120; i++ {
		r := d.Categories[0].Groups[0].Rows[0]
		r.Rank = i
		r.LastName = ptr(fmt.Sprintf("Shooter%d", i))
		rows = append(rows, r)
	}
	d.Categories = []ResultsPDFCategory{{Category: "Revolver 1500", Groups: []ResultsPDFGroup{{Rows: rows}}}}
	d.NewShooters = nil
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got < 3 {
		t.Fatalf("pages = %d, want the category to continue over several pages", got)
	}
}

func TestResultsPDFWithoutCategories(t *testing.T) {
	d := sampleResults()
	d.Categories, d.NewShooters = nil, nil
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got != 1 {
		t.Fatalf("pages = %d", got)
	}
}

func TestResultsPDFWithoutClubSettings(t *testing.T) {
	d := sampleResults()
	d.ClubName, d.Logo, d.LogoType = "", nil, ""
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got != 2 {
		t.Fatalf("pages = %d", got)
	}
}

func TestResultsColumnsUseSegmentHeadings(t *testing.T) {
	d := sampleResults()
	d.Headings = []string{"1-2", "3-4"}
	columns, _ := resultsColumns(d)
	var titles []string
	for _, c := range columns {
		titles = append(titles, c.title)
	}
	for _, want := range d.Headings {
		if !slices.Contains(titles, want) {
			t.Fatalf("titles %q lack %q", titles, want)
		}
	}
	if slices.Contains(titles, "S1") {
		t.Fatalf("titles %q still numbered", titles)
	}
}

func TestResultsColumnsShowDNFRowsAsDNF(t *testing.T) {
	d := sampleResults()
	d.Categories[0].Groups[0].Rows = append(d.Categories[0].Groups[0].Rows, ResultsPDFRow{
		LastName: ptr("Slow"), FirstName: ptr("Sam"), Club: ptr("Łódź SK"), Country: ptr("NOR"), DNF: true,
		Segments: []ResultsPDFSegment{{Segment: 1, Score: ptr(80)}, {Segment: 2}},
	})
	_, cells := resultsColumns(d)
	got := cells(d.Categories[0].Groups[0].Rows[2])
	want := []string{"", "", "Sam Slow", "Łódź SK", "NOR", "80", "", "", "DNF"}
	if !slices.Equal(got, want) {
		t.Fatalf("cells %q, want %q", got, want)
	}
	if got := d.participants(); got != 4 {
		t.Fatalf("participants = %d, want ranked and DNF rows", got)
	}
}

func TestPDFFlowKeepsBlockOnOnePage(t *testing.T) {
	f := &pdfFlow{header: func() []core.Row { return []core.Row{row.New(pdfLogoHeight), row.New(pdfHeadGap)} }}
	f.keep(50)
	if len(f.pages) != 1 {
		t.Fatalf("pages = %d, want 1", len(f.pages))
	}
	f.used = pdfPageHeight - pdfFooterHeight - 10
	f.keep(50)
	if len(f.pages) != 2 {
		t.Fatalf("pages = %d, want 2 to start a new page", len(f.pages))
	}
	f.push(pdfSectionHeight, row.New(pdfSectionHeight))
	if want := pdfLogoHeight + pdfHeadGap + pdfSectionHeight; f.used != want {
		t.Fatalf("used = %v, want %v on the new page", f.used, want)
	}
}

func TestResultsPDFFlowsCategoriesOnSharedPages(t *testing.T) {
	d := sampleResults()
	d.NewShooters = nil
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got != 1 {
		t.Fatalf("pages = %d, want short categories on one page", got)
	}
}

func course150() ResultsPDFData {
	scores := []int{229, 167, 205, 227, 291, 259}
	var segs []ResultsPDFSegment
	for i, v := range scores {
		segs = append(segs, ResultsPDFSegment{Segment: i + 1, Score: ptr(v)})
	}
	d := sampleResults()
	d.Segments = []int{1, 2, 3, 4, 5, 6}
	d.Headings = []string{"1", "2", "3", "4", "5:1", "5:2"}
	d.SumGroups = []ResultsPDFSumGroup{{Heading: "1-4", Segments: []int{1, 2, 3, 4}}, {Heading: "5", Segments: []int{5, 6}}}
	r := ResultsPDFRow{Rank: 1, LastName: ptr("Ørn"), FirstName: ptr("Åse"), WAID: ptr("1001"), Club: ptr("Łódź SK"), Country: ptr("NOR"),
		Classification: ptr("Master"), Segments: segs, Total: 1378, XCount: ptr(9)}
	d.Categories = []ResultsPDFCategory{{Category: "Revolver 1500", Groups: []ResultsPDFGroup{{Class: "Master", Rows: []ResultsPDFRow{r}}}}}
	return d
}

func TestResultsColumnsAddMatchSumsForCourse150(t *testing.T) {
	d := course150()
	columns, cells := resultsColumns(d)
	var titles []string
	for _, c := range columns {
		titles = append(titles, c.title)
	}
	wantTitles := []string{"Rank", "WAID", "Name", "Club", "Country", "Classification", "1", "2", "3", "4", "5:1", "5:2", "Match Sum 1-4", "Match Sum 5", "X", "Total"}
	if !slices.Equal(titles, wantTitles) {
		t.Fatalf("titles %q, want %q", titles, wantTitles)
	}
	got := cells(d.Categories[0].Groups[0].Rows[0])
	want := []string{"1", "1001", "Åse Ørn", "Łódź SK", "NOR", "Master", "229", "167", "205", "227", "291", "259", "828", "550", "9", "1378"}
	if !slices.Equal(got, want) {
		t.Fatalf("cells %q, want %q", got, want)
	}
}

func TestResultsColumnsHideClassificationRemarksAndSums(t *testing.T) {
	d := course150()
	r := &d.Categories[0].Groups[0].Rows[0]
	r.Classification = nil
	for i := range r.Segments {
		r.Segments[i].Score = nil
	}
	columns, _ := resultsColumns(d)
	for _, c := range columns {
		if c.title == "Classification" || c.title == "Remarks" || c.title == "Match Sum 1-4" {
			t.Fatalf("column %q must be hidden", c.title)
		}
	}
}

func TestResultsPDFHeaderBlocks(t *testing.T) {
	d := sampleResults()
	blocks := d.headerBlocks()
	wantMinimal := [][]headerField{
		{{"Match", "Autumn Match"}, {"Course", "WA1500 150"}},
		{{"Match date", "2026-10-24"}, {"Participants", "3"}},
	}
	if !reflect.DeepEqual(blocks, wantMinimal) {
		t.Fatalf("blocks %v, want %v", blocks, wantMinimal)
	}
	d.Competition, d.Referees, d.RangeOfficers, d.Range = "Autumn Open", []string{"Rita Ref", "Per Pace"}, []string{"Ola Officer"}, "Åsane Range"
	blocks = d.headerBlocks()
	want := [][]headerField{
		{{"Competition", "Autumn Open"}, {"Match", "Autumn Match"}, {"Course", "WA1500 150"}},
		{{"Range", "Åsane Range"}, {"Match date", "2026-10-24"}, {"Participants", "3"}},
	}
	if !reflect.DeepEqual(blocks, want) {
		t.Fatalf("blocks %v, want %v", blocks, want)
	}
}

func TestResultsPDFHeaderGrowsForLongFields(t *testing.T) {
	ms, err := newMeasurer()
	if err != nil {
		t.Fatal(err)
	}
	short := sampleResults()
	_, shortHeight := headerRows(ms, short, pdfGrid)
	if shortHeight != pdfLogoHeight+pdfHeadGap {
		t.Fatalf("short header height = %v, want %v", shortHeight, pdfLogoHeight+pdfHeadGap)
	}

	long := sampleResults()
	long.ClubName = "Very Long Shooting Club Name That Wraps Onto Two Lines In The Header"
	long.Competition = "International Western Norway Championship Autumn Open Invitational 2026"
	long.Name = "WA1500 Pistol and Revolver Main Match Qualification Round"
	long.Range = "Åsane Skytebane Outdoor 50-Metre Competition Range North"
	long.NewShooters = nil
	_, longHeight := headerRows(ms, long, pdfGrid)
	if longHeight <= pdfLogoHeight+pdfHeadGap {
		t.Fatalf("long header height = %v, want > %v", longHeight, pdfLogoHeight+pdfHeadGap)
	}

	var rows []ResultsPDFRow
	for i := 1; i <= 45; i++ {
		r := long.Categories[0].Groups[0].Rows[0]
		r.Rank = i
		r.LastName = ptr(fmt.Sprintf("Shooter%d", i))
		rows = append(rows, r)
	}
	long.Categories = []ResultsPDFCategory{{Category: "Revolver 1500", Groups: []ResultsPDFGroup{{Rows: rows}}}}
	out, err := ResultsPDF(long)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got < 2 {
		t.Fatalf("pages = %d, want >= 2 with taller header", got)
	}
	pages := pdfPageTexts(out)
	for i, p := range pages {
		if !strings.Contains(p, "Qualification") || !strings.Contains(p, "Invitational") {
			t.Fatalf("page %d missing wrapped header text: %q", i+1, p)
		}
	}
}

func TestPDFFlowUsesDynamicHeaderHeight(t *testing.T) {
	tall := pdfLogoHeight + 12 + pdfHeadGap
	f := &pdfFlow{
		header:       func() []core.Row { return []core.Row{row.New(pdfLogoHeight + 12), row.New(pdfHeadGap)} },
		headerHeight: tall,
	}
	f.push(pdfRowHeight, row.New(pdfRowHeight))
	if want := tall + pdfRowHeight; f.used != want {
		t.Fatalf("used = %v, want %v", f.used, want)
	}
	f.keep(pdfPageHeight - pdfFooterHeight - tall + 1)
	if len(f.pages) != 2 {
		t.Fatalf("pages = %d, want 2 when remaining space is smaller than tall header allows", len(f.pages))
	}
}

var pdfMediaBox = regexp.MustCompile(`/MediaBox \[0 0 ([0-9.]+) ([0-9.]+)\]`)

func TestResultsPDFIsLandscapeA4(t *testing.T) {
	out, err := ResultsPDF(course150())
	if err != nil {
		t.Fatal(err)
	}
	m := pdfMediaBox.FindSubmatch(out)
	if m == nil {
		t.Fatal("no media box")
	}
	w, h := string(m[1]), string(m[2])
	if !strings.HasPrefix(w, "841") || !strings.HasPrefix(h, "595") {
		t.Fatalf("media box %s x %s, want landscape A4", w, h)
	}
}

func TestResultsPDFWithClassGroupsRestartsRanks(t *testing.T) {
	d := course150()
	second := d.Categories[0].Groups[0].Rows[0]
	d.NewShooters = nil
	d.Categories[0].Groups = append(d.Categories[0].Groups, ResultsPDFGroup{Class: "Marksman", Rows: []ResultsPDFRow{second}})
	if got := d.participants(); got != 2 {
		t.Fatalf("participants = %d", got)
	}
	if got := categoryTitle(d.Categories[0]); got != "Revolver 1500  ·  2 shooters" {
		t.Fatalf("title %q", got)
	}
	out, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(out); got != 1 {
		t.Fatalf("pages = %d", got)
	}
}

func pdfPageTexts(pdf []byte) []string {
	var pages []string
	for rest := pdf; ; {
		start := bytes.Index(rest, []byte("stream"))
		if start < 0 {
			break
		}
		rest = rest[start+len("stream"):]
		if bytes.HasPrefix(rest, []byte("\r\n")) {
			rest = rest[2:]
		} else if bytes.HasPrefix(rest, []byte("\n")) {
			rest = rest[1:]
		}
		end := bytes.Index(rest, []byte("endstream"))
		if end < 0 {
			break
		}
		data := rest[:end]
		rest = rest[end+len("endstream"):]
		if zr, err := zlib.NewReader(bytes.NewReader(data)); err == nil {
			inflated, readErr := io.ReadAll(zr)
			_ = zr.Close()
			if readErr == nil {
				data = inflated
			}
		}
		if text := extractPDFStrings(data); text != "" {
			pages = append(pages, text)
		}
	}
	return pages
}

func extractPDFStrings(stream []byte) string {
	if !bytes.Contains(stream, []byte("BT")) || !bytes.Contains(stream, []byte("Tj")) {
		return ""
	}
	var out strings.Builder
	for i := 0; i < len(stream); i++ {
		if stream[i] != '(' {
			continue
		}
		var buf []byte
		for i++; i < len(stream); i++ {
			if stream[i] == '\\' && i+1 < len(stream) {
				i++
				switch stream[i] {
				case 'n':
					buf = append(buf, '\n')
				case 'r':
					buf = append(buf, '\r')
				case 't':
					buf = append(buf, '\t')
				default:
					buf = append(buf, stream[i])
				}
				continue
			}
			if stream[i] == ')' {
				break
			}
			buf = append(buf, stream[i])
		}
		if len(buf) >= 2 && len(buf)%2 == 0 && bytes.IndexByte(buf, 0) >= 0 {
			u16 := make([]uint16, len(buf)/2)
			for j := range u16 {
				u16[j] = uint16(buf[2*j])<<8 | uint16(buf[2*j+1])
			}
			out.WriteString(string(utf16.Decode(u16)))
		} else {
			out.Write(buf)
		}
		out.WriteByte('\n')
	}
	return out.String()
}

func TestCompetitionResultsPDFStartsEachMatchOnNewPage(t *testing.T) {
	first := course150()
	first.Competition = "Autumn Open"
	first.Name = "Day One 1500"
	first.Date = "2026-10-24"
	first.Referees = []string{"Rita Ref"}
	first.NewShooters = nil

	second := sampleResults()
	second.Competition = "Autumn Open"
	second.Name = "Day Two 40"
	second.Date = "2026-10-25"
	second.CourseLabel = "WA1500 40"
	second.RangeOfficers = []string{"Ola Officer"}

	empty := sampleResults()
	empty.Competition = "Autumn Open"
	empty.Name = "Day Three Empty"
	empty.Date = "2026-10-26"
	empty.Categories = nil
	empty.NewShooters = nil

	out, err := CompetitionResultsPDF("Autumn Open", []ResultsPDFData{first, second, empty})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(out, []byte("%PDF-")) {
		t.Fatalf("not a PDF: %q", out[:8])
	}
	if got := pageCount(out); got != 4 {
		t.Fatalf("pages = %d, want 4 (1500 + 40 + 40 new shooters + empty)", got)
	}
	m := pdfMediaBox.FindSubmatch(out)
	if m == nil || !strings.HasPrefix(string(m[1]), "841") || !strings.HasPrefix(string(m[2]), "595") {
		t.Fatalf("media box %q, want landscape A4", m)
	}
	pages := pdfPageTexts(out)
	if len(pages) != 4 {
		t.Fatalf("text pages = %d, want 4", len(pages))
	}
	wantPerPage := [][]string{
		{"Autumn Open", "Day One 1500", "Rita Ref", "Page 1 of 4"},
		{"Autumn Open", "Day Two 40", "Ola Officer", "Page 2 of 4"},
		{"Autumn Open", "Day Two 40", "New shooters", "Page 3 of 4"},
		{"Autumn Open", "Day Three Empty", "No results.", "Page 4 of 4"},
	}
	for i, wants := range wantPerPage {
		for _, want := range wants {
			if !strings.Contains(pages[i], want) {
				t.Fatalf("page %d missing %q", i+1, want)
			}
		}
	}
	if strings.Contains(pages[2], "Ola Officer") {
		t.Fatalf("new shooters page 3 must not repeat officials in header")
	}
	if _, err := CompetitionResultsPDF("Autumn Open", nil); err == nil {
		t.Fatal("empty match slice must return an error")
	}
}

func TestResultsPDFOfficialsBlock(t *testing.T) {
	t.Run("singular labels on standings page not repeated on new shooters page", func(t *testing.T) {
		d := sampleResults()
		d.Referees = []string{"Rita Ref"}
		d.RangeOfficers = []string{"Ola Officer"}
		out, err := ResultsPDF(d)
		if err != nil {
			t.Fatal(err)
		}
		if got := pageCount(out); got != 2 {
			t.Fatalf("pages = %d, want 2", got)
		}
		pages := pdfPageTexts(out)
		for _, want := range []string{"Referee:", "Rita Ref", "Range officer:", "Ola Officer"} {
			if !strings.Contains(pages[0], want) {
				t.Fatalf("page 1 missing %q", want)
			}
		}
		if strings.Contains(pages[0], "Referees:") || strings.Contains(pages[0], "Range officers:") {
			t.Fatalf("page 1 used plural label for single official")
		}
		if strings.Contains(pages[1], "Rita Ref") || strings.Contains(pages[1], "Ola Officer") {
			t.Fatalf("new shooters page 2 must not repeat officials")
		}
		idxCategory := strings.Index(pages[0], "Pistol 1500")
		idxOfficials := strings.Index(pages[0], "Referee:")
		if idxCategory < 0 || idxOfficials < idxCategory {
			t.Fatalf("officials block must appear after last category (category=%d, officials=%d)", idxCategory, idxOfficials)
		}
	})

	t.Run("plural labels for multiple officials", func(t *testing.T) {
		d := sampleResults()
		d.NewShooters = nil
		d.Referees = []string{"Rita Ref", "Per Pace"}
		d.RangeOfficers = []string{"Ola Officer", "Kari Control"}
		out, err := ResultsPDF(d)
		if err != nil {
			t.Fatal(err)
		}
		pages := pdfPageTexts(out)
		for _, want := range []string{"Referees:", "Rita Ref, Per Pace", "Range officers:", "Ola Officer, Kari Control"} {
			if !strings.Contains(pages[0], want) {
				t.Fatalf("page 1 missing %q", want)
			}
		}
	})

	t.Run("only referees omits range officer label", func(t *testing.T) {
		d := sampleResults()
		d.NewShooters = nil
		d.Referees = []string{"Rita Ref"}
		out, err := ResultsPDF(d)
		if err != nil {
			t.Fatal(err)
		}
		pages := pdfPageTexts(out)
		if !strings.Contains(pages[0], "Referee:") || !strings.Contains(pages[0], "Rita Ref") {
			t.Fatalf("page 1 missing referee")
		}
		if strings.Contains(pages[0], "Range officer") {
			t.Fatalf("page 1 must omit empty range officer role")
		}
	})

	t.Run("only range officers omits referee label", func(t *testing.T) {
		d := sampleResults()
		d.NewShooters = nil
		d.RangeOfficers = []string{"Ola Officer"}
		out, err := ResultsPDF(d)
		if err != nil {
			t.Fatal(err)
		}
		pages := pdfPageTexts(out)
		if !strings.Contains(pages[0], "Range officer:") || !strings.Contains(pages[0], "Ola Officer") {
			t.Fatalf("page 1 missing range officer")
		}
		if strings.Contains(pages[0], "Referee") {
			t.Fatalf("page 1 must omit empty referee role")
		}
	})

	t.Run("omitted when both roles empty", func(t *testing.T) {
		d := sampleResults()
		d.NewShooters = nil
		out, err := ResultsPDF(d)
		if err != nil {
			t.Fatal(err)
		}
		pages := pdfPageTexts(out)
		if strings.Contains(pages[0], "Referee") || strings.Contains(pages[0], "Range officer") {
			t.Fatalf("page 1 must omit officials block when empty")
		}
	})
}

func TestResultsPDFOfficialsBlockPaginatesAndWrapsLargeLists(t *testing.T) {
	d := sampleResults()
	var rows []ResultsPDFRow
	for i := 1; i <= 29; i++ {
		r := d.Categories[0].Groups[0].Rows[0]
		r.Rank = i
		r.LastName = ptr(fmt.Sprintf("Shooter%d", i))
		rows = append(rows, r)
	}
	d.Categories = []ResultsPDFCategory{{Category: "Revolver 1500", Groups: []ResultsPDFGroup{{Rows: rows}}}}
	d.NewShooters = nil
	outWithout, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(outWithout); got != 1 {
		t.Fatalf("baseline without officials = %d pages, want 1", got)
	}

	var refs, ros []string
	for i := 1; i <= 15; i++ {
		refs = append(refs, fmt.Sprintf("Referee Person %d", i))
		ros = append(ros, fmt.Sprintf("Range Officer %d", i))
	}
	d.Referees = refs
	d.RangeOfficers = ros
	outWith, err := ResultsPDF(d)
	if err != nil {
		t.Fatal(err)
	}
	if got := pageCount(outWith); got != 2 {
		t.Fatalf("with large officials block = %d pages, want 2 so block moves cleanly to next page", got)
	}
	pages := pdfPageTexts(outWith)
	if strings.Contains(pages[0], "Referees:") {
		t.Fatalf("page 1 must not contain officials block when it moved to page 2")
	}
	for _, want := range []string{"Referees:", "Referee Person 1", "Referee Person 15", "Range officers:", "Range Officer 1", "Range Officer 15"} {
		if !strings.Contains(pages[1], want) {
			t.Fatalf("page 2 missing %q", want)
		}
	}
}

package report

import (
	"strings"
	"testing"
)

func TestSizeColumnsFillPageAndKeepNumbersWhole(t *testing.T) {
	m, err := newMeasurer()
	if err != nil {
		t.Fatal(err)
	}
	cols := []pdfColumn{{title: "#", right: true}, {title: "Shooter", flex: true}, {title: "Total", right: true}}
	rows := [][]string{{"12", "Josefine Margreta Krogh Berntzen", "560"}}
	m.sizeColumns(cols, rows)
	sum := 0
	for _, c := range cols {
		sum += c.weight
	}
	if sum != pdfGrid {
		t.Fatalf("weights sum to %d, want %d", sum, pdfGrid)
	}
	for _, i := range []int{0, 2} {
		width := float64(cols[i].weight)*pdfUnit - 2*pdfCellPadX
		if got := m.wrap(rows[0][i], pdfFontSize, false, width, pdfMaxLines); len(got) != 1 {
			t.Fatalf("column %d wraps to %v", i, got)
		}
	}
}

func TestWrapEllipsisAfterMaxLines(t *testing.T) {
	m, err := newMeasurer()
	if err != nil {
		t.Fatal(err)
	}
	text := strings.Repeat("Kristiansand ", 10)
	lines := m.wrap(text, pdfFontSize, false, 20, pdfMaxLines)
	if len(lines) != pdfMaxLines {
		t.Fatalf("got %d lines, want %d", len(lines), pdfMaxLines)
	}
	if !strings.HasSuffix(lines[len(lines)-1], pdfEllipsis) {
		t.Fatalf("last line %q has no ellipsis", lines[len(lines)-1])
	}
	for _, l := range lines {
		if m.width(l, pdfFontSize, false) > 20 {
			t.Fatalf("line %q is wider than the cell", l)
		}
	}
}

func TestHeaderMinFitsTwoLines(t *testing.T) {
	m, err := newMeasurer()
	if err != nil {
		t.Fatal(err)
	}
	w := m.headerMin("Match 5 · Stage 1+2", pdfFontSize)
	if got := m.wrap("Match 5 · Stage 1+2", pdfFontSize, true, w/pdfFitMargin, pdfHeaderLines+1); len(got) > pdfHeaderLines {
		t.Fatalf("header wraps to %d lines: %v", len(got), got)
	}
}

func TestMeasurerSupportsHeaderFontsAndUnlimitedWrap(t *testing.T) {
	m, err := newMeasurer()
	if err != nil {
		t.Fatal(err)
	}
	w8 := m.width("Autumn Open", pdfFontSize, false)
	w9 := m.width("Autumn Open", pdfHeaderValueSize, false)
	w13b := m.width("Autumn Open", pdfHeaderTitleSize, true)
	if !(w8 > 0 && w9 > w8 && w13b > w9) {
		t.Fatalf("widths not strictly increasing: 8pt=%v 9pt=%v 13ptBold=%v", w8, w9, w13b)
	}
	longText := strings.Repeat("Kristiansand ", 10)
	lines := m.wrap(longText, pdfHeaderValueSize, false, 30, 0)
	if len(lines) <= pdfMaxLines {
		t.Fatalf("got %d lines, want more than %d when unlimited", len(lines), pdfMaxLines)
	}
	for _, l := range lines {
		if strings.Contains(l, pdfEllipsis) {
			t.Fatalf("unlimited wrap truncated line %q", l)
		}
		if m.width(l, pdfHeaderValueSize, false) > 30 {
			t.Fatalf("line %q exceeds width 30mm", l)
		}
	}
}

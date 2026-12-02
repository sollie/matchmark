package report

import (
	"bytes"
	"image/png"
	"reflect"
	"strconv"
	"testing"

	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/rulebook"
)

func TestScorecardDimensionsMatchRenderedPNG(t *testing.T) {
	course, err := rulebook.CourseByKey("48")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := ScorecardPNG(ScorecardData{
		Match:  repository.Match{Name: "Club Match", Date: "2026-05-01"},
		Course: course,
		Entry: repository.ReportEntry{
			Lane:     1,
			Category: "Pistol",
			Shooter:  repository.Shooter{FirstName: "Ola", LastName: "Berg"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	w, h := ScorecardDimensions()
	if w != cfg.Width || h != cfg.Height {
		t.Fatalf("ScorecardDimensions() = %dx%d, decoded PNG = %dx%d", w, h, cfg.Width, cfg.Height)
	}
}

func TestScorecardGridHasOneColumnPerSegment(t *testing.T) {
	course, err := rulebook.CourseByKey("48")
	if err != nil {
		t.Fatal(err)
	}
	lane := 2
	d := ScorecardData{
		Course: course,
		Entry: repository.ReportEntry{
			Shooter: repository.Shooter{FirstName: "Ola", LastName: "Berg"},
			Segments: []repository.ReportSegment{
				{Number: 1, Status: repository.StatusAccepted, ScorerLane: &lane, ScorerName: "Kari",
					Counts: repository.RingCounts{X: 3, Ten: 5, Nine: 4, Eight: 3, Seven: 2, Zero: 1}},
				{Number: 2, Status: repository.StatusOpen, Counts: repository.RingCounts{X: 30}},
			},
		},
	}
	score := strconv.Itoa(d.Entry.Segments[0].Counts.Score())
	got := scorecardGrid(d)
	want := [][]string{
		{"", "Stage 1+2", "Stage 3+4", "Total"},
		{"X", "3", "", "3"},
		{"10", "5", "", "5"},
		{"9", "4", "", "4"},
		{"8", "3", "", "3"},
		{"7", "2", "", "2"},
		{"0", "1", "", "1"},
		{"M", "0", "", "0"},
		{"Score", score, "", score},
		{"Scorer", "Kari", "", ""},
		{"Shooter", "Ola Berg", "Ola Berg", ""},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("grid\n got %q\nwant %q", got, want)
	}
}

func TestWrapLinesSplitsFullNamesAcrossTwoLinesWithoutTruncation(t *testing.T) {
	fonts, err := loadCardFonts()
	if err != nil {
		t.Fatal(err)
	}
	segWidth := (cardWidth - 2*cardMargin - 140 - 110) / 6
	maxWidth := segWidth - 16

	for _, tc := range []struct {
		name string
		in   string
		want []string
	}{
		{"short name stays single line", "Kari", []string{"Kari"}},
		{"scorer full name wraps cleanly", "Oskar NYGAARD", []string{"Oskar", "NYGAARD"}},
		{"shooter full name wraps cleanly", "Elena SOLVANG", []string{"Elena", "SOLVANG"}},
		{"multi-word surname keeps words intact", "Anna-Lena VON BERG", []string{"Anna-Lena", "VON BERG"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := wrapLines(fonts.small, tc.in, maxWidth)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("wrapLines(%q, %d) = %q, want %q", tc.in, maxWidth, got, tc.want)
			}
		})
	}
}

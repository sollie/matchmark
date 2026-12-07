package service

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/sollie/matchmark/internal/report"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/rulebook"
)

const (
	FormatXLSX = "xlsx"
	FormatCSV  = "csv"
	FormatAll  = "all"

	skippedFile  = "SKIPPED.txt"
	maxNameRunes = 60
)

type Download struct {
	BaseName string
	Data     []byte
}

type ScorecardScorer struct {
	Segment     int    `json:"segment"`
	SegmentName string `json:"segment_name"`
	Scorer      string `json:"scorer"`
}

type ScorecardSummary struct {
	Shooter     string            `json:"shooter"`
	Lane        int               `json:"lane"`
	ImageWidth  int               `json:"image_width"`
	ImageHeight int               `json:"image_height"`
	Scorers     []ScorecardScorer `json:"scorers"`
}

type exportBranding struct {
	clubName string
	logo     ClubLogo
}

type matchExport struct {
	match       repository.Match
	competition repository.Competition
	course      rulebook.Course
	entries     []repository.ReportEntry
	branding    exportBranding
}

type competitionExport struct {
	competition repository.Competition
	matches     []matchExport
	skipped     []repository.Match
}

func (s *Service) loadExportBranding(ctx context.Context) (exportBranding, error) {
	name, logo, err := s.clubBranding(ctx)
	if err != nil {
		return exportBranding{}, err
	}
	return exportBranding{clubName: name, logo: logo}, nil
}

func acceptedOnlyEntries(entries []repository.ReportEntry) []repository.ReportEntry {
	for i := range entries {
		for j := range entries[i].Segments {
			if entries[i].Segments[j].Status != repository.StatusAccepted {
				entries[i].Segments[j].Counts = repository.RingCounts{}
			}
		}
	}
	return entries
}

func (s *Service) buildMatchExport(ctx context.Context, match repository.Match, comp repository.Competition, branding exportBranding) (matchExport, error) {
	course, err := rulebook.CourseByKey(match.Course)
	if err != nil {
		return matchExport{}, err
	}
	entries, err := s.repo.ReportEntries(ctx, match.ID)
	if err != nil {
		return matchExport{}, err
	}
	return matchExport{
		match:       match,
		competition: comp,
		course:      course,
		entries:     acceptedOnlyEntries(entries),
		branding:    branding,
	}, nil
}

func (s *Service) loadMatchExport(ctx context.Context, matchID int64, finishedOnly bool) (matchExport, error) {
	match, err := s.repo.GetMatch(ctx, matchID)
	if err != nil {
		return matchExport{}, mapRepoErr(err)
	}
	if finishedOnly && MatchStatus(match.Status) != StatusFinished {
		return matchExport{}, ErrNotFound
	}
	comp, err := s.repo.GetCompetition(ctx, match.CompetitionID)
	if err != nil {
		return matchExport{}, mapRepoErr(err)
	}
	branding, err := s.loadExportBranding(ctx)
	if err != nil {
		return matchExport{}, err
	}
	return s.buildMatchExport(ctx, match, comp, branding)
}

func (s *Service) loadCompetitionExport(ctx context.Context, competitionID int64, include func(repository.Match) bool) (competitionExport, error) {
	comp, err := s.repo.GetCompetition(ctx, competitionID)
	if err != nil {
		return competitionExport{}, mapRepoErr(err)
	}
	matches, err := s.repo.ListCompetitionMatches(ctx, competitionID)
	if err != nil {
		return competitionExport{}, err
	}
	var selected []repository.Match
	var skipped []repository.Match
	for _, m := range matches {
		if MatchStatus(m.Status) != StatusFinished {
			skipped = append(skipped, m)
			continue
		}
		if include == nil || include(m) {
			selected = append(selected, m)
		}
	}
	out := competitionExport{competition: comp, skipped: skipped}
	if len(selected) == 0 {
		return out, nil
	}
	branding, err := s.loadExportBranding(ctx)
	if err != nil {
		return competitionExport{}, err
	}
	out.matches = make([]matchExport, 0, len(selected))
	for _, m := range selected {
		me, err := s.buildMatchExport(ctx, m, comp, branding)
		if err != nil {
			return competitionExport{}, err
		}
		out.matches = append(out.matches, me)
	}
	return out, nil
}

func (e matchExport) reportData() report.Data {
	return report.Data{Match: e.match, Entries: e.entries}
}

func (e matchExport) workbook() (Download, error) {
	out, err := report.Workbook(e.reportData())
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(e.match.Name, e.match.Date), Data: out}, nil
}

func (e matchExport) csv() (Download, error) {
	out, err := report.CSV(e.reportData())
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(e.match.Name, e.match.Date), Data: out}, nil
}

func (e matchExport) resultsPDFData(vis repository.Visibility, generated time.Time) (report.ResultsPDFData, error) {
	return NewMatchProjection(e.match, vis, e.entries).ResultsPDFData(PDFMeta{
		Competition: e.competition.Name,
		Range:       e.competition.RangeName,
		ClubName:    e.branding.clubName,
		Logo:        e.branding.logo.Data,
		LogoType:    e.branding.logo.ContentType,
		Generated:   generated,
	})
}

func (e matchExport) resultsPDF(vis repository.Visibility, generated time.Time) (Download, error) {
	data, err := e.resultsPDFData(vis, generated)
	if err != nil {
		return Download{}, err
	}
	pdf, err := report.ResultsPDF(data)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(e.match.Name, e.match.Date) + "-results", Data: pdf}, nil
}

func (e matchExport) scorecard(lane int) (report.ScorecardData, error) {
	for _, entry := range e.entries {
		if entry.Lane == lane && !entry.Withdrawn {
			return report.ScorecardData{
				Match:    e.match,
				Entry:    entry,
				Course:   e.course,
				ClubName: e.branding.clubName,
				Logo:     e.branding.logo.Data,
			}, nil
		}
	}
	return report.ScorecardData{}, ErrNotFound
}

func (e matchExport) scorecardSummary(lane int) (ScorecardSummary, error) {
	card, err := e.scorecard(lane)
	if err != nil {
		return ScorecardSummary{}, err
	}
	shooter := card.Entry.Shooter
	w, h := report.ScorecardDimensions()
	summary := ScorecardSummary{
		Shooter:     shooter.FirstName + " " + shooter.LastName,
		Lane:        lane,
		ImageWidth:  w,
		ImageHeight: h,
		Scorers:     []ScorecardScorer{},
	}
	names := map[int]string{}
	for _, seg := range card.Course.Segments {
		names[seg.Number] = seg.Name
	}
	for _, st := range card.Entry.Segments {
		if st.Status == repository.StatusAccepted {
			summary.Scorers = append(summary.Scorers, ScorecardScorer{
				Segment:     st.Number,
				SegmentName: names[st.Number],
				Scorer:      report.ScorerLabel(st),
			})
		}
	}
	return summary, nil
}

func (e matchExport) scorecardPNG(lane int) (Download, error) {
	card, err := e.scorecard(lane)
	if err != nil {
		return Download{}, err
	}
	png, err := report.ScorecardPNG(card)
	if err != nil {
		return Download{}, err
	}
	base := fmt.Sprintf("%s-lane-%d", downloadBaseName(e.match.Name, e.match.Date), lane)
	return Download{BaseName: base, Data: png}, nil
}

func (ce competitionExport) resultsPDF(generated time.Time) (Download, error) {
	if len(ce.matches) == 0 {
		return Download{}, ErrNothingToReport
	}
	sections := make([]report.ResultsPDFData, 0, len(ce.matches))
	for _, m := range ce.matches {
		data, err := m.resultsPDFData(showAll, generated)
		if err != nil {
			return Download{}, err
		}
		sections = append(sections, data)
	}
	pdf, err := report.CompetitionResultsPDF(ce.competition.Name, sections)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(ce.competition.Name, ce.competition.StartDate) + "-results", Data: pdf}, nil
}

func (ce competitionExport) workbook1500() (Download, error) {
	var entries []repository.ReportEntry
	for _, m := range ce.matches {
		entries = append(entries, m.entries...)
	}
	if len(entries) == 0 {
		return Download{}, ErrNothingToReport
	}
	out, err := report.CombinedWorkbook(ce.competition, entries)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(ce.competition.Name, ce.competition.StartDate) + "-1500", Data: out}, nil
}

func (ce competitionExport) zipArchive(format string, generated time.Time) (Download, error) {
	exts, err := zipFormatExts(format)
	if err != nil {
		return Download{}, err
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	used := map[string]bool{}
	for _, m := range ce.matches {
		base := uniqueName(used, downloadBaseName(m.match.Name, m.match.Date)+"-"+m.match.Course, m.match.ID)
		for _, ext := range exts {
			var file Download
			switch ext {
			case FormatXLSX:
				file, err = m.workbook()
			case FormatCSV:
				file, err = m.csv()
			}
			if err != nil {
				return Download{}, err
			}
			path := base + "." + ext
			if format == FormatAll {
				path = base + "/" + path
			}
			if err := addZipFile(zw, path, file.Data); err != nil {
				return Download{}, err
			}
		}
	}
	if format == FormatAll && len(ce.matches) > 0 {
		pdf, err := ce.resultsPDF(generated)
		if err != nil {
			return Download{}, err
		}
		if err := addZipFile(zw, pdf.BaseName+".pdf", pdf.Data); err != nil {
			return Download{}, err
		}
	}
	if len(ce.skipped) > 0 {
		lines := make([]string, len(ce.skipped))
		for i, m := range ce.skipped {
			lines[i] = fmt.Sprintf("%s (%s, course %s): %s", m.Name, m.Date, m.Course, m.Status)
		}
		list := "Matches skipped because they are not finished:\n" + strings.Join(lines, "\n") + "\n"
		if err := addZipFile(zw, skippedFile, []byte(list)); err != nil {
			return Download{}, err
		}
	}
	if err := zw.Close(); err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(ce.competition.Name, ce.competition.StartDate) + "-" + format, Data: buf.Bytes()}, nil
}

func zipFormatExts(format string) ([]string, error) {
	switch format {
	case FormatXLSX, FormatCSV:
		return []string{format}, nil
	case FormatAll:
		return []string{FormatXLSX, FormatCSV}, nil
	}
	return nil, ErrInvalid
}

func uniqueName(used map[string]bool, base string, id int64) string {
	if used[base] {
		base += "-" + strconv.FormatInt(id, 10)
	}
	used[base] = true
	return base
}

func addZipFile(zw *zip.Writer, name string, data []byte) error {
	w, err := zw.Create(name)
	if err != nil {
		return err
	}
	_, err = w.Write(data)
	return err
}

func downloadBaseName(name, date string) string {
	var b strings.Builder
	pendingDash := false
	count := 0
	for _, r := range name {
		if count >= maxNameRunes {
			break
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			if pendingDash && b.Len() > 0 {
				b.WriteByte('-')
			}
			pendingDash = false
			b.WriteRune(r)
			count++
		} else {
			pendingDash = true
		}
	}
	base := b.String()
	if base == "" {
		base = "results"
	}
	return base + "-" + date
}

func (s *Service) ResultsWorkbook(ctx context.Context, matchID int64) (Download, error) {
	snap, err := s.loadMatchExport(ctx, matchID, false)
	if err != nil {
		return Download{}, err
	}
	file, err := snap.workbook()
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("match", matchID), Details: "xlsx"}})
	return file, nil
}

func (s *Service) ResultsCSV(ctx context.Context, matchID int64) (Download, error) {
	snap, err := s.loadMatchExport(ctx, matchID, false)
	if err != nil {
		return Download{}, err
	}
	file, err := snap.csv()
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("match", matchID), Details: "csv"}})
	return file, nil
}

func (s *Service) PublicResultsPDF(ctx context.Context, matchID int64) (Download, error) {
	snap, err := s.loadMatchExport(ctx, matchID, true)
	if err != nil {
		return Download{}, err
	}
	vis, err := s.repo.GetVisibility(ctx, matchID)
	if err != nil {
		return Download{}, mapRepoErr(err)
	}
	return snap.resultsPDF(vis, time.Now())
}

func (s *Service) AdminResultsPDF(ctx context.Context, matchID int64) (Download, error) {
	snap, err := s.loadMatchExport(ctx, matchID, false)
	if err != nil {
		return Download{}, err
	}
	file, err := snap.resultsPDF(showAll, time.Now())
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("match", matchID), Details: "pdf"}})
	return file, nil
}

func (s *Service) ScorecardSummary(ctx context.Context, matchID int64, lane int) (ScorecardSummary, error) {
	snap, err := s.loadMatchExport(ctx, matchID, true)
	if err != nil {
		return ScorecardSummary{}, err
	}
	return snap.scorecardSummary(lane)
}

func (s *Service) ScorecardPNG(ctx context.Context, matchID int64, lane int) (Download, error) {
	snap, err := s.loadMatchExport(ctx, matchID, true)
	if err != nil {
		return Download{}, err
	}
	return snap.scorecardPNG(lane)
}

func (s *Service) CompetitionResultsPDF(ctx context.Context, competitionID int64) (Download, error) {
	ce, err := s.loadCompetitionExport(ctx, competitionID, nil)
	if err != nil {
		return Download{}, err
	}
	file, err := ce.resultsPDF(time.Now())
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "pdf"}})
	return file, nil
}

func (s *Service) CompetitionDownload(ctx context.Context, competitionID int64, format string) (Download, error) {
	if _, err := zipFormatExts(format); err != nil {
		return Download{}, err
	}
	ce, err := s.loadCompetitionExport(ctx, competitionID, nil)
	if err != nil {
		return Download{}, err
	}
	file, err := ce.zipArchive(format, time.Now())
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "zip " + format}})
	return file, nil
}

func (s *Service) CompetitionWorkbook1500(ctx context.Context, competitionID int64) (Download, error) {
	ce, err := s.loadCompetitionExport(ctx, competitionID, func(m repository.Match) bool {
		return rulebook.Is1500(m.Course)
	})
	if err != nil {
		return Download{}, err
	}
	file, err := ce.workbook1500()
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "xlsx 1500"}})
	return file, nil
}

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

type clubSettings struct {
	clubName string
	logo     ClubLogo
}

type matchReport struct {
	match       repository.Match
	competition repository.Competition
	course      rulebook.Course
	entries     []repository.ReportEntry
	club        clubSettings
}

type competitionReport struct {
	competition repository.Competition
	matches     []matchReport
	skipped     []repository.Match
}

func (s *Service) loadClubSettings(ctx context.Context) (clubSettings, error) {
	name, logo, err := s.clubBranding(ctx)
	if err != nil {
		return clubSettings{}, err
	}
	return clubSettings{clubName: name, logo: logo}, nil
}

func (s *Service) buildMatchReport(ctx context.Context, match repository.Match, comp repository.Competition, club clubSettings) (matchReport, error) {
	course, err := rulebook.CourseByKey(match.Course)
	if err != nil {
		return matchReport{}, err
	}
	entries, err := s.repo.ReportEntries(ctx, match.ID)
	if err != nil {
		return matchReport{}, err
	}
	return matchReport{
		match:       match,
		competition: comp,
		course:      course,
		entries:     NewMatchProjection(match, showAll, entries).AcceptedEntries(),
		club:        club,
	}, nil
}

func (s *Service) loadMatchReport(ctx context.Context, matchID int64, finishedOnly bool) (matchReport, error) {
	match, err := s.repo.GetMatch(ctx, matchID)
	if err != nil {
		return matchReport{}, mapRepoErr(err)
	}
	if finishedOnly && MatchStatus(match.Status) != StatusFinished {
		return matchReport{}, ErrNotFound
	}
	comp, err := s.repo.GetCompetition(ctx, match.CompetitionID)
	if err != nil {
		return matchReport{}, mapRepoErr(err)
	}
	club, err := s.loadClubSettings(ctx)
	if err != nil {
		return matchReport{}, err
	}
	return s.buildMatchReport(ctx, match, comp, club)
}

func (s *Service) loadCompetitionReport(ctx context.Context, competitionID int64, include func(repository.Match) bool) (competitionReport, error) {
	comp, err := s.repo.GetCompetition(ctx, competitionID)
	if err != nil {
		return competitionReport{}, mapRepoErr(err)
	}
	matches, err := s.repo.ListCompetitionMatches(ctx, competitionID)
	if err != nil {
		return competitionReport{}, err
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
	out := competitionReport{competition: comp, skipped: skipped}
	if len(selected) == 0 {
		return out, nil
	}
	club, err := s.loadClubSettings(ctx)
	if err != nil {
		return competitionReport{}, err
	}
	out.matches = make([]matchReport, 0, len(selected))
	for _, m := range selected {
		mr, err := s.buildMatchReport(ctx, m, comp, club)
		if err != nil {
			return competitionReport{}, err
		}
		out.matches = append(out.matches, mr)
	}
	return out, nil
}

func (r matchReport) reportData() report.Data {
	return report.Data{Match: r.match, Entries: r.entries}
}

func (r matchReport) workbook() (Download, error) {
	out, err := report.Workbook(r.reportData())
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(r.match.Name, r.match.Date), Data: out}, nil
}

func (r matchReport) csv() (Download, error) {
	out, err := report.CSV(r.reportData())
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(r.match.Name, r.match.Date), Data: out}, nil
}

func (r matchReport) resultsPDFData(vis repository.Visibility, generated time.Time) (report.ResultsPDFData, error) {
	return NewMatchProjection(r.match, vis, r.entries).ResultsPDFData(PDFMeta{
		Competition: r.competition.Name,
		Range:       r.competition.RangeName,
		ClubName:    r.club.clubName,
		Logo:        r.club.logo.Data,
		LogoType:    r.club.logo.ContentType,
		Generated:   generated,
	})
}

func (r matchReport) resultsPDF(vis repository.Visibility, generated time.Time) (Download, error) {
	data, err := r.resultsPDFData(vis, generated)
	if err != nil {
		return Download{}, err
	}
	pdf, err := report.ResultsPDF(data)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(r.match.Name, r.match.Date) + "-results", Data: pdf}, nil
}

func (r matchReport) scorecard(lane int) (report.ScorecardData, error) {
	for _, entry := range r.entries {
		if entry.Lane == lane && !entry.Withdrawn {
			return report.ScorecardData{
				Match:    r.match,
				Entry:    entry,
				Course:   r.course,
				ClubName: r.club.clubName,
				Logo:     r.club.logo.Data,
			}, nil
		}
	}
	return report.ScorecardData{}, ErrNotFound
}

func (r matchReport) scorecardSummary(lane int) (ScorecardSummary, error) {
	card, err := r.scorecard(lane)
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

func (r matchReport) scorecardPNG(lane int) (Download, error) {
	card, err := r.scorecard(lane)
	if err != nil {
		return Download{}, err
	}
	png, err := report.ScorecardPNG(card)
	if err != nil {
		return Download{}, err
	}
	base := fmt.Sprintf("%s-lane-%d", downloadBaseName(r.match.Name, r.match.Date), lane)
	return Download{BaseName: base, Data: png}, nil
}

func (cr competitionReport) resultsPDF(generated time.Time) (Download, error) {
	if len(cr.matches) == 0 {
		return Download{}, ErrNothingToReport
	}
	sections := make([]report.ResultsPDFData, 0, len(cr.matches))
	for _, m := range cr.matches {
		data, err := m.resultsPDFData(showAll, generated)
		if err != nil {
			return Download{}, err
		}
		sections = append(sections, data)
	}
	pdf, err := report.CompetitionResultsPDF(cr.competition.Name, sections)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(cr.competition.Name, cr.competition.StartDate) + "-results", Data: pdf}, nil
}

func (cr competitionReport) workbook1500() (Download, error) {
	var entries []repository.ReportEntry
	for _, m := range cr.matches {
		entries = append(entries, m.entries...)
	}
	if len(entries) == 0 {
		return Download{}, ErrNothingToReport
	}
	out, err := report.CombinedWorkbook(cr.competition, entries)
	if err != nil {
		return Download{}, err
	}
	return Download{BaseName: downloadBaseName(cr.competition.Name, cr.competition.StartDate) + "-1500", Data: out}, nil
}

func (cr competitionReport) zipArchive(format string, generated time.Time) (Download, error) {
	exts, err := zipFormatExts(format)
	if err != nil {
		return Download{}, err
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	used := map[string]bool{}
	for _, m := range cr.matches {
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
	if format == FormatAll && len(cr.matches) > 0 {
		pdf, err := cr.resultsPDF(generated)
		if err != nil {
			return Download{}, err
		}
		if err := addZipFile(zw, pdf.BaseName+".pdf", pdf.Data); err != nil {
			return Download{}, err
		}
	}
	if len(cr.skipped) > 0 {
		lines := make([]string, len(cr.skipped))
		for i, m := range cr.skipped {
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
	return Download{BaseName: downloadBaseName(cr.competition.Name, cr.competition.StartDate) + "-" + format, Data: buf.Bytes()}, nil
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
	snap, err := s.loadMatchReport(ctx, matchID, false)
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
	snap, err := s.loadMatchReport(ctx, matchID, false)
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
	snap, err := s.loadMatchReport(ctx, matchID, true)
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
	snap, err := s.loadMatchReport(ctx, matchID, false)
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
	snap, err := s.loadMatchReport(ctx, matchID, true)
	if err != nil {
		return ScorecardSummary{}, err
	}
	return snap.scorecardSummary(lane)
}

func (s *Service) ScorecardPNG(ctx context.Context, matchID int64, lane int) (Download, error) {
	snap, err := s.loadMatchReport(ctx, matchID, true)
	if err != nil {
		return Download{}, err
	}
	return snap.scorecardPNG(lane)
}

func (s *Service) CompetitionResultsPDF(ctx context.Context, competitionID int64) (Download, error) {
	cr, err := s.loadCompetitionReport(ctx, competitionID, nil)
	if err != nil {
		return Download{}, err
	}
	file, err := cr.resultsPDF(time.Now())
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
	cr, err := s.loadCompetitionReport(ctx, competitionID, nil)
	if err != nil {
		return Download{}, err
	}
	file, err := cr.zipArchive(format, time.Now())
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "zip " + format}})
	return file, nil
}

func (s *Service) CompetitionWorkbook1500(ctx context.Context, competitionID int64) (Download, error) {
	cr, err := s.loadCompetitionReport(ctx, competitionID, func(m repository.Match) bool {
		return rulebook.Is1500(m.Course)
	})
	if err != nil {
		return Download{}, err
	}
	file, err := cr.workbook1500()
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "xlsx 1500"}})
	return file, nil
}

package service

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/sollie/matchmark/internal/report"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/rulebook"
)

const (
	FormatXLSX = "xlsx"
	FormatCSV  = "csv"
	FormatAll  = "all"

	skippedFile = "SKIPPED.txt"
)

type matchRenderer func(ctx context.Context, matchID int64) (Download, error)

func (s *Service) renderers(format string) ([]string, map[string]matchRenderer, error) {
	all := map[string]matchRenderer{
		FormatXLSX: s.renderWorkbook,
		FormatCSV:  s.renderCSV,
	}
	switch format {
	case FormatXLSX, FormatCSV:
		return []string{format}, all, nil
	case FormatAll:
		return []string{FormatXLSX, FormatCSV}, all, nil
	}
	return nil, nil, ErrInvalid
}

func (s *Service) CompetitionDownload(ctx context.Context, competitionID int64, format string) (Download, error) {
	exts, render, err := s.renderers(format)
	if err != nil {
		return Download{}, err
	}
	comp, err := s.repo.GetCompetition(ctx, competitionID)
	if err != nil {
		return Download{}, mapRepoErr(err)
	}
	matches, err := s.repo.ListCompetitionMatches(ctx, competitionID)
	if err != nil {
		return Download{}, err
	}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	used := map[string]bool{}
	var skipped []string
	hasFinished := false
	for _, m := range matches {
		if MatchStatus(m.Status) != StatusFinished {
			skipped = append(skipped, fmt.Sprintf("%s (%s, course %s): %s", m.Name, m.Date, m.Course, m.Status))
			continue
		}
		hasFinished = true
		base := uniqueName(used, downloadBaseName(m.Name, m.Date)+"-"+m.Course, m.ID)
		for _, ext := range exts {
			file, err := render[ext](ctx, m.ID)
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
	if format == FormatAll && hasFinished {
		pdf, err := s.competitionResultsPDF(ctx, comp, matches)
		if err != nil {
			return Download{}, err
		}
		if err := addZipFile(zw, pdf.BaseName+".pdf", pdf.Data); err != nil {
			return Download{}, err
		}
	}
	if len(skipped) > 0 {
		list := "Matches skipped because they are not finished:\n" + strings.Join(skipped, "\n") + "\n"
		if err := addZipFile(zw, skippedFile, []byte(list)); err != nil {
			return Download{}, err
		}
	}
	if err := zw.Close(); err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "zip " + format}})
	return Download{BaseName: downloadBaseName(comp.Name, comp.StartDate) + "-" + format, Data: buf.Bytes()}, nil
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

func (s *Service) CompetitionWorkbook1500(ctx context.Context, competitionID int64) (Download, error) {
	comp, err := s.repo.GetCompetition(ctx, competitionID)
	if err != nil {
		return Download{}, mapRepoErr(err)
	}
	matches, err := s.repo.ListCompetitionMatches(ctx, competitionID)
	if err != nil {
		return Download{}, err
	}
	var entries []repository.ReportEntry
	for _, m := range matches {
		if MatchStatus(m.Status) != StatusFinished || !rulebook.Is1500(m.Course) {
			continue
		}
		data, err := s.loadReport(ctx, m.ID)
		if err != nil {
			return Download{}, err
		}
		entries = append(entries, data.Entries...)
	}
	if len(entries) == 0 {
		return Download{}, ErrNothingToReport
	}
	out, err := report.CombinedWorkbook(comp, entries)
	if err != nil {
		return Download{}, err
	}
	s.changes.Record(ctx, Change{Audit: AuditEvent{Action: "report.download", Target: idTarget("competition", competitionID), Details: "xlsx 1500"}})
	return Download{BaseName: downloadBaseName(comp.Name, comp.StartDate) + "-1500", Data: out}, nil
}

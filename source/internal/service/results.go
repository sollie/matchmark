package service

import (
	"context"

	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/wa1500"
)

type ResultsMatch struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	Date        string `json:"date"`
	Course      string `json:"course"`
	CourseLabel string `json:"course_label"`
	Range       string `json:"range,omitempty"`
}

type ResultsSegment struct {
	Segment    int             `json:"segment"`
	Score      *int            `json:"score,omitempty"`
	RingCounts *RingCountsView `json:"ring_counts,omitempty"`
}

type ResultsRow struct {
	Rank      int                    `json:"rank"`
	LastName  *string                `json:"last_name,omitempty"`
	FirstName *string                `json:"first_name,omitempty"`
	WAID      *string                `json:"waid,omitempty"`
	Club      *string                `json:"club,omitempty"`
	Country   *string                `json:"country,omitempty"`
	Class     *wa1500.Classification `json:"classification,omitempty"`
	CompeteAs *wa1500.Classification `json:"class,omitempty"`
	Remarks   *string                `json:"remarks,omitempty"`
	Segments  []ResultsSegment       `json:"segments"`
	Total     int                    `json:"total"`
	XCount    *int                   `json:"x_count,omitempty"`
}

type ResultsDNFRow struct {
	LastName  *string          `json:"last_name,omitempty"`
	FirstName *string          `json:"first_name,omitempty"`
	WAID      *string          `json:"waid,omitempty"`
	Club      *string          `json:"club,omitempty"`
	Country   *string          `json:"country,omitempty"`
	Remarks   *string          `json:"remarks,omitempty"`
	Segments  []ResultsSegment `json:"segments"`
}

type ResultsGroup struct {
	Class wa1500.Classification `json:"class"`
	Rows  []ResultsRow          `json:"rows"`
}

type ResultsCategory struct {
	Category     string          `json:"category"`
	Rows         []ResultsRow    `json:"rows"`
	Groups       []ResultsGroup  `json:"groups"`
	DidNotFinish []ResultsDNFRow `json:"did_not_finish"`
}

type ResultsNewShooter struct {
	LastName  string  `json:"last_name"`
	FirstName string  `json:"first_name"`
	Category  string  `json:"category"`
	Club      *string `json:"club,omitempty"`
	Country   *string `json:"country,omitempty"`
	Total     int     `json:"total"`
	XCount    *int    `json:"x_count,omitempty"`
}

type ResultsView struct {
	Match       ResultsMatch        `json:"match"`
	Segments    []int               `json:"segments"`
	Categories  []ResultsCategory   `json:"categories"`
	NewShooters []ResultsNewShooter `json:"new_shooters"`
}

var showAll = repository.Visibility{Names: true, Clubs: true, Countries: true, SegmentScores: true, RingCounts: true}

func (s *Service) PublicResults(ctx context.Context, matchID int64) (ResultsView, error) {
	comp, err := s.repo.GetMatch(ctx, matchID)
	if err != nil {
		return ResultsView{}, mapRepoErr(err)
	}
	if MatchStatus(comp.Status) != StatusFinished {
		return ResultsView{}, ErrNotFound
	}
	vis, err := s.repo.GetVisibility(ctx, matchID)
	if err != nil {
		return ResultsView{}, mapRepoErr(err)
	}
	return s.results(ctx, comp, vis)
}

func (s *Service) AdminResults(ctx context.Context, matchID int64) (ResultsView, error) {
	comp, err := s.repo.GetMatch(ctx, matchID)
	if err != nil {
		return ResultsView{}, mapRepoErr(err)
	}
	return s.results(ctx, comp, showAll)
}

func (s *Service) results(ctx context.Context, comp repository.Match, vis repository.Visibility) (ResultsView, error) {
	entries, err := s.repo.ReportEntries(ctx, comp.ID)
	if err != nil {
		return ResultsView{}, err
	}
	competition, err := s.repo.GetCompetition(ctx, comp.CompetitionID)
	if err != nil {
		return ResultsView{}, err
	}
	return NewMatchProjection(comp, vis, entries).Results(competition.RangeName)
}

package service

import (
	"sort"
	"time"

	"github.com/sollie/matchmark/internal/report"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/rulebook"
	"github.com/sollie/matchmark/internal/wa1500"
)

type RingCountsView struct {
	X     int `json:"x"`
	Ten   int `json:"10"`
	Nine  int `json:"9"`
	Eight int `json:"8"`
	Seven int `json:"7"`
	Zero  int `json:"0"`
	Miss  int `json:"miss"`
}

type SegmentScoreView struct {
	Segment  int             `json:"segment"`
	Score    *int            `json:"score,omitempty"`
	Accepted bool            `json:"accepted"`
	State    SegmentState    `json:"state"`
	Counts   *RingCountsView `json:"ring_counts,omitempty"`
}

type SegmentState string

const (
	SegmentNotStarted         SegmentState = "not_started"
	SegmentInProgress         SegmentState = "in_progress"
	SegmentAwaitingAcceptance SegmentState = "awaiting_acceptance"
	SegmentAccepted           SegmentState = "accepted"
)

type StandingView struct {
	Lane       int                    `json:"lane"`
	Category   string                 `json:"category"`
	Withdrawn  bool                   `json:"withdrawn"`
	Total      int                    `json:"total"`
	LastName   *string                `json:"last_name,omitempty"`
	FirstName  *string                `json:"first_name,omitempty"`
	Club       *string                `json:"club,omitempty"`
	Country    *string                `json:"country,omitempty"`
	Class      *wa1500.Classification `json:"classification,omitempty"`
	CompeteAs  *wa1500.Classification `json:"class,omitempty"`
	ClassGroup *wa1500.Classification `json:"class_group,omitempty"`
	XCount     *int                   `json:"x_count,omitempty"`
	RingCounts *RingCountsView        `json:"ring_counts,omitempty"`
	Segments   []SegmentScoreView     `json:"segments,omitempty"`
}

var classOrder = []wa1500.Classification{wa1500.HighMaster, wa1500.Master, wa1500.Expert, wa1500.Sharpshooter, wa1500.Marksman, wa1500.Unclassified}

func classificationPtr(v *int) *wa1500.Classification {
	if v == nil {
		return nil
	}
	c := wa1500.Classification(*v)
	return &c
}

func ringCountsView(c repository.RingCounts) RingCountsView {
	return RingCountsView{X: c.X, Ten: c.Ten, Nine: c.Nine, Eight: c.Eight, Seven: c.Seven, Zero: c.Zero, Miss: c.Miss}
}

func segmentState(st repository.SegmentStatus, number, currentSegment int) SegmentState {
	switch st {
	case repository.StatusAccepted:
		return SegmentAccepted
	case repository.StatusAwaitingAcceptance:
		return SegmentAwaitingAcceptance
	}
	if number > currentSegment {
		return SegmentNotStarted
	}
	return SegmentInProgress
}

type scoredSegment struct {
	number   int
	status   repository.SegmentStatus
	accepted bool
	score    int
	counts   repository.RingCounts
}

type scoredEntry struct {
	entry          repository.ReportEntry
	id             repository.EntryIdentity
	effectiveClass *wa1500.Classification
	total          int
	rings          repository.RingCounts
	segments       []scoredSegment
}

type maskedFields struct {
	lastName  *string
	firstName *string
	waid      *string
	club      *string
	country   *string
	class     *wa1500.Classification
	competeAs *wa1500.Classification
	remarks   *string
	xCount    *int
}

type MatchProjection struct {
	match   repository.Match
	vis     repository.Visibility
	entries []scoredEntry
	grouped map[string]bool
}

func NewMatchProjection(match repository.Match, vis repository.Visibility, entries []repository.ReportEntry) MatchProjection {
	scored := make([]scoredEntry, 0, len(entries))
	hasRanked := map[string]bool{}
	incomplete := map[string]bool{}
	for _, e := range entries {
		se := scoreEntry(e)
		scored = append(scored, se)
		if !e.Withdrawn {
			hasRanked[e.Category] = true
			if se.effectiveClass == nil {
				incomplete[e.Category] = true
			}
		}
	}
	grouped := map[string]bool{}
	if match.Classified {
		for cat := range hasRanked {
			if rulebook.IsClassified(cat) && !incomplete[cat] {
				grouped[cat] = true
			}
		}
	}
	return MatchProjection{
		match:   match,
		vis:     vis,
		entries: scored,
		grouped: grouped,
	}
}

func scoreEntry(e repository.ReportEntry) scoredEntry {
	id := e.Identity(e.Shooter.Club, e.Shooter.Country, e.Shooter.Classes)
	class := id.Class
	if class == nil && !e.Frozen() {
		class = id.Classification
	}
	se := scoredEntry{
		entry:          e,
		id:             id,
		effectiveClass: classificationPtr(class),
		segments:       make([]scoredSegment, 0, len(e.Segments)),
	}
	for _, st := range e.Segments {
		accepted := st.Status == repository.StatusAccepted
		var counts repository.RingCounts
		score := 0
		if accepted {
			counts = st.Counts
			score = counts.Score()
			se.total += score
			se.rings.X += counts.X
			se.rings.Ten += counts.Ten
			se.rings.Nine += counts.Nine
			se.rings.Eight += counts.Eight
			se.rings.Seven += counts.Seven
			se.rings.Zero += counts.Zero
			se.rings.Miss += counts.Miss
		}
		se.segments = append(se.segments, scoredSegment{
			number:   st.Number,
			status:   st.Status,
			accepted: accepted,
			score:    score,
			counts:   counts,
		})
	}
	return se
}

func sortScored(rows []scoredEntry) {
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].total != rows[j].total {
			return rows[i].total > rows[j].total
		}
		return rows[i].rings.X > rows[j].rings.X
	})
}

func maskEntry(se scoredEntry, vis repository.Visibility) maskedFields {
	var m maskedFields
	if vis.Names {
		last, first := se.entry.Shooter.LastName, se.entry.Shooter.FirstName
		m.lastName, m.firstName = &last, &first
		if se.entry.Shooter.WAID != "" {
			waid := se.entry.Shooter.WAID
			m.waid = &waid
		}
		m.class = classificationPtr(se.id.Classification)
		m.competeAs = classificationPtr(se.id.Class)
		m.remarks = se.entry.Remarks
	}
	if vis.Clubs {
		club := se.id.Club
		m.club = &club
	}
	if vis.Countries {
		country := se.id.Country
		m.country = &country
	}
	if vis.RingCounts {
		x := se.rings.X
		m.xCount = &x
	}
	return m
}

func (p MatchProjection) AcceptedEntries() []repository.ReportEntry {
	out := make([]repository.ReportEntry, len(p.entries))
	for i, se := range p.entries {
		entry := se.entry
		entry.Segments = make([]repository.ReportSegment, len(se.entry.Segments))
		copy(entry.Segments, se.entry.Segments)
		for j, st := range se.segments {
			entry.Segments[j].Counts = st.counts
		}
		out[i] = entry
	}
	return out
}

func (p MatchProjection) Standings() []StandingView {
	ordered := append([]scoredEntry(nil), p.entries...)
	sortScored(ordered)
	out := make([]StandingView, 0, len(ordered))
	for _, se := range ordered {
		m := maskEntry(se, p.vis)
		v := StandingView{
			Lane:      se.entry.Lane,
			Category:  se.entry.Category,
			Withdrawn: se.entry.Withdrawn,
			Total:     se.total,
			LastName:  m.lastName,
			FirstName: m.firstName,
			Club:      m.club,
			Country:   m.country,
			Class:     m.class,
			CompeteAs: m.competeAs,
			XCount:    m.xCount,
			Segments:  make([]SegmentScoreView, 0, len(se.segments)),
		}
		if p.grouped[se.entry.Category] {
			v.ClassGroup = se.effectiveClass
		}
		if p.vis.RingCounts {
			c := ringCountsView(se.rings)
			v.RingCounts = &c
		}
		for _, st := range se.segments {
			sv := SegmentScoreView{
				Segment:  st.number,
				Accepted: st.accepted,
				State:    segmentState(st.status, st.number, p.match.CurrentSegment),
			}
			if p.vis.SegmentScores && st.accepted {
				score := st.score
				sv.Score = &score
				if p.vis.RingCounts {
					c := ringCountsView(st.counts)
					sv.Counts = &c
				}
			}
			v.Segments = append(v.Segments, sv)
		}
		out = append(out, v)
	}
	return out
}

type PDFMeta struct {
	Competition string
	Range       string
	ClubName    string
	Logo        []byte
	LogoType    string
	Generated   time.Time
}

type projectedGroup struct {
	class  *wa1500.Classification
	ranked []scoredEntry
}

type projectedCategory struct {
	category string
	grouped  bool
	groups   []projectedGroup
	ranked   []scoredEntry
	dnf      []scoredEntry
}

func (p MatchProjection) projectedCategories() []projectedCategory {
	byCategory := map[string][]scoredEntry{}
	dnfByCategory := map[string][]scoredEntry{}
	for _, se := range p.entries {
		if se.entry.Withdrawn {
			dnfByCategory[se.entry.Category] = append(dnfByCategory[se.entry.Category], se)
			continue
		}
		byCategory[se.entry.Category] = append(byCategory[se.entry.Category], se)
	}
	var out []projectedCategory
	for _, category := range rulebook.Categories() {
		ranked := byCategory[category]
		dnf := dnfByCategory[category]
		if len(ranked) == 0 && len(dnf) == 0 {
			continue
		}
		sortScored(ranked)
		pc := projectedCategory{
			category: category,
			grouped:  p.grouped[category],
			ranked:   ranked,
			dnf:      dnf,
		}
		if pc.grouped {
			groups := map[wa1500.Classification][]scoredEntry{}
			for _, se := range ranked {
				groups[*se.effectiveClass] = append(groups[*se.effectiveClass], se)
			}
			for _, class := range classOrder {
				members := groups[class]
				if len(members) == 0 {
					continue
				}
				c := class
				pc.groups = append(pc.groups, projectedGroup{class: &c, ranked: members})
			}
		}
		out = append(out, pc)
	}
	return out
}

func (p MatchProjection) newShooters(categories []projectedCategory) []ResultsNewShooter {
	out := []ResultsNewShooter{}
	if !p.vis.Names {
		return out
	}
	for _, pc := range categories {
		for _, se := range pc.ranked {
			if se.entry.Shooter.WAID == "" {
				out = append(out, projectNewShooter(se, pc.category, p.vis))
			}
		}
	}
	return out
}

func (p MatchProjection) Results(rangeName string) (ResultsView, error) {
	course, err := rulebook.CourseByKey(p.match.Course)
	if err != nil {
		return ResultsView{}, err
	}
	categories := p.projectedCategories()
	out := ResultsView{
		Match: ResultsMatch{
			ID:          p.match.ID,
			Name:        p.match.Name,
			Date:        p.match.Date,
			Course:      p.match.Course,
			CourseLabel: course.Label,
			Range:       rangeName,
		},
		Segments:    make([]int, len(course.Segments)),
		Categories:  []ResultsCategory{},
		NewShooters: p.newShooters(categories),
	}
	for i := range course.Segments {
		out.Segments[i] = course.Segments[i].Number
	}
	for _, pc := range categories {
		cat := ResultsCategory{
			Category:     pc.category,
			Rows:         []ResultsRow{},
			Groups:       []ResultsGroup{},
			DidNotFinish: make([]ResultsDNFRow, len(pc.dnf)),
		}
		if pc.grouped {
			for _, g := range pc.groups {
				cat.Groups = append(cat.Groups, ResultsGroup{Class: *g.class, Rows: projectRankedRows(g.ranked, p.vis)})
			}
		} else {
			cat.Rows = projectRankedRows(pc.ranked, p.vis)
		}
		for i, se := range pc.dnf {
			cat.DidNotFinish[i] = projectDNFRow(se, p.vis)
		}
		out.Categories = append(out.Categories, cat)
	}
	return out, nil
}

func (p MatchProjection) ResultsPDFData(meta PDFMeta) (report.ResultsPDFData, error) {
	course, err := rulebook.CourseByKey(p.match.Course)
	if err != nil {
		return report.ResultsPDFData{}, err
	}
	categories := p.projectedCategories()
	data := report.ResultsPDFData{
		ClubName:      meta.ClubName,
		Logo:          meta.Logo,
		LogoType:      meta.LogoType,
		Generated:     meta.Generated,
		Competition:   meta.Competition,
		Name:          p.match.Name,
		Date:          p.match.Date,
		CourseLabel:   course.Label,
		Referees:      officialNames(p.match.EffectiveReferees),
		RangeOfficers: officialNames(p.match.EffectiveRangeOfficers),
		Range:         meta.Range,
		Segments:      make([]int, len(course.Segments)),
		Headings:      make([]string, len(course.Segments)),
		SumGroups:     make([]report.ResultsPDFSumGroup, len(course.SumGroups)),
	}
	for i, seg := range course.Segments {
		data.Segments[i] = seg.Number
		data.Headings[i] = seg.Short
	}
	for i, g := range course.SumGroups {
		data.SumGroups[i] = report.ResultsPDFSumGroup{Heading: g.Heading, Segments: g.Segments}
	}
	for _, pc := range categories {
		sections := pc.groups
		if !pc.grouped {
			sections = []projectedGroup{{ranked: pc.ranked}}
		}
		cat := report.ResultsPDFCategory{Category: pc.category}
		for i, g := range sections {
			group := report.ResultsPDFGroup{}
			if g.class != nil {
				group.Class = g.class.Name()
			}
			group.Rows = projectRankedPDFRows(g.ranked, p.vis)
			if i == len(sections)-1 {
				for _, se := range pc.dnf {
					group.Rows = append(group.Rows, projectDNFPDFRow(se, p.vis))
				}
			}
			if len(group.Rows) > 0 {
				cat.Groups = append(cat.Groups, group)
			}
		}
		if len(cat.Groups) > 0 {
			data.Categories = append(data.Categories, cat)
		}
	}
	for _, ns := range p.newShooters(categories) {
		data.NewShooters = append(data.NewShooters, report.ResultsPDFNewShooter{
			LastName:  ns.LastName,
			FirstName: ns.FirstName,
			Category:  ns.Category,
			Club:      ns.Club,
			Country:   ns.Country,
			Total:     ns.Total,
			XCount:    ns.XCount,
		})
	}
	return data, nil
}

func rankEntries[T any](ranked []scoredEntry, build func(scoredEntry, int) T) []T {
	rows := make([]T, len(ranked))
	rank := 0
	for i, se := range ranked {
		if i == 0 || se.total != ranked[i-1].total || se.rings.X != ranked[i-1].rings.X {
			rank = i + 1
		}
		rows[i] = build(se, rank)
	}
	return rows
}

func projectRankedPDFRows(ranked []scoredEntry, vis repository.Visibility) []report.ResultsPDFRow {
	return rankEntries(ranked, func(se scoredEntry, rank int) report.ResultsPDFRow {
		m := maskEntry(se, vis)
		row := report.ResultsPDFRow{
			Rank:      rank,
			LastName:  m.lastName,
			FirstName: m.firstName,
			WAID:      m.waid,
			Club:      m.club,
			Country:   m.country,
			Remarks:   m.remarks,
			Segments:  projectPDFSegments(se.segments, vis),
			Total:     se.total,
			XCount:    m.xCount,
		}
		if m.class != nil {
			name := m.class.Name()
			row.Classification = &name
		}
		return row
	})
}

func projectDNFPDFRow(se scoredEntry, vis repository.Visibility) report.ResultsPDFRow {
	m := maskEntry(se, vis)
	return report.ResultsPDFRow{
		LastName:  m.lastName,
		FirstName: m.firstName,
		WAID:      m.waid,
		Club:      m.club,
		Country:   m.country,
		Remarks:   m.remarks,
		Segments:  projectPDFSegments(se.segments, vis),
		DNF:       true,
	}
}

func projectPDFSegments(segments []scoredSegment, vis repository.Visibility) []report.ResultsPDFSegment {
	out := make([]report.ResultsPDFSegment, len(segments))
	for i, st := range segments {
		ps := report.ResultsPDFSegment{Segment: st.number}
		if st.accepted && vis.SegmentScores {
			score := st.score
			ps.Score = &score
		}
		out[i] = ps
	}
	return out
}

func officialNames(list []repository.Official) []string {
	out := make([]string, 0, len(list))
	for _, o := range list {
		if o.Name != "" {
			out = append(out, o.Name)
		} else {
			out = append(out, o.WAID)
		}
	}
	return out
}

func projectRankedRows(ranked []scoredEntry, vis repository.Visibility) []ResultsRow {
	return rankEntries(ranked, func(se scoredEntry, rank int) ResultsRow {
		return projectResultsRow(se, rank, vis)
	})
}

func projectResultsSegments(segments []scoredSegment, vis repository.Visibility, includeRings bool) []ResultsSegment {
	out := make([]ResultsSegment, len(segments))
	for i, st := range segments {
		rs := ResultsSegment{Segment: st.number}
		if st.accepted {
			if vis.SegmentScores {
				score := st.score
				rs.Score = &score
			}
			if includeRings && vis.RingCounts {
				counts := ringCountsView(st.counts)
				rs.RingCounts = &counts
			}
		}
		out[i] = rs
	}
	return out
}

func projectResultsRow(se scoredEntry, rank int, vis repository.Visibility) ResultsRow {
	m := maskEntry(se, vis)
	return ResultsRow{
		Rank:      rank,
		LastName:  m.lastName,
		FirstName: m.firstName,
		WAID:      m.waid,
		Club:      m.club,
		Country:   m.country,
		Class:     m.class,
		CompeteAs: m.competeAs,
		Remarks:   m.remarks,
		Segments:  projectResultsSegments(se.segments, vis, true),
		Total:     se.total,
		XCount:    m.xCount,
	}
}

func projectNewShooter(se scoredEntry, category string, vis repository.Visibility) ResultsNewShooter {
	m := maskEntry(se, vis)
	return ResultsNewShooter{
		LastName:  se.entry.Shooter.LastName,
		FirstName: se.entry.Shooter.FirstName,
		Category:  category,
		Club:      m.club,
		Country:   m.country,
		Total:     se.total,
		XCount:    m.xCount,
	}
}

func projectDNFRow(se scoredEntry, vis repository.Visibility) ResultsDNFRow {
	m := maskEntry(se, vis)
	return ResultsDNFRow{
		LastName:  m.lastName,
		FirstName: m.firstName,
		WAID:      m.waid,
		Club:      m.club,
		Country:   m.country,
		Remarks:   m.remarks,
		Segments:  projectResultsSegments(se.segments, vis, false),
	}
}

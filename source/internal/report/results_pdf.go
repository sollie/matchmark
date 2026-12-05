package report

import (
	_ "embed"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/johnfercher/maroto/v2"
	"github.com/johnfercher/maroto/v2/pkg/components/col"
	"github.com/johnfercher/maroto/v2/pkg/components/image"
	"github.com/johnfercher/maroto/v2/pkg/components/page"
	"github.com/johnfercher/maroto/v2/pkg/components/row"
	"github.com/johnfercher/maroto/v2/pkg/components/text"
	"github.com/johnfercher/maroto/v2/pkg/config"
	"github.com/johnfercher/maroto/v2/pkg/consts/align"
	"github.com/johnfercher/maroto/v2/pkg/consts/border"
	"github.com/johnfercher/maroto/v2/pkg/consts/extension"
	"github.com/johnfercher/maroto/v2/pkg/consts/fontstyle"
	"github.com/johnfercher/maroto/v2/pkg/consts/orientation"
	"github.com/johnfercher/maroto/v2/pkg/consts/pagesize"
	"github.com/johnfercher/maroto/v2/pkg/core"
	"github.com/johnfercher/maroto/v2/pkg/fontrepository"
	"github.com/johnfercher/maroto/v2/pkg/props"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/goregular"
)

const (
	pdfFamily                = "go"
	pdfFontSize              = 8.0
	pdfMutedSize             = 7.0
	pdfHeaderValueSize       = 9.0
	pdfHeaderTitleSize       = 13.0
	pdfLineHeight            = 3.4
	pdfHeaderLineHeight      = 3.8
	pdfHeaderFieldGap        = 0.8
	pdfHeaderTitleLineHeight = 5.5
	pdfHeaderTitleGap        = 0.5
	pdfHeaderPadTop          = 1.0
	pdfHeaderPadBottom       = 1.0
	pdfHeaderPadLeft         = 2.0
	pdfHeaderPadRight        = 2.0
	pdfHeaderValueLeft       = 26.0
	pdfOfficialsPadY         = 1.5
	pdfPadY                  = 0.6
	pdfRowHeight             = 4.6
	pdfSectionHeight         = 8.0
	pdfGroupHeight           = 6.0
	pdfLogoHeight            = 24.0
	pdfHeadGap               = 2.0
	pdfMargin                = 12.0
	pdfFooterHeight          = 8.0
	pdfPageHeight            = 210.0 - 2*pdfMargin
	pdfKeepRows              = 2
	pdfDNF                   = "DNF"
)

//go:embed matchmark-icon.png
var matchMarkIcon []byte

//go:embed wa1500-logo.png
var wa1500Logo []byte

var (
	pdfHeaderFill  = &props.Color{Red: 238, Green: 238, Blue: 238}
	pdfMuted       = &props.Color{Red: 92, Green: 92, Blue: 92}
	pdfSectionFill = &props.Color{Red: 184, Green: 224, Blue: 160}
	pdfGroupFill   = &props.Color{Red: 228, Green: 241, Blue: 218}
	pdfGroupText   = &props.Color{Red: 46, Green: 84, Blue: 30}
)

type ResultsPDFSegment struct {
	Segment int
	Score   *int
}

type ResultsPDFRow struct {
	Rank           int
	LastName       *string
	FirstName      *string
	WAID           *string
	Club           *string
	Country        *string
	Remarks        *string
	Classification *string
	Segments       []ResultsPDFSegment
	Total          int
	XCount         *int
	DNF            bool
}

type ResultsPDFGroup struct {
	Class string
	Rows  []ResultsPDFRow
}

type ResultsPDFCategory struct {
	Category string
	Groups   []ResultsPDFGroup
}

type ResultsPDFSumGroup struct {
	Heading  string
	Segments []int
}

type ResultsPDFNewShooter struct {
	LastName  string
	FirstName string
	Category  string
	Club      *string
	Country   *string
	Total     int
	XCount    *int
}

type ResultsPDFData struct {
	ClubName      string
	Logo          []byte
	LogoType      string
	Generated     time.Time
	Competition   string
	Name          string
	Date          string
	CourseLabel   string
	Referees      []string
	RangeOfficers []string
	Range         string
	Segments      []int
	Headings      []string
	SumGroups     []ResultsPDFSumGroup
	Categories    []ResultsPDFCategory
	NewShooters   []ResultsPDFNewShooter
}

type pdfColumn struct {
	title  string
	weight int
	right  bool
	muted  bool
	flex   bool
	equal  bool
}

func ResultsPDF(d ResultsPDFData) ([]byte, error) {
	return CompetitionResultsPDF(d.Name, []ResultsPDFData{d})
}

func CompetitionResultsPDF(title string, matches []ResultsPDFData) ([]byte, error) {
	if len(matches) == 0 {
		return nil, errors.New("no matches to render")
	}
	fonts, err := fontrepository.New().
		AddUTF8FontFromBytes(pdfFamily, fontstyle.Normal, goregular.TTF).
		AddUTF8FontFromBytes(pdfFamily, fontstyle.Bold, gobold.TTF).
		Load()
	if err != nil {
		return nil, err
	}
	ms, err := newMeasurer()
	if err != nil {
		return nil, err
	}
	grid := pdfGrid
	generated := matches[0].Generated
	cfg := config.NewBuilder().
		WithPageSize(pagesize.A4).
		WithOrientation(orientation.Horizontal).
		WithLeftMargin(12).WithRightMargin(12).WithTopMargin(12).WithBottomMargin(12).
		WithMaxGridSize(grid).
		WithCustomFonts(fonts).
		WithPageNumber(props.PageNumber{
			Pattern: "Page {current} of {total}", Place: props.RightBottom,
			Family: pdfFamily, Size: 8, Color: pdfMuted,
		}).
		WithDefaultFont(&props.Font{Family: pdfFamily, Size: pdfFontSize}).
		WithCreationDate(generated).
		WithTitle(title, true).
		WithSequentialMode().
		Build()
	m := maroto.New(cfg)
	if err := m.RegisterFooter(footerRow(generated, grid)); err != nil {
		return nil, err
	}

	var pages []core.Page
	for _, d := range matches {
		pages = append(pages, matchPages(ms, d, grid)...)
	}
	m.AddPages(pages...)

	doc, err := m.Generate()
	if err != nil {
		return nil, err
	}
	return doc.GetBytes(), nil
}

func matchPages(ms *measurer, d ResultsPDFData, grid int) []core.Page {
	columns, cells := resultsColumns(d)
	var rowCells [][]string
	for _, r := range d.allRows() {
		rowCells = append(rowCells, cells(r))
	}
	ms.sizeColumns(columns, rowCells)
	newColumns, newCells := newShooterColumns(d)
	var newRowCells [][]string
	for _, n := range d.NewShooters {
		newRowCells = append(newRowCells, newCells(n))
	}
	ms.sizeColumns(newColumns, newRowCells)

	_, pageHeaderHeight := headerRows(ms, d, grid)
	flow := &pdfFlow{
		header: func() []core.Row {
			rows, _ := headerRows(ms, d, grid)
			return rows
		},
		headerHeight: pageHeaderHeight,
	}
	header, headerHeight := tableHeader(ms, columns, grid)
	for _, c := range d.Categories {
		flow.keep(pdfSectionHeight + pdfGroupHeight + headerHeight + pdfKeepRows*pdfRowHeight)
		flow.push(pdfSectionHeight, sectionRow(categoryTitle(c), grid))
		for _, g := range c.Groups {
			if g.Class != "" {
				flow.keep(pdfGroupHeight + headerHeight + pdfKeepRows*pdfRowHeight)
				flow.push(pdfGroupHeight, groupRow(g.Class, grid))
			}
			flow.push(headerHeight, header)
			for _, r := range g.Rows {
				tr, height := tableRow(ms, columns, cells(r), grid, false)
				flow.push(height, tr)
			}
			flow.push(pdfRowHeight, row.New(pdfRowHeight))
		}
	}
	if len(d.Categories) == 0 {
		flow.newPage()
		flow.push(pdfRowHeight, textRow("No results.", grid, props.Text{Size: pdfFontSize, Color: pdfMuted}))
	}
	if r, height, ok := officialsRow(ms, d, grid); ok {
		flow.push(height, r)
	}
	if len(d.NewShooters) > 0 {
		flow.newPage()
		newHeader, newHeaderHeight := tableHeader(ms, newColumns, grid)
		flow.push(pdfSectionHeight, sectionRow("New shooters", grid))
		flow.push(newHeaderHeight, newHeader)
		for _, nc := range newRowCells {
			tr, height := tableRow(ms, newColumns, nc, grid, false)
			flow.push(height, tr)
		}
	}
	return flow.pages
}

func resultsColumns(d ResultsPDFData) ([]pdfColumn, func(ResultsPDFRow) []string) {
	var first ResultsPDFRow
	rows := d.allRows()
	found := len(rows) > 0
	if found {
		first = rows[0]
	}
	for _, r := range rows {
		if !r.DNF {
			first = r
			break
		}
	}
	showNames := found && first.LastName != nil
	showClubs := found && first.Club != nil
	showCountries := found && first.Country != nil
	showSegments := found && len(first.Segments) > 0 && first.Segments[0].Score != nil
	showX := found && first.XCount != nil
	showRemarks, showClassification := false, false
	for _, r := range rows {
		showRemarks = showRemarks || r.Remarks != nil
		showClassification = showClassification || r.Classification != nil
	}
	showSums := showSegments && len(d.SumGroups) > 0

	columns := []pdfColumn{{title: "Rank", right: true}}
	if showNames {
		columns = append(columns, pdfColumn{title: "WAID", muted: true}, pdfColumn{title: "Name", flex: true})
	}
	if showClubs {
		columns = append(columns, pdfColumn{title: "Club", flex: true})
	}
	if showCountries {
		columns = append(columns, pdfColumn{title: "Country"})
	}
	if showClassification {
		columns = append(columns, pdfColumn{title: "Classification"})
	}
	if showSegments {
		for i, n := range d.Segments {
			title := "S" + strconv.Itoa(n)
			if i < len(d.Headings) {
				title = d.Headings[i]
			}
			columns = append(columns, pdfColumn{title: title, right: true, equal: true})
		}
	}
	if showSums {
		for _, g := range d.SumGroups {
			columns = append(columns, pdfColumn{title: "Match Sum " + g.Heading, right: true, equal: true})
		}
	}
	if showX {
		columns = append(columns, pdfColumn{title: "X", right: true})
	}
	columns = append(columns, pdfColumn{title: "Total", right: true})
	if showRemarks {
		columns = append(columns, pdfColumn{title: "Remarks", flex: true})
	}
	return columns, func(r ResultsPDFRow) []string {
		cells := []string{strconv.Itoa(r.Rank)}
		if r.DNF {
			cells[0] = ""
		}
		if showNames {
			cells = append(cells, derefString(r.WAID), derefString(r.FirstName)+" "+derefString(r.LastName))
		}
		if showClubs {
			cells = append(cells, derefString(r.Club))
		}
		if showCountries {
			cells = append(cells, derefString(r.Country))
		}
		if showClassification {
			cells = append(cells, derefString(r.Classification))
		}
		if showSegments {
			for _, s := range r.Segments {
				cells = append(cells, derefInt(s.Score))
			}
		}
		if showSums {
			for _, g := range d.SumGroups {
				cells = append(cells, sumCell(r.Segments, g.Segments))
			}
		}
		if showX {
			cells = append(cells, derefInt(r.XCount))
		}
		if r.DNF {
			cells = append(cells, pdfDNF)
		} else {
			cells = append(cells, strconv.Itoa(r.Total))
		}
		if showRemarks {
			cells = append(cells, derefString(r.Remarks))
		}
		return cells
	}
}

func newShooterColumns(d ResultsPDFData) ([]pdfColumn, func(ResultsPDFNewShooter) []string) {
	showClubs := len(d.NewShooters) > 0 && d.NewShooters[0].Club != nil
	showCountries := len(d.NewShooters) > 0 && d.NewShooters[0].Country != nil
	showX := len(d.NewShooters) > 0 && d.NewShooters[0].XCount != nil
	columns := []pdfColumn{{title: "Shooter", flex: true}, {title: "Category"}}
	if showClubs {
		columns = append(columns, pdfColumn{title: "Club", flex: true})
	}
	if showCountries {
		columns = append(columns, pdfColumn{title: "Country"})
	}
	columns = append(columns, pdfColumn{title: "Total", right: true})
	if showX {
		columns = append(columns, pdfColumn{title: "X", right: true})
	}
	return columns, func(s ResultsPDFNewShooter) []string {
		cells := []string{s.FirstName + " " + s.LastName, s.Category}
		if showClubs {
			cells = append(cells, derefString(s.Club))
		}
		if showCountries {
			cells = append(cells, derefString(s.Country))
		}
		cells = append(cells, strconv.Itoa(s.Total))
		if showX {
			cells = append(cells, derefInt(s.XCount))
		}
		return cells
	}
}

func sumCell(segments []ResultsPDFSegment, group []int) string {
	sum, any := 0, false
	for _, s := range segments {
		if s.Score != nil && slices.Contains(group, s.Segment) {
			sum += *s.Score
			any = true
		}
	}
	if !any {
		return ""
	}
	return strconv.Itoa(sum)
}

func derefString(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func derefInt(n *int) string {
	if n == nil {
		return ""
	}
	return strconv.Itoa(*n)
}

type headerField struct {
	label string
	value string
}

func headerRows(ms *measurer, d ResultsPDFData, grid int) ([]core.Row, float64) {
	logoCols := max(grid/8, 1)
	logo, logoExt := matchMarkIcon, extension.Png
	if ext, ok := logoExtension(d.LogoType); ok && len(d.Logo) > 0 {
		logo, logoExt = d.Logo, ext
	}
	title := d.ClubName
	if title == "" {
		title = "MatchMark"
	}
	blocks := d.headerBlocks()
	textCols := grid - 2*logoCols
	first := max(textCols/2, 1)
	widths := []int{first, max(textCols-first, 1)}
	cols := []core.Col{image.NewFromBytesCol(logoCols, logo, logoExt, props.Rect{Center: true, Percent: 100})}
	bandHeight := pdfLogoHeight
	for i, block := range blocks {
		blockWidth := float64(widths[i]) * pdfUnit
		var texts []core.Component
		top := pdfHeaderPadTop
		if i == 0 {
			titleWidth := blockWidth - pdfHeaderPadLeft - pdfHeaderPadRight
			titleLines := ms.wrap(title, pdfHeaderTitleSize, true, titleWidth, 0)
			for n, line := range titleLines {
				texts = append(texts, text.New(line, props.Text{
					Size:  pdfHeaderTitleSize,
					Style: fontstyle.Bold,
					Top:   top + float64(n)*pdfHeaderTitleLineHeight,
					Left:  pdfHeaderPadLeft,
					Right: pdfHeaderPadRight,
				}))
			}
			top += float64(len(titleLines))*pdfHeaderTitleLineHeight + pdfHeaderTitleGap
		}
		valueWidth := blockWidth - pdfHeaderValueLeft - pdfHeaderPadRight
		for _, f := range block {
			texts = append(texts, text.New(f.label+":", props.Text{
				Size:  pdfFontSize,
				Top:   top,
				Left:  pdfHeaderPadLeft,
				Color: pdfMuted,
			}))
			lines := ms.wrap(f.value, pdfHeaderValueSize, false, valueWidth, 0)
			for n, line := range lines {
				texts = append(texts, text.New(line, props.Text{
					Size:  pdfHeaderValueSize,
					Top:   top + float64(n)*pdfHeaderLineHeight,
					Left:  pdfHeaderValueLeft,
					Right: pdfHeaderPadRight,
				}))
			}
			top += float64(len(lines))*pdfHeaderLineHeight + pdfHeaderFieldGap
		}
		bandHeight = max(bandHeight, top+pdfHeaderPadBottom)
		cols = append(cols, col.New(widths[i]).Add(texts...))
	}
	cols = append(cols, image.NewFromBytesCol(logoCols, wa1500Logo, extension.Png, props.Rect{Center: true, Percent: 100}))
	return []core.Row{
		row.New(bandHeight).WithStyle(&props.Cell{BackgroundColor: pdfHeaderFill}).Add(cols...),
		row.New(pdfHeadGap),
	}, bandHeight + pdfHeadGap
}

func officialsLabel(role string, n int) string {
	if n > 1 {
		return role + "s"
	}
	return role
}

func (d ResultsPDFData) officialsFields() []headerField {
	var fields []headerField
	if len(d.Referees) > 0 {
		fields = append(fields, headerField{officialsLabel("Referee", len(d.Referees)), strings.Join(d.Referees, ", ")})
	}
	if len(d.RangeOfficers) > 0 {
		fields = append(fields, headerField{officialsLabel("Range officer", len(d.RangeOfficers)), strings.Join(d.RangeOfficers, ", ")})
	}
	return fields
}

func officialsRow(ms *measurer, d ResultsPDFData, grid int) (core.Row, float64, bool) {
	fields := d.officialsFields()
	if len(fields) == 0 {
		return nil, 0, false
	}
	blockWidth := float64(grid) * pdfUnit
	valueWidth := blockWidth - pdfHeaderValueLeft - pdfHeaderPadRight
	var texts []core.Component
	top := pdfOfficialsPadY
	for i, f := range fields {
		if i > 0 {
			top += pdfHeaderFieldGap
		}
		texts = append(texts, text.New(f.label+":", props.Text{
			Size:  pdfFontSize,
			Top:   top,
			Left:  pdfHeaderPadLeft,
			Color: pdfMuted,
		}))
		lines := ms.wrap(f.value, pdfHeaderValueSize, false, valueWidth, 0)
		for n, line := range lines {
			texts = append(texts, text.New(line, props.Text{
				Size:  pdfHeaderValueSize,
				Top:   top + float64(n)*pdfHeaderLineHeight,
				Left:  pdfHeaderValueLeft,
				Right: pdfHeaderPadRight,
			}))
		}
		top += float64(len(lines)) * pdfHeaderLineHeight
	}
	height := top + pdfOfficialsPadY
	r := row.New(height).WithStyle(&props.Cell{BackgroundColor: pdfHeaderFill}).Add(col.New(grid).Add(texts...))
	return r, height, true
}

func (d ResultsPDFData) headerBlocks() [][]headerField {
	blocks := [][]headerField{{}, {}}
	if d.Competition != "" {
		blocks[0] = append(blocks[0], headerField{"Competition", d.Competition})
	}
	blocks[0] = append(blocks[0], headerField{"Match", d.Name}, headerField{"Course", d.CourseLabel})
	if d.Range != "" {
		blocks[1] = append(blocks[1], headerField{"Range", d.Range})
	}
	blocks[1] = append(blocks[1], headerField{"Match date", d.Date}, headerField{"Participants", strconv.Itoa(d.participants())})
	return blocks
}

func (d ResultsPDFData) allRows() []ResultsPDFRow {
	var rows []ResultsPDFRow
	for _, c := range d.Categories {
		rows = append(rows, c.rows()...)
	}
	return rows
}

func (c ResultsPDFCategory) rows() []ResultsPDFRow {
	var rows []ResultsPDFRow
	for _, g := range c.Groups {
		rows = append(rows, g.Rows...)
	}
	return rows
}

const RepoURL = "https://github.com/sollie/matchmark"

func footerRow(generated time.Time, grid int) core.Row {
	iconCols := max(grid/16, 1)
	textCols := max(grid/2, 1)
	rest := max(grid-iconCols-textCols, 1)
	muted := props.Text{Size: 8, Top: 3, Color: pdfMuted}
	link := muted
	repoURL := RepoURL
	link.Hyperlink = &repoURL
	right := muted
	right.Align = align.Right
	return row.New(8).Add(
		image.NewFromBytesCol(iconCols, matchMarkIcon, extension.Png, props.Rect{Center: true, Percent: 80}),
		col.New(textCols).Add(text.New("Scored with MatchMark · "+RepoURL, link)),
		col.New(rest).Add(text.New("Generated "+generated.UTC().Format("2006-01-02 15:04")+" UTC", right)),
	)
}

func logoExtension(contentType string) (extension.Type, bool) {
	switch contentType {
	case "image/png":
		return extension.Png, true
	case "image/jpeg":
		return extension.Jpeg, true
	}
	return "", false
}

func textRow(s string, grid int, p props.Text) core.Row {
	return row.New(pdfRowHeight).Add(col.New(grid).Add(text.New(s, p)))
}

func sectionRow(title string, grid int) core.Row {
	return row.New(pdfSectionHeight).WithStyle(&props.Cell{BackgroundColor: pdfSectionFill}).Add(col.New(grid).Add(text.New(title, props.Text{Size: 10, Style: fontstyle.Bold, Top: 2, Left: 2})))
}

func groupRow(title string, grid int) core.Row {
	return row.New(pdfGroupHeight).WithStyle(&props.Cell{BackgroundColor: pdfGroupFill, BorderType: border.Left, BorderColor: pdfGroupText, BorderThickness: 1.2}).Add(col.New(grid).Add(text.New(title, props.Text{Size: 9, Style: fontstyle.Bold, Top: 1.2, Left: 2, Color: pdfGroupText})))
}

func tableHeader(ms *measurer, columns []pdfColumn, grid int) (core.Row, float64) {
	titles := make([]string, len(columns))
	for i, c := range columns {
		titles[i] = c.title
	}
	return tableRow(ms, columns, titles, grid, true)
}

func tableRow(ms *measurer, columns []pdfColumn, cells []string, grid int, header bool) (core.Row, float64) {
	cols := make([]core.Col, 0, len(columns))
	lines := 1
	for i, c := range columns {
		width := float64(c.weight)*pdfUnit - 2*pdfCellPadX
		maxLines := pdfMaxLines
		if header {
			maxLines = pdfHeaderLines
		}
		size := c.fontSize()
		if header {
			size = pdfFontSize
		}
		wrapped := ms.wrap(cells[i], size, header, width, maxLines)
		lines = max(lines, len(wrapped))
		texts := make([]core.Component, len(wrapped))
		for n, line := range wrapped {
			p := props.Text{Top: pdfPadY + float64(n)*pdfLineHeight, Left: pdfCellPadX, Right: pdfCellPadX, Size: size}
			if header {
				p.Style = fontstyle.Bold
			}
			if c.right {
				p.Align = align.Right
			}
			if c.muted && !header {
				p.Color = pdfMuted
			}
			texts[n] = text.New(line, p)
		}
		cols = append(cols, col.New(c.weight).Add(texts...))
	}
	height := max(pdfRowHeight, 2*pdfPadY+float64(lines)*pdfLineHeight)
	r := row.New(height).Add(cols...)
	if header {
		r.WithStyle(&props.Cell{BackgroundColor: pdfHeaderFill})
	}
	return r, height
}

func (d ResultsPDFData) participants() int {
	return len(d.allRows())
}

func shooterCount(n int) string {
	if n == 1 {
		return "1 shooter"
	}
	return strconv.Itoa(n) + " shooters"
}

func categoryTitle(c ResultsPDFCategory) string {
	return c.Category + "  ·  " + shooterCount(len(c.rows()))
}

type pdfFlow struct {
	header       func() []core.Row
	headerHeight float64
	pages        []core.Page
	curr         core.Page
	used         float64
}

func (f *pdfFlow) headerCost() float64 {
	if f.headerHeight > 0 {
		return f.headerHeight
	}
	return pdfLogoHeight + pdfHeadGap
}

func (f *pdfFlow) newPage() {
	p := page.New()
	if f.header != nil {
		p.Add(f.header()...)
	}
	f.curr = p
	f.pages = append(f.pages, p)
	f.used = f.headerCost()
}

func (f *pdfFlow) push(height float64, r core.Row) {
	if f.curr == nil || f.used+height > pdfPageHeight-pdfFooterHeight {
		f.newPage()
	}
	f.curr.Add(r)
	f.used += height
}

func (f *pdfFlow) keep(height float64) {
	if f.curr == nil {
		f.newPage()
		return
	}
	if f.used > f.headerCost() && f.used+height > pdfPageHeight-pdfFooterHeight {
		f.newPage()
	}
}

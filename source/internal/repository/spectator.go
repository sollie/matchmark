package repository

import "context"

type Visibility struct {
	Names           bool
	Clubs           bool
	Countries       bool
	SegmentScores   bool
	RingCounts      bool
	GroupByCategory bool
}

func (r *Repository) GetVisibility(ctx context.Context, matchID int64) (Visibility, error) {
	var v Visibility
	err := r.db.QueryRowContext(ctx,
		`SELECT show_names, show_clubs, show_countries, show_segment_scores, show_ring_counts, group_by_category FROM matches WHERE id = ?`,
		matchID).Scan(&v.Names, &v.Clubs, &v.Countries, &v.SegmentScores, &v.RingCounts, &v.GroupByCategory)
	return v, mapErr(err)
}

func (r *Repository) SetVisibility(ctx context.Context, matchID int64, v Visibility) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE matches SET show_names = ?, show_clubs = ?, show_countries = ?, show_segment_scores = ?, show_ring_counts = ?, group_by_category = ? WHERE id = ?`,
		v.Names, v.Clubs, v.Countries, v.SegmentScores, v.RingCounts, v.GroupByCategory, matchID)
	return affected(res, mapErr(err))
}

func (r *Repository) ListPublicMatches(ctx context.Context) ([]Match, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, name, date, course, status FROM matches WHERE status != 'draft' ORDER BY date DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	comps := []Match{}
	for rows.Next() {
		var c Match
		if err := rows.Scan(&c.ID, &c.Name, &c.Date, &c.Course, &c.Status); err != nil {
			return nil, err
		}
		comps = append(comps, c)
	}
	return comps, rows.Err()
}

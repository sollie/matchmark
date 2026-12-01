package repository

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

type SegmentInfo struct {
	Number        int
	ExpectedShots int
	Status        SegmentStatus
	ScorerLane    *int
	ScorerName    *string
	Counts        RingCounts
	DisputedAt    string
	Started       bool
}

type EntryWithSegments struct {
	Entry
	Segments []SegmentInfo
}

var shooterColumns = `id, last_name, first_name, country, club, COALESCE(waid, ''), archived, ` + classColumns + `, wa1500_synced_at`

type rowScanner interface{ Scan(dest ...any) error }

func scanShooter(row rowScanner) (Shooter, error) {
	var s Shooter
	var classes classScan
	var synced sql.NullString
	err := row.Scan(append(append([]any{&s.ID, &s.LastName, &s.FirstName, &s.Country, &s.Club, &s.WAID, &s.Archived}, classes.dest()...), &synced)...)
	s.Classes, s.SyncedAt = classes.values(), synced.String
	return s, err
}

func (r *Repository) queryShooters(ctx context.Context, keep func(Shooter) bool, limit int, where, order string, args ...any) ([]Shooter, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT `+shooterColumns+` FROM shooters `+where+` ORDER BY `+order, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	shooters := []Shooter{}
	for rows.Next() {
		s, err := scanShooter(rows)
		if err != nil {
			return nil, err
		}
		if keep != nil && !keep(s) {
			continue
		}
		shooters = append(shooters, s)
		if limit > 0 && len(shooters) == limit {
			break
		}
	}
	return shooters, rows.Err()
}

func (r *Repository) ListShooters(ctx context.Context, query string, includeArchived bool, limit int) ([]Shooter, error) {
	needle := strings.ToLower(query)
	keep := func(s Shooter) bool {
		if s.Archived && !includeArchived {
			return false
		}
		if needle == "" {
			return true
		}
		return strings.Contains(strings.ToLower(s.WAID), needle) ||
			strings.Contains(strings.ToLower(s.FirstName+" "+s.LastName), needle) ||
			strings.Contains(strings.ToLower(s.LastName+" "+s.FirstName), needle)
	}
	return r.queryShooters(ctx, keep, limit, "", "last_name, first_name, id")
}

func (r *Repository) ShooterEntryCounts(ctx context.Context) (map[int64]int, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT shooter_id, COUNT(*) FROM entries GROUP BY shooter_id`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	counts := map[int64]int{}
	for rows.Next() {
		var id int64
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		counts[id] = n
	}
	return counts, rows.Err()
}

func (r *Repository) ShooterMatches(ctx context.Context, shooterID int64) ([]Match, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT m.id, m.competition_id, m.name, m.date, m.course, m.status, m.current_segment, COALESCE(m.activated_at, '')
		 FROM matches m JOIN entries e ON e.match_id = m.id
		 WHERE e.shooter_id = ? ORDER BY m.date DESC, m.id DESC`, shooterID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	matches := []Match{}
	for rows.Next() {
		var m Match
		if err := rows.Scan(&m.ID, &m.CompetitionID, &m.Name, &m.Date, &m.Course, &m.Status, &m.CurrentSegment, &m.ActivatedAt); err != nil {
			return nil, err
		}
		matches = append(matches, m)
	}
	return matches, rows.Err()
}

func (r *Repository) GetShooter(ctx context.Context, id int64) (Shooter, error) {
	s, err := scanShooter(r.db.QueryRowContext(ctx, `SELECT `+shooterColumns+` FROM shooters WHERE id = ?`, id))
	return s, mapErr(err)
}

func (r *Repository) UpdateShooter(ctx context.Context, s Shooter) error {
	var waid any
	if s.WAID != "" {
		waid = s.WAID
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE shooters SET last_name = ?, first_name = ?, country = ?, club = ?, waid = ? WHERE id = ?`,
		s.LastName, s.FirstName, s.Country, s.Club, waid, s.ID)
	return affected(res, err)
}

func (r *Repository) SetShooterArchived(ctx context.Context, id int64, archived bool) error {
	res, err := r.db.ExecContext(ctx, `UPDATE shooters SET archived = ? WHERE id = ?`, archived, id)
	return affected(res, err)
}

func (r *Repository) DeleteShooter(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM shooters WHERE id = ?`, id)
	if err != nil && strings.Contains(err.Error(), "FOREIGN KEY constraint failed") {
		return ErrConflict
	}
	return affected(res, err)
}

func (r *Repository) ListMatches(ctx context.Context) ([]Match, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+matchColumns+` FROM matches ORDER BY date DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	comps := []Match{}
	for rows.Next() {
		c, err := scanMatch(rows)
		if err != nil {
			return nil, err
		}
		comps = append(comps, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	_ = rows.Close()
	return comps, r.loadMatchOfficials(ctx, comps)
}

func (r *Repository) UpdateMatch(ctx context.Context, c Match) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx,
		`UPDATE matches SET name = ?, date = ?, course = ?, classified = ? WHERE id = ?`,
		c.Name, c.Date, c.Course, c.Classified, c.ID)
	if err := affected(res, err); err != nil {
		return err
	}
	if err := replaceOfficials(ctx, tx, matchOfficialsTable, c.ID, c.Referees, c.RangeOfficers); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE competitions SET start_date = ?, end_date = ?
		 WHERE id = (SELECT competition_id FROM matches WHERE id = ?)
		 AND start_date = end_date
		 AND (SELECT COUNT(*) FROM matches WHERE competition_id = competitions.id) = 1`, c.Date, c.Date, c.ID); err != nil {
		return mapErr(err)
	}
	return tx.Commit()
}

func (r *Repository) SetMatchStatus(ctx context.Context, id int64, from, to string, unclassifiedClass int) error {
	var activatedAt any
	if to == "active" {
		activatedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx,
		`UPDATE matches SET status = ?, activated_at = COALESCE(?, activated_at) WHERE id = ? AND status = ?`,
		to, activatedAt, id, from)
	if err := conflictIfNone(res, err); err != nil {
		return err
	}
	if to == "active" {
		if err := freezeEntries(ctx, tx, id, 0, unclassifiedClass); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *Repository) BackToDraft(ctx context.Context, id int64) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx,
		`UPDATE matches SET status = 'draft' WHERE id = ? AND status = 'active'
		 AND NOT EXISTS (
		   SELECT 1 FROM segments s JOIN entries e ON e.id = s.entry_id
		   WHERE e.match_id = matches.id
		   AND (s.x + s.ten + s.nine + s.eight + s.seven + s.zero + s.miss) > 0)`, id)
	if err := conflictIfNone(res, err); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE entries SET classification_at_match = NULL, class = NULL, club = NULL, country = NULL WHERE match_id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *Repository) AdvanceSegment(ctx context.Context, id int64, from int) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx,
		`UPDATE matches SET current_segment = current_segment + 1 WHERE id = ? AND status = 'active' AND current_segment = ?`, id, from)
	if err := conflictIfNone(res, err); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE segments SET started = 1 WHERE segment_number = ? AND status = 'open'
		 AND entry_id IN (SELECT id FROM entries WHERE match_id = ?)`, from+1, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *Repository) DeleteMatch(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM matches WHERE id = ?`, id)
	return affected(res, err)
}

func (r *Repository) CountEntries(ctx context.Context, matchID int64) (int, error) {
	var n int
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM entries WHERE match_id = ?`, matchID).Scan(&n)
	return n, err
}

func (r *Repository) GetEntry(ctx context.Context, matchID, entryID int64) (Entry, error) {
	var e Entry
	err := r.db.QueryRowContext(ctx,
		`SELECT id, match_id, shooter_id, category, lane, withdrawn, classification_at_match, class, club, country, remarks FROM entries WHERE id = ? AND match_id = ?`,
		entryID, matchID).Scan(&e.ID, &e.MatchID, &e.ShooterID, &e.Category, &e.Lane, &e.Withdrawn,
		&e.ClassificationAtMatch, &e.Class, &e.Club, &e.Country, &e.Remarks)
	return e, mapErr(err)
}

func (r *Repository) UpdateEntry(ctx context.Context, matchID, entryID int64, category string, lane int, remarks *string, unclassifiedClass int) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var previous string
	var frozen bool
	if err := tx.QueryRowContext(ctx,
		`SELECT category, club IS NOT NULL FROM entries WHERE id = ? AND match_id = ?`, entryID, matchID).Scan(&previous, &frozen); err != nil {
		return mapErr(err)
	}
	res, err := tx.ExecContext(ctx,
		`UPDATE entries SET category = ?, lane = ?, remarks = ? WHERE id = ? AND match_id = ?`,
		category, lane, remarks, entryID, matchID)
	if err := affected(res, err); err != nil {
		return err
	}
	if frozen && previous != category {
		if err := freezeEntries(ctx, tx, matchID, entryID, unclassifiedClass); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *Repository) DeleteEntry(ctx context.Context, matchID, entryID int64) error {
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM entries WHERE id = ? AND match_id = ?`, entryID, matchID)
	return affected(res, err)
}

func (r *Repository) ListEntries(ctx context.Context, matchID int64) ([]EntryWithSegments, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, match_id, shooter_id, category, lane, withdrawn, classification_at_match, class, club, country, remarks FROM entries WHERE match_id = ? ORDER BY lane, id`,
		matchID)
	if err != nil {
		return nil, err
	}
	entries := []EntryWithSegments{}
	index := map[int64]int{}
	for rows.Next() {
		var e EntryWithSegments
		if err := rows.Scan(&e.ID, &e.MatchID, &e.ShooterID, &e.Category, &e.Lane, &e.Withdrawn,
			&e.ClassificationAtMatch, &e.Class, &e.Club, &e.Country, &e.Remarks); err != nil {
			_ = rows.Close()
			return nil, err
		}
		e.Segments = []SegmentInfo{}
		index[e.ID] = len(entries)
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, err
	}
	_ = rows.Close()

	srows, err := r.db.QueryContext(ctx,
		`SELECT s.entry_id, s.segment_number, s.expected_shots, s.status, s.scorer_lane, s.scorer_name,
		        s.x, s.ten, s.nine, s.eight, s.seven, s.zero, s.miss, COALESCE(s.disputed_at, ''), s.started FROM segments s
		 JOIN entries e ON e.id = s.entry_id WHERE e.match_id = ? ORDER BY s.entry_id, s.segment_number`,
		matchID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = srows.Close() }()
	for srows.Next() {
		var entryID int64
		var si SegmentInfo
		if err := srows.Scan(&entryID, &si.Number, &si.ExpectedShots, &si.Status, &si.ScorerLane, &si.ScorerName,
			&si.Counts.X, &si.Counts.Ten, &si.Counts.Nine, &si.Counts.Eight, &si.Counts.Seven, &si.Counts.Zero, &si.Counts.Miss, &si.DisputedAt, &si.Started); err != nil {
			return nil, err
		}
		i := index[entryID]
		entries[i].Segments = append(entries[i].Segments, si)
	}
	return entries, srows.Err()
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return mapErr(err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) FindShooterByWAID(ctx context.Context, waid string) (Shooter, error) {
	s, err := scanShooter(r.db.QueryRowContext(ctx, `SELECT `+shooterColumns+` FROM shooters WHERE waid = ?`, waid))
	return s, mapErr(err)
}

func (r *Repository) ExistingWAIDs(ctx context.Context, waids []string) (map[string]bool, error) {
	out := make(map[string]bool, len(waids))
	if len(waids) == 0 {
		return out, nil
	}
	placeholders := make([]string, len(waids))
	args := make([]any, len(waids))
	for i, w := range waids {
		placeholders[i] = "?"
		args[i] = w
	}
	rows, err := r.db.QueryContext(ctx, `SELECT waid FROM shooters WHERE waid IN (`+strings.Join(placeholders, ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var w string
		if err := rows.Scan(&w); err != nil {
			return nil, err
		}
		out[w] = true
	}
	return out, rows.Err()
}

func (r *Repository) FindShootersByName(ctx context.Context, firstName, lastName string) ([]Shooter, error) {
	return r.queryShooters(ctx, func(s Shooter) bool {
		return strings.EqualFold(s.FirstName, firstName) && strings.EqualFold(s.LastName, lastName)
	}, 0, "", "id")
}

type ShooterEntryRef struct {
	EntryID     int64
	MatchID     int64
	MatchName   string
	MatchDate   string
	MatchStatus string
}

func (r *Repository) ShooterEntries(ctx context.Context, shooterID int64) ([]ShooterEntryRef, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT e.id, m.id, m.name, m.date, m.status
		 FROM entries e JOIN matches m ON m.id = e.match_id
		 WHERE e.shooter_id = ? ORDER BY m.date, m.id`, shooterID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	refs := []ShooterEntryRef{}
	for rows.Next() {
		var ref ShooterEntryRef
		if err := rows.Scan(&ref.EntryID, &ref.MatchID, &ref.MatchName, &ref.MatchDate, &ref.MatchStatus); err != nil {
			return nil, err
		}
		refs = append(refs, ref)
	}
	return refs, rows.Err()
}

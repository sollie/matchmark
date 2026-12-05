package handler

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

func (h *Handler) adminRoutes(r chi.Router) {
	r.Post("/shooters", serve(h.createShooter))
	r.Post("/shooters/import", h.importShooter)
	r.Get("/shooters", serve(h.listShooters))
	r.Get("/shooters/{shooterID}", serve(h.getShooter))
	r.Put("/shooters/{shooterID}", serve(h.updateShooter))
	r.Delete("/shooters/{shooterID}", serve(h.deleteShooter))
	r.Post("/shooters/{shooterID}/archive", serve(h.archiveShooter))
	r.Post("/shooters/{shooterID}/unarchive", serve(h.unarchiveShooter))
	r.Get("/shooters/{shooterID}/merge-preview", serve(h.previewShooterMerge))
	r.Post("/shooters/{shooterID}/merge", serve(h.mergeShooter))
	r.Get("/ranges", serve(h.listRanges))
	r.Get("/competitions", serve(h.listCompetitions))
	r.Post("/competitions", serve(h.createCompetition))
	r.Get("/competitions/{competitionID}", serve(h.getCompetition))
	r.Put("/competitions/{competitionID}", serve(h.updateCompetition))
	r.Delete("/competitions/{competitionID}", serve(h.deleteCompetition))
	r.With(h.render.MiddlewareUncoalesced(ResourceByPath)).Get("/competitions/{competitionID}/results.zip", h.competitionDownload)
	r.With(h.render.MiddlewareUncoalesced(ResourceByPath)).Get("/competitions/{competitionID}/results.xlsx", h.competitionWorkbook1500)
	r.With(h.render.MiddlewareUncoalesced(ResourceByPath)).Get("/competitions/{competitionID}/results.pdf", h.competitionResultsPDF)
	r.Post("/matches", serve(h.createMatch))
	r.Get("/matches", serve(h.listMatches))
	r.Get("/matches/{matchID}", serve(h.getMatch))
	r.Put("/matches/{matchID}", serve(h.updateMatch))
	r.Delete("/matches/{matchID}", serve(h.deleteMatch))
	r.Post("/matches/{matchID}/status", serve(h.setMatchStatus))
	r.Post("/matches/{matchID}/back-to-draft", serve(h.backToDraft))
	r.Post("/matches/{matchID}/next-segment", serve(h.startNextSegment))
	r.Get("/matches/{matchID}/control-room", serve(h.controlRoom))
	r.Post("/matches/{matchID}/accept-all", serve(h.acceptAll))
	r.Get("/matches/{matchID}/segment-events", serve(h.segmentEvents))
	r.Get("/matches/{matchID}/entries", serve(h.listEntries))
	r.Post("/matches/{matchID}/entries", serve(h.addEntry))
	r.Put("/matches/{matchID}/entries/{entryID}", serve(h.updateEntry))
	r.Put("/matches/{matchID}/entries/{entryID}/classification", serve(h.setEntryClassification))
	r.Delete("/matches/{matchID}/entries/{entryID}", serve(h.deleteEntry))
	r.Post("/matches/{matchID}/entries/{entryID}/withdraw", serve(h.withdrawEntry))
	r.Get("/matches/{matchID}/lanes/{lane}/score-lane", serve(h.scoreLane))
	r.Put("/matches/{matchID}/entries/{entryID}/segments/{segment}", serve(h.setRingCounts))
	r.Get("/matches/{matchID}/results.xlsx", h.resultsWorkbook)
	r.Get("/matches/{matchID}/results.csv", h.resultsCSV)
	r.With(h.render.MiddlewareUncoalesced(ResourceByPath)).Get("/admin/matches/{matchID}/results", h.adminResultsPDF)
	r.Post("/matches/{matchID}/entries/{entryID}/segments/{segment}/lock", serve(h.lockSegment))
	r.Post("/matches/{matchID}/entries/{entryID}/segments/{segment}/accept", serve(h.acceptSegment))
	r.Post("/matches/{matchID}/entries/{entryID}/segments/{segment}/unlock", serve(h.unlockSegment))
	r.Post("/matches/{matchID}/pairings", serve(h.createPairing))
	r.Get("/matches/{matchID}/pairings", serve(h.listPairings))
	r.Delete("/matches/{matchID}/pairings/{pairingID}", serve(h.revokePairing))
	r.Get("/matches/{matchID}/stream", h.adminStream)
}

type matchBody struct {
	Name          string           `json:"name"`
	Date          string           `json:"date"`
	Course        string           `json:"course"`
	CompetitionID int64            `json:"competition_id"`
	Competition   *competitionBody `json:"competition"`
	Classified    *bool            `json:"classified"`

	RefereeWAIDs      *[]string `json:"referee_waids"`
	RangeOfficerWAIDs *[]string `json:"range_officer_waids"`
}

func matchesJSON(comps []repository.Match) []map[string]any {
	out := make([]map[string]any, 0, len(comps))
	for _, c := range comps {
		out = append(out, matchJSON(c))
	}
	return out
}

type shooterBody struct {
	LastName  string `json:"last_name"`
	FirstName string `json:"first_name"`
	Country   string `json:"country"`
	Club      string `json:"club"`
	WAID      string `json:"waid"`
}

func (b shooterBody) shooter(id int64) repository.Shooter {
	return repository.Shooter{ID: id, LastName: b.LastName, FirstName: b.FirstName, Country: b.Country, Club: b.Club, WAID: b.WAID}
}

func shooterJSON(s repository.Shooter) map[string]any {
	classes := make(map[string]wa1500.Classification, len(s.Classes))
	for category, v := range s.Classes {
		classes[category] = wa1500.Classification(v)
	}
	return map[string]any{
		"id": s.ID, "last_name": s.LastName, "first_name": s.FirstName,
		"country": s.Country, "club": s.Club, "waid": s.WAID, "archived": s.Archived,
		"classifications": classes, "wa1500_synced_at": nullable(s.SyncedAt),
	}
}

func matchJSON(c repository.Match) map[string]any {
	return map[string]any{"id": c.ID, "competition_id": c.CompetitionID, "name": c.Name, "date": c.Date, "course": c.Course, "status": c.Status, "current_segment": c.CurrentSegment, "activated_at": nullable(c.ActivatedAt), "classified": c.Classified,
		"referees": officialsJSON(c.Referees), "range_officers": officialsJSON(c.RangeOfficers),
		"effective_referees": officialsJSON(c.EffectiveReferees), "effective_range_officers": officialsJSON(c.EffectiveRangeOfficers)}
}

func officialsJSON(list []repository.Official) []map[string]string {
	out := make([]map[string]string, 0, len(list))
	for _, o := range list {
		out = append(out, map[string]string{"waid": o.WAID, "name": o.Name})
	}
	return out
}

func officialsFromWAIDs(waids []string) []repository.Official {
	out := make([]repository.Official, 0, len(waids))
	for _, w := range waids {
		out = append(out, repository.Official{WAID: w})
	}
	return out
}

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func entryJSON(e repository.Entry) map[string]any {
	return map[string]any{
		"id": e.ID, "match_id": e.MatchID, "shooter_id": e.ShooterID,
		"category": e.Category, "lane": e.Lane, "withdrawn": e.Withdrawn,
		"classification_at_match": classificationJSON(e.ClassificationAtMatch), "class": classificationJSON(e.Class),
		"club": e.Club, "country": e.Country, "remarks": e.Remarks,
	}
}

func classificationJSON(v *int) any {
	if v == nil {
		return nil
	}
	return wa1500.Classification(*v)
}

func (h *Handler) listShooters(r *http.Request) (int, any, error) {
	limit, err := queryInt(r, "limit", 0)
	if err != nil {
		return fail(err)
	}
	shooters, err := h.svc.ListShooters(r.Context(), r.URL.Query().Get("q"), r.URL.Query().Get("include_archived") == "true", limit)
	if err != nil {
		return fail(err)
	}
	counts, err := h.svc.ShooterEntryCounts(r.Context())
	if err != nil {
		return fail(err)
	}
	out := make([]map[string]any, 0, len(shooters))
	for _, s := range shooters {
		j := shooterJSON(s)
		j["entry_count"] = counts[s.ID]
		out = append(out, j)
	}
	return okJSON(map[string]any{"shooters": out})
}

func (h *Handler) getShooter(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("shooterID")
	if req.err != nil {
		return fail(req.err)
	}
	s, usage, err := h.svc.ShooterUsage(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	matches := make([]map[string]any, 0, len(usage.Matches))
	for _, m := range usage.Matches {
		matches = append(matches, map[string]any{"id": m.ID, "name": m.Name, "date": m.Date, "status": m.Status})
	}
	j := shooterJSON(s)
	j["entry_count"] = usage.EntryCount
	j["matches"] = matches
	return okJSON(j)
}

func (h *Handler) updateShooter(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("shooterID")
	var body shooterBody
	req.body(&body)
	if req.err != nil {
		return fail(req.err)
	}
	s := body.shooter(id)
	if err := h.svc.UpdateShooter(r.Context(), s); err != nil {
		return fail(err)
	}
	stored, _, err := h.svc.ShooterUsage(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(shooterJSON(stored))
}

func (h *Handler) archiveShooter(r *http.Request) (int, any, error) {
	return h.setShooterArchived(r, h.svc.ArchiveShooter)
}

func (h *Handler) unarchiveShooter(r *http.Request) (int, any, error) {
	return h.setShooterArchived(r, h.svc.UnarchiveShooter)
}

func (h *Handler) setShooterArchived(r *http.Request, set func(context.Context, int64) (repository.Shooter, error)) (int, any, error) {
	req := in(r)
	id := req.path("shooterID")
	if req.err != nil {
		return fail(req.err)
	}
	s, err := set(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(shooterJSON(s))
}

func (h *Handler) deleteShooter(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("shooterID")
	if req.err != nil {
		return fail(req.err)
	}
	if err := h.svc.DeleteShooter(r.Context(), id); err != nil {
		return fail(err)
	}
	return okJSON(map[string]bool{"deleted": true})
}

func (h *Handler) listMatches(r *http.Request) (int, any, error) {
	comps, err := h.repo.ListMatches(r.Context())
	if err != nil {
		return fail(err)
	}
	return okJSON(map[string]any{"matches": matchesJSON(comps)})
}

func (h *Handler) getMatch(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	c, err := h.repo.GetMatch(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(matchJSON(c))
}

func (h *Handler) updateMatch(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	var body matchBody
	req.body(&body)
	if req.err != nil {
		return fail(req.err)
	}
	current, err := h.repo.GetMatch(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	m := repository.Match{ID: id, Name: body.Name, Date: body.Date, Course: body.Course, Classified: current.Classified,
		Referees: current.Referees, RangeOfficers: current.RangeOfficers}
	if body.Classified != nil {
		m.Classified = *body.Classified
	}
	if body.RefereeWAIDs != nil {
		m.Referees = officialsFromWAIDs(*body.RefereeWAIDs)
	}
	if body.RangeOfficerWAIDs != nil {
		m.RangeOfficers = officialsFromWAIDs(*body.RangeOfficerWAIDs)
	}
	if err := h.svc.UpdateMatch(r.Context(), m); err != nil {
		return fail(err)
	}
	c, err := h.repo.GetMatch(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(matchJSON(c))
}

func (h *Handler) deleteMatch(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	if err := h.svc.DeleteMatch(r.Context(), id); err != nil {
		return fail(err)
	}
	return okJSON(map[string]bool{"deleted": true})
}

func (h *Handler) setMatchStatus(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	var body struct {
		Status string `json:"status"`
	}
	req.body(&body)
	if req.err != nil {
		return fail(req.err)
	}
	if err := h.svc.SetMatchStatus(r.Context(), id, service.MatchStatus(body.Status)); err != nil {
		return fail(err)
	}
	return okJSON(map[string]string{"status": body.Status})
}

func (h *Handler) backToDraft(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	if err := h.svc.BackToDraft(r.Context(), id); err != nil {
		return fail(err)
	}
	return okJSON(map[string]string{"status": string(service.StatusDraft)})
}

func (h *Handler) startNextSegment(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	segment, err := h.svc.StartNextSegment(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(map[string]int{"current_segment": segment})
}

func (h *Handler) listEntries(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	entries, err := h.svc.ListEntries(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	out := make([]map[string]any, 0, len(entries))
	for _, e := range entries {
		m := entryJSON(e.Entry)
		segments := make([]map[string]any, 0, len(e.Segments))
		for _, s := range e.Segments {
			c := s.Counts
			segments = append(segments, map[string]any{"segment_number": s.Number, "expected_shots": s.ExpectedShots, "status": s.Status, "scorer_lane": s.ScorerLane, "scorer_name": s.ScorerName, "score": s.Score, "shots_entered": s.ShotsEntered, "x": c.X, "10": c.Ten, "9": c.Nine, "8": c.Eight, "7": c.Seven, "0": c.Zero, "miss": c.Miss})
		}
		m["segments"] = segments
		out = append(out, m)
	}
	return okJSON(map[string]any{"entries": out})
}

func (h *Handler) updateEntry(r *http.Request) (int, any, error) {
	req := in(r)
	compID, entryID := req.path("matchID"), req.path("entryID")
	var body struct {
		Category string  `json:"category"`
		Lane     int     `json:"lane"`
		Remarks  *string `json:"remarks"`
	}
	req.body(&body)
	if req.err != nil {
		return fail(req.err)
	}
	e, err := h.svc.UpdateEntry(r.Context(), compID, entryID, body.Category, body.Lane, body.Remarks)
	if err != nil {
		return fail(err)
	}
	return okJSON(entryJSON(e))
}

func (h *Handler) setEntryClassification(r *http.Request) (int, any, error) {
	req := in(r)
	compID, entryID := req.path("matchID"), req.path("entryID")
	var body struct {
		ClassificationAtMatch *int `json:"classification_at_match"`
		Class                 *int `json:"class"`
	}
	req.body(&body)
	if req.err != nil {
		return fail(req.err)
	}
	if body.ClassificationAtMatch == nil || body.Class == nil {
		return fail(service.ErrInvalid)
	}
	e, err := h.svc.SetEntryClassification(r.Context(), compID, entryID,
		wa1500.Classification(*body.ClassificationAtMatch), wa1500.Classification(*body.Class))
	if err != nil {
		return fail(err)
	}
	return okJSON(entryJSON(e))
}

func (h *Handler) deleteEntry(r *http.Request) (int, any, error) {
	req := in(r)
	compID, entryID := req.path("matchID"), req.path("entryID")
	if req.err != nil {
		return fail(req.err)
	}
	if err := h.svc.DeleteEntry(r.Context(), compID, entryID); err != nil {
		return fail(err)
	}
	return okJSON(map[string]bool{"deleted": true})
}

func (h *Handler) adminStream(w http.ResponseWriter, r *http.Request) {
	id, err := pathInt(r, "matchID")
	if err != nil {
		writeError(w, err)
		return
	}
	h.serveStream(w, r, roleAdmin, func(ctx context.Context) error { return h.svc.CheckAdminStream(ctx, id) }, func() *service.Subscription { return h.svc.Subscribe(id) }, func(ctx context.Context) (streamEvent, error) {
		if err := h.svc.CheckAdminStream(ctx, id); err != nil {
			return streamEvent{}, err
		}
		return streamEvent{Name: "changed", Data: struct{}{}}, nil
	})
}

func controlRoomJSON(room service.ControlRoom) map[string]any {
	lanes := make([]map[string]any, 0, len(room.Lanes))
	for _, l := range room.Lanes {
		lanes = append(lanes, map[string]any{
			"lane": l.Lane, "entry_id": l.EntryID, "shooter_name": l.ShooterName, "scorer_name": l.ScorerName,
			"status": l.Status, "disputed": l.Disputed, "disputes": l.Disputes,
			"paired": l.Paired, "connected": l.Connected,
		})
	}
	return map[string]any{
		"current_segment": room.CurrentSegment, "can_start_next": room.CanStartNext,
		"can_accept_all": room.CanAcceptAll, "lanes": lanes,
	}
}

func (h *Handler) controlRoom(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	room, err := h.svc.ControlRoom(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(controlRoomJSON(room))
}

func (h *Handler) acceptAll(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	n, err := h.svc.AcceptAll(r.Context(), id)
	if err != nil {
		return fail(err)
	}
	return okJSON(map[string]int{"accepted": n})
}

func (h *Handler) segmentEvents(r *http.Request) (int, any, error) {
	req := in(r)
	id := req.path("matchID")
	if req.err != nil {
		return fail(req.err)
	}
	segment, err := queryInt(r, "segment", 0)
	if err != nil || segment < 0 {
		return fail(service.ErrInvalid)
	}
	q := r.URL.Query()
	history, err := h.svc.SegmentHistory(r.Context(), id, service.SegmentHistoryFilter{
		Scorer: q.Get("scorer"), Shooter: q.Get("shooter"), Segment: segment,
	})
	if err != nil {
		return fail(err)
	}
	events := make([]map[string]any, 0, len(history.Events))
	for _, e := range history.Events {
		events = append(events, map[string]any{
			"id": e.ID, "time": e.CreatedAt, "segment": e.SegmentNumber, "entry_id": e.EntryID, "event": e.Event,
			"actor_type": e.ActorType, "actor_name": e.ActorName,
			"shooter_name": e.ShooterName, "scorer_name": e.ScorerName,
		})
	}
	scorers := make([]map[string]any, 0, len(history.Scorers))
	for _, c := range history.Scorers {
		scorers = append(scorers, map[string]any{"scorer_name": c.ScorerName, "locks": c.Locks, "disputes": c.Disputes})
	}
	return okJSON(map[string]any{"events": events, "scorers": scorers})
}

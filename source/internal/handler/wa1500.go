package handler

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
)

type wa1500SearchHit struct {
	wa1500.Shooter
	Exists bool `json:"exists"`
}

func WithWA1500(lookup *service.WA1500Lookup) Option {
	return func(h *Handler) { h.wa1500 = lookup }
}

func (h *Handler) wa1500Routes(r chi.Router) {
	r.Get("/wa1500/search", h.searchWA1500)
}

func (h *Handler) searchWA1500(w http.ResponseWriter, r *http.Request) {
	results, err := h.wa1500.Search(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeError(w, err)
		return
	}
	waids := make([]string, 0, len(results))
	for _, s := range results {
		if s.WAID != "" {
			waids = append(waids, s.WAID)
		}
	}
	var existing map[string]bool
	if h.repo != nil && len(waids) > 0 {
		existing, err = h.repo.ExistingWAIDs(r.Context(), waids)
		if err != nil {
			writeError(w, err)
			return
		}
	}
	hits := make([]wa1500SearchHit, len(results))
	for i, s := range results {
		hits[i] = wa1500SearchHit{Shooter: s, Exists: existing[s.WAID]}
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": hits})
}

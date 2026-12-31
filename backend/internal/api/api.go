// Package api exposes the REST handlers over a Store. Handlers depend only on
// the store.Store interface, so they are tested against the in-memory store.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gmestre98/workout-log/backend/internal/domain"
	"github.com/gmestre98/workout-log/backend/internal/export"
	"github.com/gmestre98/workout-log/backend/internal/stats"
	"github.com/gmestre98/workout-log/backend/internal/store"

	gsheets "google.golang.org/api/sheets/v4"
	"google.golang.org/api/option"
)

// SheetsExporter supplies an HTTP client authorized for the Google Sheets API.
// It is satisfied by *auth.Service; the API package stays decoupled from auth.
type SheetsExporter interface {
	SheetsClient(ctx context.Context) (*http.Client, error)
}

// Handler serves the JSON API.
type Handler struct {
	store  store.Store
	sheets SheetsExporter // nil until UseSheetsExporter is called
}

// New returns a Handler backed by s.
func New(s store.Store) *Handler { return &Handler{store: s} }

// UseSheetsExporter enables the POST /api/export/sheets endpoint.
func (h *Handler) UseSheetsExporter(e SheetsExporter) { h.sheets = e }

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Routes returns the API mux. All routes are relative to /api and expect the
// caller to have already applied auth middleware.
func (h *Handler) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/exercises", h.listExercises)
	mux.HandleFunc("POST /api/exercises", h.createExercise)
	mux.HandleFunc("GET /api/exercises/{id}", h.getExercise)
	mux.HandleFunc("PUT /api/exercises/{id}", h.updateExercise)
	mux.HandleFunc("DELETE /api/exercises/{id}", h.deleteExercise)
	mux.HandleFunc("GET /api/days", h.listDays)
	mux.HandleFunc("GET /api/days/{date}", h.getDay)
	mux.HandleFunc("PUT /api/days/{date}", h.saveDay)
	mux.HandleFunc("GET /api/summary", h.summary)
	mux.HandleFunc("GET /api/routine/versions", h.listVersions)
	mux.HandleFunc("POST /api/routine/versions", h.createVersion)
	mux.HandleFunc("GET /api/routine/versions/{id}", h.getVersion)
	mux.HandleFunc("DELETE /api/routine/versions/{id}", h.deleteVersion)
	mux.HandleFunc("PUT /api/routine/versions/{id}/note", h.renameVersion)
	mux.HandleFunc("PUT /api/routine/versions/{id}/status", h.setVersionStatus)
	mux.HandleFunc("POST /api/routine/versions/{id}/activate", h.activateVersion)
	mux.HandleFunc("POST /api/routine/versions/{id}/load", h.loadVersion)
	mux.HandleFunc("GET /api/routine/schedule", h.listSchedule)
	mux.HandleFunc("PUT /api/routine/schedule/{date}", h.setAssignment)
	mux.HandleFunc("DELETE /api/routine/schedule/{date}", h.deleteAssignment)
	mux.HandleFunc("POST /api/export/sheets", h.exportSheets)
	mux.HandleFunc("GET /api/travel", h.getTravel)
	mux.HandleFunc("PUT /api/travel", h.setTravel)
	mux.HandleFunc("GET /api/day-colors", h.getDayColors)
	mux.HandleFunc("PUT /api/day-colors", h.setDayColors)
	mux.HandleFunc("GET /api/sports", h.getSports)
	mux.HandleFunc("PUT /api/sports", h.setSports)
	return mux
}

// travelSettingKey is the Store key holding the shared travel-mode setting.
const travelSettingKey = "travel_mode"

// TravelState is the shared travel-mode setting: the global on/off switch for a
// trip and the ids of exercises kept on their normal version while it is on.
// Unlike the theme it is stored server-side, so every device — the phone app and
// the watch — reads and writes the same trip state instead of each keeping its
// own device-local flag.
type TravelState struct {
	On  bool     `json:"on"`
	Off []string `json:"off"`
}

// loadTravel reads the stored travel setting, returning the zero state (off, no
// opt-outs) when it was never set or cannot be parsed.
func (h *Handler) loadTravel(ctx context.Context) TravelState {
	st := TravelState{Off: []string{}}
	raw, err := h.store.GetSetting(ctx, travelSettingKey)
	if err != nil || raw == "" {
		return st
	}
	var parsed TravelState
	if json.Unmarshal([]byte(raw), &parsed) != nil {
		return st
	}
	st.On = parsed.On
	if parsed.Off != nil {
		st.Off = parsed.Off
	}
	return st
}

func (h *Handler) getTravel(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.loadTravel(r.Context()))
}

func (h *Handler) setTravel(w http.ResponseWriter, r *http.Request) {
	var st TravelState
	if err := json.NewDecoder(r.Body).Decode(&st); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if st.Off == nil {
		st.Off = []string{}
	}
	buf, err := json.Marshal(st)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.SetSetting(r.Context(), travelSettingKey, string(buf)); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

// dayColorsSettingKey stores which palette colour each workout day uses.
const dayColorsSettingKey = "day_colors"

// getDayColors returns the workout-day colour map (day label to palette index).
// It is shared server-side so every device shows a day in the same colour.
func (h *Handler) getDayColors(w http.ResponseWriter, r *http.Request) {
	colors := map[string]int{}
	raw, err := h.store.GetSetting(r.Context(), dayColorsSettingKey)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		// Report it rather than answering "no colours yet": the client would
		// otherwise reassign them and overwrite the stored map.
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &colors); err != nil || colors == nil {
			colors = map[string]int{}
		}
	}
	writeJSON(w, http.StatusOK, colors)
}

func (h *Handler) setDayColors(w http.ResponseWriter, r *http.Request) {
	var colors map[string]int
	if err := json.NewDecoder(r.Body).Decode(&colors); err != nil || colors == nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	for _, i := range colors {
		if i < 0 {
			writeErr(w, http.StatusBadRequest, "colour index must not be negative")
			return
		}
	}
	buf, err := json.Marshal(colors)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.SetSetting(r.Context(), dayColorsSettingKey, string(buf)); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, colors)
}

// sportsSettingKey stores the list of other sports.
const sportsSettingKey = "sports"

// Sport is one entry of the user's list of other sports. Day logs keep the name
// they were saved with; Was holds a sport's earlier names, so a rename reaches
// past days without rewriting them. A removed sport stays in the list as
// inactive, which keeps its name and colour on the days it was done.
type Sport struct {
	Name   string   `json:"name"`
	Color  string   `json:"color"`
	Active bool     `json:"active"`
	Was    []string `json:"was,omitempty"`
}

// sportsList wraps the list so that null means "never set up": the client then
// builds the first list from the logged days.
type sportsList struct {
	Sports []Sport `json:"sports"`
}

func (h *Handler) getSports(w http.ResponseWriter, r *http.Request) {
	var list sportsList
	raw, err := h.store.GetSetting(r.Context(), sportsSettingKey)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if raw != "" {
		// Report a broken value rather than answering "never set up", which would
		// make the client replace it.
		if err := json.Unmarshal([]byte(raw), &list); err != nil {
			writeErr(w, http.StatusInternalServerError, "stored sports are unreadable")
			return
		}
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *Handler) setSports(w http.ResponseWriter, r *http.Request) {
	var list sportsList
	if err := json.NewDecoder(r.Body).Decode(&list); err != nil || list.Sports == nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	// A name, current or earlier, must lead to exactly one sport: past days are
	// looked up by it.
	seen := map[string]bool{}
	for _, s := range list.Sports {
		for _, n := range append([]string{s.Name}, s.Was...) {
			key := strings.ToLower(strings.TrimSpace(n))
			if key == "" || seen[key] {
				writeErr(w, http.StatusBadRequest, "sport names must be unique and not empty")
				return
			}
			seen[key] = true
		}
	}
	buf, err := json.Marshal(list)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.SetSetting(r.Context(), sportsSettingKey, string(buf)); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// exportSheets gathers all data and writes it into a new formatted Google Sheet
// in the user's connected Drive, returning the spreadsheet URL.
func (h *Handler) exportSheets(w http.ResponseWriter, r *http.Request) {
	if h.sheets == nil {
		writeErr(w, http.StatusServiceUnavailable, "sheets export not configured")
		return
	}
	client, err := h.sheets.SheetsClient(r.Context())
	if err != nil {
		// Not connected (or token unusable): a 400 the UI turns into a prompt to
		// connect Google Sheets.
		writeErr(w, http.StatusBadRequest, "connect Google Sheets first")
		return
	}
	svc, err := gsheets.NewService(r.Context(), option.WithHTTPClient(client))
	if err != nil {
		writeErr(w, http.StatusBadGateway, "google sheets unavailable")
		return
	}

	exercises, err := h.store.ListExercises(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Whole history: YYYY-MM-DD sorts lexicographically, so these bounds are open.
	days, err := h.store.ListDays(r.Context(), "0000-01-01", "9999-12-31")
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	versions, err := h.store.ListRoutineVersions(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	assignments, err := h.store.ListVersionAssignments(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	url, title, err := export.Run(r.Context(), svc, export.Data{
		Exercises:   exercises,
		Days:        days,
		Versions:    versions,
		Assignments: assignments,
		Generated:   time.Now().UTC(),
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "export failed: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": url, "title": title})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// validateExercise returns a human-readable reason if e is invalid.
func validateExercise(e domain.Exercise) string {
	if e.Name == "" {
		return "name is required"
	}
	if e.TimeSlot == "" {
		return "timeSlot is required"
	}
	if !e.Unit.Valid() {
		return "unit must be reps, seconds or minutes"
	}
	if e.PlannedSets <= 0 {
		return "plannedSets must be > 0"
	}
	if e.PlannedAmount <= 0 {
		return "plannedAmount must be > 0"
	}
	if t := e.Travel; t != nil {
		if t.Name == "" {
			return "travel replacement name is required"
		}
		if !t.Unit.Valid() {
			return "travel unit must be reps, seconds or minutes"
		}
		if t.PlannedSets <= 0 {
			return "travel plannedSets must be > 0"
		}
		if t.PlannedAmount <= 0 {
			return "travel plannedAmount must be > 0"
		}
	}
	return ""
}

func (h *Handler) listExercises(w http.ResponseWriter, r *http.Request) {
	list, err := h.store.ListExercises(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []domain.Exercise{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *Handler) createExercise(w http.ResponseWriter, r *http.Request) {
	var e domain.Exercise
	if err := json.NewDecoder(r.Body).Decode(&e); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	e.ID = "" // server assigns
	if msg := validateExercise(e); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	created, err := h.store.CreateExercise(r.Context(), e)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (h *Handler) getExercise(w http.ResponseWriter, r *http.Request) {
	e, err := h.store.GetExercise(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "exercise not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (h *Handler) updateExercise(w http.ResponseWriter, r *http.Request) {
	var e domain.Exercise
	if err := json.NewDecoder(r.Body).Decode(&e); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	e.ID = r.PathValue("id")
	if msg := validateExercise(e); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	err := h.store.UpdateExercise(r.Context(), e)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "exercise not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (h *Handler) deleteExercise(w http.ResponseWriter, r *http.Request) {
	err := h.store.DeleteExercise(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "exercise not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) getDay(w http.ResponseWriter, r *http.Request) {
	date := r.PathValue("date")
	if !dateRe.MatchString(date) {
		writeErr(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	d, err := h.store.GetDay(r.Context(), date)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (h *Handler) saveDay(w http.ResponseWriter, r *http.Request) {
	date := r.PathValue("date")
	if !dateRe.MatchString(date) {
		writeErr(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	var d domain.DayLog
	if err := json.NewDecoder(r.Body).Decode(&d); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	d.Date = date // path is the source of truth
	if !d.Status.Valid() {
		writeErr(w, http.StatusBadRequest, "status must be cross or skipped")
		return
	}
	if d.Exercises == nil {
		d.Exercises = map[string]domain.ExerciseLog{}
	}
	// Workout time is additive per source: preserve buckets from other devices
	// (e.g. the watch's time when the app saves) and overlay only the sources the
	// caller sent. Everything else in the DayLog is a full replace, as before.
	incomingTime := d.TimeBySource
	existing, err := h.store.GetDay(r.Context(), date)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.TimeBySource = existing.TimeBySource
	d.MergeTimeBySource(incomingTime)
	if err := h.store.SaveDay(r.Context(), d); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (h *Handler) listDays(w http.ResponseWriter, r *http.Request) {
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	if !dateRe.MatchString(from) || !dateRe.MatchString(to) {
		writeErr(w, http.StatusBadRequest, "from and to must be YYYY-MM-DD")
		return
	}
	days, err := h.store.ListDays(r.Context(), from, to)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if days == nil {
		days = []domain.DayLog{}
	}
	writeJSON(w, http.StatusOK, days)
}

func (h *Handler) listVersions(w http.ResponseWriter, r *http.Request) {
	versions, err := h.store.ListRoutineVersions(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if versions == nil {
		versions = []domain.RoutineVersion{}
	}
	writeJSON(w, http.StatusOK, versions)
}

func (h *Handler) getVersion(w http.ResponseWriter, r *http.Request) {
	v, err := h.store.GetRoutineVersion(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// createVersion snapshots the current routine. The note is optional; the
// exercise list is always taken from the server's current state, never trusted
// from the client. Status defaults to "current" (which demotes any prior
// current version to "past"); a client may instead save it as a "future" plan.
func (h *Handler) createVersion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Note   string               `json:"note"`
		Status domain.VersionStatus `json:"status"`
	}
	// Body is optional; ignore decode errors on empty body.
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Status == "" {
		body.Status = domain.StatusCurrent
	}
	if !body.Status.Valid() {
		writeErr(w, http.StatusBadRequest, "status must be current, future or past")
		return
	}

	exercises, err := h.store.ListExercises(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if exercises == nil {
		exercises = []domain.Exercise{}
	}
	v, err := h.store.CreateRoutineVersion(r.Context(), domain.RoutineVersion{
		CreatedAt: time.Now().UTC(),
		Note:      body.Note,
		Status:    body.Status,
		Exercises: exercises,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Enforce the single-current invariant when saving directly as current.
	if body.Status == domain.StatusCurrent {
		if err := h.store.SetRoutineVersionStatus(r.Context(), v.ID, domain.StatusCurrent); err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusCreated, v)
}

func (h *Handler) deleteVersion(w http.ResponseWriter, r *http.Request) {
	err := h.store.DeleteRoutineVersion(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// renameVersion updates a version's free-text name (its note). An empty note is
// allowed and simply leaves the version unnamed (it then shows its save date).
func (h *Handler) renameVersion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Note string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	id := r.PathValue("id")
	err := h.store.UpdateRoutineVersionNote(r.Context(), id, body.Note)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	v, err := h.store.GetRoutineVersion(r.Context(), id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// setVersionStatus relabels a version as "future" or "past". Marking a version
// "current" is done through activateVersion, which also swaps in its exercises.
func (h *Handler) setVersionStatus(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Status domain.VersionStatus `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if body.Status != domain.StatusFuture && body.Status != domain.StatusPast {
		writeErr(w, http.StatusBadRequest, "status must be future or past (use activate to make current)")
		return
	}
	err := h.store.SetRoutineVersionStatus(r.Context(), r.PathValue("id"), body.Status)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	v, err := h.store.GetRoutineVersion(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// activateVersion makes a version the current routine: its snapshot replaces
// the live exercises and it is marked current (demoting the previous current to
// past). This is how the user switches which workout version they are using.
func (h *Handler) activateVersion(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	v, err := h.store.GetRoutineVersion(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.ReplaceExercises(r.Context(), v.Exercises); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.SetRoutineVersionStatus(r.Context(), id, domain.StatusCurrent); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	v.Status = domain.StatusCurrent
	writeJSON(w, http.StatusOK, v)
}

// loadVersion copies a version's exercises into the live editable routine
// WITHOUT changing any version status. It is the basis for "create a routine
// from an existing one": load a copy, tweak a few exercises in the routine
// editor, then save it as a new version — no need to re-enter every exercise.
// Exercise IDs are preserved so day logs for unchanged exercises stay aligned.
func (h *Handler) loadVersion(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	v, err := h.store.GetRoutineVersion(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.store.ReplaceExercises(r.Context(), v.Exercises); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	exercises := v.Exercises
	if exercises == nil {
		exercises = []domain.Exercise{}
	}
	writeJSON(w, http.StatusOK, exercises)
}

// listSchedule returns the version schedule: which routine version was in
// effect from which date, oldest first. It is a record/label only.
func (h *Handler) listSchedule(w http.ResponseWriter, r *http.Request) {
	assignments, err := h.store.ListVersionAssignments(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if assignments == nil {
		assignments = []domain.VersionAssignment{}
	}
	writeJSON(w, http.StatusOK, assignments)
}

// setAssignment records that a version is in effect starting on {date}. The
// date is the boundary key, so re-assigning the same date replaces it.
func (h *Handler) setAssignment(w http.ResponseWriter, r *http.Request) {
	date := r.PathValue("date")
	if !dateRe.MatchString(date) {
		writeErr(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	var body struct {
		VersionID string `json:"versionId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if body.VersionID == "" {
		writeErr(w, http.StatusBadRequest, "versionId is required")
		return
	}
	// Reject assignments that point at a version that does not exist.
	if _, err := h.store.GetRoutineVersion(r.Context(), body.VersionID); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "version not found")
		return
	} else if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	a := domain.VersionAssignment{StartDate: date, VersionID: body.VersionID}
	if err := h.store.SetVersionAssignment(r.Context(), a); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, a)
}

func (h *Handler) deleteAssignment(w http.ResponseWriter, r *http.Request) {
	date := r.PathValue("date")
	if !dateRe.MatchString(date) {
		writeErr(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	err := h.store.DeleteVersionAssignment(r.Context(), date)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "assignment not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) summary(w http.ResponseWriter, r *http.Request) {
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	if !dateRe.MatchString(from) || !dateRe.MatchString(to) {
		writeErr(w, http.StatusBadRequest, "from and to must be YYYY-MM-DD")
		return
	}
	exercises, err := h.store.ListExercises(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	active := activeExercises(exercises)
	days, err := h.store.ListDays(r.Context(), from, to)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	forDay, err := h.exercisesForDay(r.Context(), active)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, stats.SummarizeWith(forDay, days))
}

// exercisesForDay builds a resolver that scores each day against the routine it
// belongs to, so a period spanning a routine switch is not dragged down by
// pre-switch days scoring 0% against the current routine. A day is attributed
// first by the version schedule (the assignment in effect on its date), then —
// when no schedule entry covers it — by which saved version's exercises its logs
// best match. That fallback matters because activating a version switches the
// routine WITHOUT writing a schedule entry, so most real switches leave no dated
// boundary to go on. The current active routine (fallback) is used only when a
// day matches nothing, e.g. before any routine was saved.
func (h *Handler) exercisesForDay(ctx context.Context, fallback []domain.Exercise) (stats.ExercisesForDay, error) {
	versions, err := h.store.ListRoutineVersions(ctx)
	if err != nil {
		return nil, err
	}
	assignments, err := h.store.ListVersionAssignments(ctx)
	if err != nil {
		return nil, err
	}
	// Candidate routines, newest first (ListRoutineVersions is newest-first), so
	// match ties resolve to the newest routine. The current routine is included as
	// a fallback candidate for days that best match it but predate its save.
	routines := make([]stats.Routine, 0, len(versions)+1)
	for _, v := range versions {
		routines = append(routines, stats.Routine{VersionID: v.ID, Exercises: activeExercises(v.Exercises)})
	}
	routines = append(routines, stats.Routine{Exercises: fallback})
	return stats.ResolveExercisesForDay(routines, assignments, fallback), nil
}

// activeExercises returns only the active exercises, preserving order.
func activeExercises(exercises []domain.Exercise) []domain.Exercise {
	active := make([]domain.Exercise, 0, len(exercises))
	for _, e := range exercises {
		if e.Active {
			active = append(active, e)
		}
	}
	return active
}

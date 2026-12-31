package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gmestre98/workout-log/backend/internal/domain"
	"github.com/gmestre98/workout-log/backend/internal/stats"
	"github.com/gmestre98/workout-log/backend/internal/store"
)

func newServer() (*httptest.Server, *store.Memory) {
	m := store.NewMemory()
	srv := httptest.NewServer(New(m).Routes())
	return srv, m
}

func do(t *testing.T, method, url string, body any) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req, err := http.NewRequestWithContext(context.Background(), method, url, &buf)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestCreateAndListExercise(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	ex := domain.Exercise{Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true}
	resp := do(t, http.MethodPost, srv.URL+"/api/exercises", ex)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create: got %d", resp.StatusCode)
	}
	var created domain.Exercise
	json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()
	if created.ID == "" {
		t.Fatal("expected generated id")
	}

	resp = do(t, http.MethodGet, srv.URL+"/api/exercises", nil)
	var list []domain.Exercise
	json.NewDecoder(resp.Body).Decode(&list)
	resp.Body.Close()
	if len(list) != 1 || list[0].Name != "Pull-ups" {
		t.Fatalf("unexpected list %+v", list)
	}
}

func TestTravelSettingDefaultsOff(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	resp := do(t, http.MethodGet, srv.URL+"/api/travel", nil)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("get travel: got %d", resp.StatusCode)
	}
	var st TravelState
	json.NewDecoder(resp.Body).Decode(&st)
	if st.On || st.Off == nil || len(st.Off) != 0 {
		t.Fatalf("expected off/empty default, got %+v", st)
	}
}

func TestTravelSettingRoundTrip(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	resp := do(t, http.MethodPut, srv.URL+"/api/travel", TravelState{On: true, Off: []string{"a", "b"}})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put travel: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = do(t, http.MethodGet, srv.URL+"/api/travel", nil)
	defer resp.Body.Close()
	var st TravelState
	json.NewDecoder(resp.Body).Decode(&st)
	if !st.On || len(st.Off) != 2 || st.Off[0] != "a" || st.Off[1] != "b" {
		t.Fatalf("unexpected persisted state %+v", st)
	}
}

func TestCreateExerciseValidation(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	bad := domain.Exercise{Name: "", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 1}
	resp := do(t, http.MethodPost, srv.URL+"/api/exercises", bad)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestCreateExerciseWithTravelReplacement(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	ex := domain.Exercise{
		Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true,
		Travel: &domain.TravelVariant{Name: "Backpack rows", PlannedSets: 3, PlannedAmount: 15, Unit: domain.UnitReps, PerSide: true},
	}
	resp := do(t, http.MethodPost, srv.URL+"/api/exercises", ex)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create: got %d", resp.StatusCode)
	}
	var created domain.Exercise
	json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()
	if created.Travel == nil || created.Travel.Name != "Backpack rows" || !created.Travel.PerSide {
		t.Fatalf("travel replacement not round-tripped: %+v", created.Travel)
	}
}

func TestCreateExerciseInvalidTravelReplacement(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	// A travel replacement is present but unnamed → rejected.
	bad := domain.Exercise{
		Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8,
		Travel: &domain.TravelVariant{Name: "", PlannedSets: 3, PlannedAmount: 15, Unit: domain.UnitReps},
	}
	resp := do(t, http.MethodPost, srv.URL+"/api/exercises", bad)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestSaveDayTravelFlag(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	day := domain.DayLog{Travel: true, TravelOff: []string{"ex-2"}, Exercises: map[string]domain.ExerciseLog{
		"ex-1": {ExerciseID: "ex-1", PlannedSets: 1, PlannedAmount: 10, Unit: domain.UnitReps,
			Sets: []domain.SetEntry{{Completed: true, ActualAmount: 10}}},
	}}
	resp := do(t, http.MethodPut, srv.URL+"/api/days/2026-07-18", day)
	resp.Body.Close()
	resp = do(t, http.MethodGet, srv.URL+"/api/days/2026-07-18", nil)
	var got domain.DayLog
	json.NewDecoder(resp.Body).Decode(&got)
	resp.Body.Close()
	if !got.Travel {
		t.Fatalf("travel flag not persisted: %+v", got)
	}
	if len(got.TravelOff) != 1 || got.TravelOff[0] != "ex-2" {
		t.Fatalf("travelOff not persisted: %+v", got.TravelOff)
	}
}

func TestSaveDayStatus(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	// A cross-training day: no routine exercises, a status and its types.
	day := domain.DayLog{Status: domain.DayCross, StatusTags: []string{"Climbing"}, StatusNote: "2h bouldering"}
	resp := do(t, http.MethodPut, srv.URL+"/api/days/2026-07-20", day)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("save day: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = do(t, http.MethodGet, srv.URL+"/api/days/2026-07-20", nil)
	var got domain.DayLog
	json.NewDecoder(resp.Body).Decode(&got)
	resp.Body.Close()
	if got.Status != domain.DayCross || len(got.StatusTags) != 1 || got.StatusTags[0] != "Climbing" || got.StatusNote != "2h bouldering" {
		t.Fatalf("status not persisted: %+v", got)
	}
}

func TestSaveDayInvalidStatus(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	resp := do(t, http.MethodPut, srv.URL+"/api/days/2026-07-20", domain.DayLog{Status: "bogus"})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestGetMissingExercise404(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	resp := do(t, http.MethodGet, srv.URL+"/api/exercises/nope", nil)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("got %d want 404", resp.StatusCode)
	}
}

func TestSaveAndGetDay(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	day := domain.DayLog{Exercises: map[string]domain.ExerciseLog{
		"ex-1": {ExerciseID: "ex-1", PlannedSets: 2, PlannedAmount: 10, Unit: domain.UnitReps,
			Sets: []domain.SetEntry{{Completed: true, ActualAmount: 10}, {Completed: true, ActualAmount: 8}}},
	}}
	resp := do(t, http.MethodPut, srv.URL+"/api/days/2026-07-18", day)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("save day: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = do(t, http.MethodGet, srv.URL+"/api/days/2026-07-18", nil)
	var got domain.DayLog
	json.NewDecoder(resp.Body).Decode(&got)
	resp.Body.Close()
	if got.Date != "2026-07-18" || len(got.Exercises) != 1 {
		t.Fatalf("unexpected day %+v", got)
	}
}

func TestSaveDayTimeBySourceMerge(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	// The watch records its time first.
	watch := domain.DayLog{TimeBySource: map[string]domain.SessionTime{
		"watch": {TrainingSeconds: 100, RestSeconds: 30},
	}}
	do(t, http.MethodPut, srv.URL+"/api/days/2026-07-18", watch).Body.Close()

	// The app later saves with only its own bucket; the watch bucket must survive.
	app := domain.DayLog{TimeBySource: map[string]domain.SessionTime{
		"app": {TrainingSeconds: 50, RestSeconds: 20},
	}}
	do(t, http.MethodPut, srv.URL+"/api/days/2026-07-18", app).Body.Close()

	resp := do(t, http.MethodGet, srv.URL+"/api/days/2026-07-18", nil)
	var got domain.DayLog
	json.NewDecoder(resp.Body).Decode(&got)
	resp.Body.Close()
	if got.TimeBySource["watch"].TrainingSeconds != 100 || got.TimeBySource["app"].TrainingSeconds != 50 {
		t.Fatalf("buckets not both preserved: %+v", got.TimeBySource)
	}
	if got.TrainingSeconds() != 150 || got.RestSeconds() != 50 {
		t.Fatalf("totals wrong: training=%d rest=%d", got.TrainingSeconds(), got.RestSeconds())
	}
}

func TestBadDateRejected(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	resp := do(t, http.MethodGet, srv.URL+"/api/days/18-07-2026", nil)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestSummary(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	a, _ := m.CreateExercise(ctx, domain.Exercise{ID: "ex-1", Name: "A", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 10, Active: true})
	full := domain.ExerciseLog{ExerciseID: a.ID, PlannedSets: 1, PlannedAmount: 10, Sets: []domain.SetEntry{{Completed: true, ActualAmount: 10}}}
	m.SaveDay(ctx, domain.DayLog{Date: "2026-07-01", Exercises: map[string]domain.ExerciseLog{a.ID: full}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-07-02", Exercises: map[string]domain.ExerciseLog{}})

	resp := do(t, http.MethodGet, srv.URL+"/api/summary?from=2026-07-01&to=2026-07-31", nil)
	var s stats.Summary
	json.NewDecoder(resp.Body).Decode(&s)
	resp.Body.Close()
	if s.Days != 2 || s.DaysAbove0 != 1 {
		t.Fatalf("unexpected summary %+v", s)
	}
}

// TestSummaryAcrossRoutineSwitch checks that a period spanning a mid-month
// routine switch scores each day against the routine that was in effect then,
// not the current one. old-ex is fully logged before the switch and new-ex fully
// logged after; the current routine holds only new-ex. Without version-aware
// scoring, the pre-switch day would be scored against new-ex (no log → 0%),
// wrongly dropping it below DaysAbove0.
func TestSummaryAcrossRoutineSwitch(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()

	oldEx := domain.Exercise{ID: "old-ex", Name: "Old", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 10, Active: true}
	newEx := domain.Exercise{ID: "new-ex", Name: "New", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 10, Active: true}

	// Current routine is the new one only.
	m.CreateExercise(ctx, newEx)

	// Saved snapshots of each routine, scheduled across the month.
	vOld, _ := m.CreateRoutineVersion(ctx, domain.RoutineVersion{Exercises: []domain.Exercise{oldEx}})
	vNew, _ := m.CreateRoutineVersion(ctx, domain.RoutineVersion{Exercises: []domain.Exercise{newEx}})
	m.SetVersionAssignment(ctx, domain.VersionAssignment{StartDate: "2026-08-01", VersionID: vOld.ID})
	m.SetVersionAssignment(ctx, domain.VersionAssignment{StartDate: "2026-08-15", VersionID: vNew.ID})

	logOf := func(id string) domain.ExerciseLog {
		return domain.ExerciseLog{ExerciseID: id, PlannedSets: 1, PlannedAmount: 10, Sets: []domain.SetEntry{{Completed: true, ActualAmount: 10}}}
	}
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-05", Exercises: map[string]domain.ExerciseLog{oldEx.ID: logOf(oldEx.ID)}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-20", Exercises: map[string]domain.ExerciseLog{newEx.ID: logOf(newEx.ID)}})

	resp := do(t, http.MethodGet, srv.URL+"/api/summary?from=2026-08-01&to=2026-08-31", nil)
	var s stats.Summary
	json.NewDecoder(resp.Body).Decode(&s)
	resp.Body.Close()
	if s.Days != 2 || s.DaysAbove0 != 2 || s.DaysAbove50 != 2 {
		t.Fatalf("switch-spanning summary wrong: %+v", s)
	}
	if s.AvgCompletion != 1 {
		t.Fatalf("both days fully done, want avg 1, got %v", s.AvgCompletion)
	}
}

// TestSummaryRoutineSwitchNoSchedule is the real-world case: the routine was
// switched by activating a new version (which does NOT write a schedule entry),
// so there are saved versions but no assignments. Pre-switch days must still be
// attributed to the old version by exercise overlap, not scored 0% against the
// current routine. Reproduces "August shows fewer active days than I had".
func TestSummaryRoutineSwitchNoSchedule(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()

	oldEx := domain.Exercise{ID: "old-ex", Name: "Old", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 10, Active: true}
	newEx := domain.Exercise{ID: "new-ex", Name: "New", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 1, PlannedAmount: 10, Active: true}

	// Current live routine is the new one; both routines are saved as versions.
	m.CreateExercise(ctx, newEx)
	m.CreateRoutineVersion(ctx, domain.RoutineVersion{Exercises: []domain.Exercise{oldEx}})
	m.CreateRoutineVersion(ctx, domain.RoutineVersion{Exercises: []domain.Exercise{newEx}, Status: domain.StatusCurrent})
	// No SetVersionAssignment: activating a version leaves no dated boundary.

	logOf := func(id string) domain.ExerciseLog {
		return domain.ExerciseLog{ExerciseID: id, PlannedSets: 1, PlannedAmount: 10, Sets: []domain.SetEntry{{Completed: true, ActualAmount: 10}}}
	}
	// Two old-routine days and one new-routine day, all fully done.
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-03", Exercises: map[string]domain.ExerciseLog{oldEx.ID: logOf(oldEx.ID)}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-08", Exercises: map[string]domain.ExerciseLog{oldEx.ID: logOf(oldEx.ID)}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-25", Exercises: map[string]domain.ExerciseLog{newEx.ID: logOf(newEx.ID)}})

	resp := do(t, http.MethodGet, srv.URL+"/api/summary?from=2026-08-01&to=2026-08-31", nil)
	var s stats.Summary
	json.NewDecoder(resp.Body).Decode(&s)
	resp.Body.Close()
	if s.DaysAbove0 != 3 || s.DaysAbove50 != 3 {
		t.Fatalf("all 3 days done, want DaysAbove0/50 = 3: %+v", s)
	}
	if s.AvgCompletion != 1 {
		t.Fatalf("all days fully done, want avg 1, got %v", s.AvgCompletion)
	}
}

func TestSummaryRequiresDates(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	resp := do(t, http.MethodGet, srv.URL+"/api/summary", nil)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestListDays(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	m.SaveDay(ctx, domain.DayLog{Date: "2026-07-03", Exercises: map[string]domain.ExerciseLog{}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-07-10", Exercises: map[string]domain.ExerciseLog{}})
	m.SaveDay(ctx, domain.DayLog{Date: "2026-08-01", Exercises: map[string]domain.ExerciseLog{}})

	resp := do(t, http.MethodGet, srv.URL+"/api/days?from=2026-07-01&to=2026-07-31", nil)
	var days []domain.DayLog
	json.NewDecoder(resp.Body).Decode(&days)
	resp.Body.Close()
	if len(days) != 2 {
		t.Fatalf("expected 2 July days, got %d", len(days))
	}
}

func TestListDaysRequiresDates(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()
	resp := do(t, http.MethodGet, srv.URL+"/api/days?from=bad", nil)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d want 400", resp.StatusCode)
	}
}

func TestRoutineVersionsFlow(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	m.CreateExercise(ctx, domain.Exercise{ID: "ex-1", Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true})

	// snapshot current routine
	resp := do(t, http.MethodPost, srv.URL+"/api/routine/versions", map[string]string{"note": "first cut"})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create version: got %d", resp.StatusCode)
	}
	var created domain.RoutineVersion
	json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()
	if created.ID == "" || len(created.Exercises) != 1 || created.Note != "first cut" {
		t.Fatalf("unexpected version %+v", created)
	}

	// list
	resp = do(t, http.MethodGet, srv.URL+"/api/routine/versions", nil)
	var list []domain.RoutineVersion
	json.NewDecoder(resp.Body).Decode(&list)
	resp.Body.Close()
	if len(list) != 1 {
		t.Fatalf("expected 1 version, got %d", len(list))
	}

	// get by id
	resp = do(t, http.MethodGet, srv.URL+"/api/routine/versions/"+created.ID, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("get version: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// saving as current should have marked it current
	if created.Status != domain.StatusCurrent {
		t.Fatalf("expected new version current, got %q", created.Status)
	}

	// rename the version
	resp = do(t, http.MethodPut, srv.URL+"/api/routine/versions/"+created.ID+"/note", map[string]string{"note": "Winter block"})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("rename: got %d", resp.StatusCode)
	}
	var renamed domain.RoutineVersion
	json.NewDecoder(resp.Body).Decode(&renamed)
	resp.Body.Close()
	if renamed.Note != "Winter block" {
		t.Fatalf("rename not applied: %q", renamed.Note)
	}
	// renaming a missing version 404s
	resp = do(t, http.MethodPut, srv.URL+"/api/routine/versions/nope/note", map[string]string{"note": "x"})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("rename missing: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()

	// missing
	resp = do(t, http.MethodGet, srv.URL+"/api/routine/versions/nope", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("get missing version: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestVersionStatusActivateDelete(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	m.CreateExercise(ctx, domain.Exercise{ID: "ex-1", Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true})

	// v1 saved as current
	v1 := createVersion(t, srv.URL, "v1", domain.StatusCurrent)

	// Change the live routine, then save v2 as a future plan.
	m.ReplaceExercises(ctx, []domain.Exercise{{ID: "ex-2", Name: "Squats", TimeSlot: "Evening", Unit: domain.UnitReps, PlannedSets: 3, PlannedAmount: 12, Active: true}})
	v2 := createVersion(t, srv.URL, "v2", domain.StatusFuture)
	if v2.Status != domain.StatusFuture {
		t.Fatalf("v2 status: got %q want future", v2.Status)
	}

	// Relabel via status endpoint; making it current directly is rejected.
	resp := do(t, http.MethodPut, srv.URL+"/api/routine/versions/"+v2.ID+"/status", map[string]string{"status": "current"})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status=current should be rejected, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Activate v1: its single exercise should replace the live routine, and it
	// becomes current while any prior current is demoted.
	resp = do(t, http.MethodPost, srv.URL+"/api/routine/versions/"+v1.ID+"/activate", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("activate v1: got %d", resp.StatusCode)
	}
	resp.Body.Close()
	exs, _ := m.ListExercises(ctx)
	if len(exs) != 1 || exs[0].ID != "ex-1" {
		t.Fatalf("activate did not restore v1 exercises: %+v", exs)
	}

	// Now activate v2; v1 must become past.
	resp = do(t, http.MethodPost, srv.URL+"/api/routine/versions/"+v2.ID+"/activate", nil)
	resp.Body.Close()
	list := listVersions(t, srv.URL)
	byID := map[string]domain.VersionStatus{}
	for _, v := range list {
		byID[v.ID] = v.Status
	}
	if byID[v2.ID] != domain.StatusCurrent || byID[v1.ID] != domain.StatusPast {
		t.Fatalf("statuses after activate: v1=%q v2=%q", byID[v1.ID], byID[v2.ID])
	}

	// Delete v1.
	resp = do(t, http.MethodDelete, srv.URL+"/api/routine/versions/"+v1.ID, nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete v1: got %d", resp.StatusCode)
	}
	resp.Body.Close()
	if len(listVersions(t, srv.URL)) != 1 {
		t.Fatalf("expected 1 version after delete")
	}

	// Deleting a missing version 404s.
	resp = do(t, http.MethodDelete, srv.URL+"/api/routine/versions/nope", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("delete missing: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestVersionSchedule(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	m.CreateExercise(ctx, domain.Exercise{ID: "ex-1", Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true})
	v := createVersion(t, srv.URL, "July block", domain.StatusCurrent)

	// Empty schedule to start.
	if got := getSchedule(t, srv.URL); len(got) != 0 {
		t.Fatalf("expected empty schedule, got %d", len(got))
	}

	// Assigning to a bad date is rejected.
	resp := do(t, http.MethodPut, srv.URL+"/api/routine/schedule/2026-7-1", map[string]string{"versionId": v.ID})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad date: got %d want 400", resp.StatusCode)
	}
	resp.Body.Close()

	// Assigning an unknown version is rejected.
	resp = do(t, http.MethodPut, srv.URL+"/api/routine/schedule/2026-07-01", map[string]string{"versionId": "nope"})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown version: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()

	// Valid assignment.
	resp = do(t, http.MethodPut, srv.URL+"/api/routine/schedule/2026-07-01", map[string]string{"versionId": v.ID})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("assign: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Re-assigning the same date replaces (still one entry).
	v2 := createVersion(t, srv.URL, "July revision", domain.StatusFuture)
	resp = do(t, http.MethodPut, srv.URL+"/api/routine/schedule/2026-07-01", map[string]string{"versionId": v2.ID})
	resp.Body.Close()
	sched := getSchedule(t, srv.URL)
	if len(sched) != 1 || sched[0].VersionID != v2.ID || sched[0].StartDate != "2026-07-01" {
		t.Fatalf("expected single replaced assignment, got %+v", sched)
	}

	// A second boundary, listed oldest-first.
	do(t, http.MethodPut, srv.URL+"/api/routine/schedule/2026-08-01", map[string]string{"versionId": v.ID}).Body.Close()
	sched = getSchedule(t, srv.URL)
	if len(sched) != 2 || sched[0].StartDate != "2026-07-01" || sched[1].StartDate != "2026-08-01" {
		t.Fatalf("expected two ordered assignments, got %+v", sched)
	}

	// Delete one.
	resp = do(t, http.MethodDelete, srv.URL+"/api/routine/schedule/2026-07-01", nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete assignment: got %d", resp.StatusCode)
	}
	resp.Body.Close()
	if len(getSchedule(t, srv.URL)) != 1 {
		t.Fatalf("expected 1 assignment after delete")
	}
	// Deleting a missing boundary 404s.
	resp = do(t, http.MethodDelete, srv.URL+"/api/routine/schedule/2020-01-01", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("delete missing: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestLoadVersionIntoRoutine(t *testing.T) {
	srv, m := newServer()
	defer srv.Close()
	ctx := context.Background()
	m.CreateExercise(ctx, domain.Exercise{ID: "ex-1", Name: "Pull-ups", TimeSlot: "Wake up", Unit: domain.UnitReps, PlannedSets: 4, PlannedAmount: 8, Active: true})
	v := createVersion(t, srv.URL, "base", domain.StatusCurrent)

	// Change the live routine so we can prove load overwrites it.
	m.ReplaceExercises(ctx, []domain.Exercise{{ID: "ex-9", Name: "Squats", TimeSlot: "Evening", Unit: domain.UnitReps, PlannedSets: 3, PlannedAmount: 12, Active: true}})

	resp := do(t, http.MethodPost, srv.URL+"/api/routine/versions/"+v.ID+"/load", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("load: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Live routine is now the version's exercises, IDs preserved.
	exs, _ := m.ListExercises(ctx)
	if len(exs) != 1 || exs[0].ID != "ex-1" || exs[0].Name != "Pull-ups" {
		t.Fatalf("load did not restore version exercises: %+v", exs)
	}
	// Statuses are untouched: the version is still current, none demoted.
	vv, _ := m.GetRoutineVersion(ctx, v.ID)
	if vv.Status != domain.StatusCurrent {
		t.Fatalf("load should not change status, got %q", vv.Status)
	}

	// Unknown version 404s.
	resp = do(t, http.MethodPost, srv.URL+"/api/routine/versions/nope/load", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("load missing: got %d want 404", resp.StatusCode)
	}
	resp.Body.Close()
}

func getSchedule(t *testing.T, base string) []domain.VersionAssignment {
	t.Helper()
	resp := do(t, http.MethodGet, base+"/api/routine/schedule", nil)
	var out []domain.VersionAssignment
	json.NewDecoder(resp.Body).Decode(&out)
	resp.Body.Close()
	return out
}

func createVersion(t *testing.T, base, note string, s domain.VersionStatus) domain.RoutineVersion {
	t.Helper()
	resp := do(t, http.MethodPost, base+"/api/routine/versions", map[string]string{"note": note, "status": string(s)})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create version %q: got %d", note, resp.StatusCode)
	}
	var v domain.RoutineVersion
	json.NewDecoder(resp.Body).Decode(&v)
	resp.Body.Close()
	return v
}

func listVersions(t *testing.T, base string) []domain.RoutineVersion {
	t.Helper()
	resp := do(t, http.MethodGet, base+"/api/routine/versions", nil)
	var list []domain.RoutineVersion
	json.NewDecoder(resp.Body).Decode(&list)
	resp.Body.Close()
	return list
}

func TestDayColorsRoundTrip(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	get := func() map[string]int {
		resp := do(t, http.MethodGet, srv.URL+"/api/day-colors", nil)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("get day colors: got %d", resp.StatusCode)
		}
		var got map[string]int
		if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	if got := get(); got == nil || len(got) != 0 {
		t.Fatalf("expected an empty map before any are set, got %v", got)
	}

	resp := do(t, http.MethodPut, srv.URL+"/api/day-colors", map[string]int{"Push": 0, "Pull": 1})
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put day colors: got %d", resp.StatusCode)
	}
	if got := get(); got["Push"] != 0 || got["Pull"] != 1 || len(got) != 2 {
		t.Fatalf("round trip: got %v", got)
	}

	resp = do(t, http.MethodPut, srv.URL+"/api/day-colors", map[string]int{"Push": -1})
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("negative index: got %d, want 400", resp.StatusCode)
	}
}

func TestSportsRoundTrip(t *testing.T) {
	srv, _ := newServer()
	defer srv.Close()

	get := func() []Sport {
		resp := do(t, http.MethodGet, srv.URL+"/api/sports", nil)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("get sports: got %d", resp.StatusCode)
		}
		var got sportsList
		if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		return got.Sports
	}
	put := func(list any) int {
		resp := do(t, http.MethodPut, srv.URL+"/api/sports", list)
		resp.Body.Close()
		return resp.StatusCode
	}

	if got := get(); got != nil {
		t.Fatalf("expected null before setup, got %v", got)
	}
	if code := put(sportsList{Sports: []Sport{
		{Name: "Climbing", Color: "sky", Active: true, Was: []string{"Bouldering"}},
		{Name: "Tennis", Color: "none"},
	}}); code != http.StatusOK {
		t.Fatalf("put sports: got %d", code)
	}
	got := get()
	if len(got) != 2 || got[0].Name != "Climbing" || !got[0].Active || len(got[0].Was) != 1 || got[1].Active {
		t.Fatalf("round trip: got %+v", got)
	}

	bad := map[string]any{
		"missing list":           map[string]any{},
		"empty name":             sportsList{Sports: []Sport{{Name: " "}}},
		"same name twice":        sportsList{Sports: []Sport{{Name: "Run"}, {Name: "run"}}},
		"name is an earlier one": sportsList{Sports: []Sport{{Name: "Climbing", Was: []string{"Bouldering"}}, {Name: "Bouldering"}}},
	}
	for name, list := range bad {
		if code := put(list); code != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", name, code)
		}
	}
	if got := get(); len(got) != 2 {
		t.Fatalf("a rejected list must not replace the stored one, got %+v", got)
	}

	// An emptied list is still a list, not "never set up".
	if code := put(sportsList{Sports: []Sport{}}); code != http.StatusOK {
		t.Fatalf("put empty: got %d", code)
	}
	if got := get(); got == nil {
		t.Fatal("empty list came back as null")
	}
}

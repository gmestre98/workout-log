import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { getDay, saveDay, subscribeSync, getSyncState, type SyncState } from "../dayStore";
import type { DayLog, DayStatus, Exercise, ExerciseLog, RoutineVersion, SetEntry, VersionAssignment } from "../types";
import {
  activeRoutineForDay, addDaysISO, applyTravel, computeStreak, dayCompletion, dayHasActivity, dayHeader, dayMoved,
  dayOf, effectiveVersionId, exerciseCompletion, formatPercent, newLog, nextWorkoutDay,
  orderedWorkoutDays, routineForDate, setMeta, shortDay, stretchDayLabels, todayISO, weekOf,
} from "../format";
import { labelHue, logParts, useDayColors } from "../dayColors";
import { getTravelMode, setTravelMode, getTravelOff, setTravelOff } from "../travel";
import { clockTotals, setClock, workoutClock } from "../timer";
import { Barbell } from "./Barbell";
import { DayDot } from "./DayDot";
import { LogSheet } from "./LogSheet";
import { activeSports, countDays, daySports, useSports } from "../sports";
import { SportPicker } from "./SportPicker";
import { SportEditor } from "./Sports";
import { StatusSheet } from "./StatusSheet";
import { WorkoutBar, WorkoutChimes, WorkoutMode } from "./WorkoutMode";
import { ConfirmDialog } from "./Modal";
import { ProfileMenu } from "./ProfileMenu";
import { IconCheck, IconChevron, IconPlus } from "./icons";

const today = todayISO();
const RECENT_FROM = addDaysISO(today, -90);
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

// How long a just-finished exercise keeps its set buttons before folding to one
// line, so the list doesn't jump under a finger that is still tapping.
const FOLD_MS = 1200;

// The save state next to the date. A queued edit reads "Will sync" until it
// reaches the server, so offline logging is visibly safe; nothing when saved.
function syncLabel(saving: boolean, sync: SyncState): string {
  if (sync.pending > 0 && !sync.online) return "Will sync";
  if (saving || sync.syncing) return "Saving…";
  return "";
}

export function Today({ email, jump }: {
  email: string;
  // A request (from the Progress calendar) to show a date; a new object each time.
  jump?: { date: string } | null;
}) {
  const [date, setDate] = useState(today);
  useEffect(() => { if (jump) setDate(jump.date); }, [jump]);
  const [training, setTraining] = useState(false); // workout mode open
  const [profileOpen, setProfileOpen] = useState(false);
  const [liveExercises, setLiveExercises] = useState<Exercise[]>([]);
  const [day, setDay] = useState<DayLog | null>(null);
  // Dates that count as a workout for the single streak: routine activity OR a
  // sport (cross) day. A skip or empty day breaks it. See dayMoved.
  const [workoutDates, setWorkoutDates] = useState<Set<string>>(new Set());
  // Status types used on recent days, so the sheet resurfaces the user's own
  // vocabulary (sports for cross days, reasons for skipped ones) alongside the
  // seeded suggestions — same idea as equipment resurfacing in the routine form.
  const [knownSkip, setKnownSkip] = useState<string[]>([]);
  const [statusOpen, setStatusOpen] = useState(false);
  const [moreSports, setMoreSports] = useState(false);
  const [addingSport, setAddingSport] = useState(false);
  // Which status the log sheet opens on (sport vs skip), so the primary "sport"
  // action and the tucked-away "couldn't train" link each open the right tab.
  const [sheetStatus, setSheetStatus] = useState<DayStatus>("cross");
  // Which workout day was performed on each recent date, for the rotation
  // default. Built from the same recent-days fetch that feeds the streak.
  const [workoutDayByDate, setWorkoutDayByDate] = useState<Map<string, string | undefined>>(new Map());
  // Every day log seen so far, for the week strip.
  const [logs, setLogs] = useState<Map<string, DayLog>>(new Map());
  const addLogs = useCallback((days: DayLog[]) => setLogs((prev) => {
    const next = new Map(prev);
    for (const d of days) next.set(d.date, d);
    return next;
  }), []);
  const [justDone, setJustDone] = useState<string | null>(null);
  // Manual override of the viewed date's workout day (the day switcher). Cleared
  // whenever the viewed date changes so each date starts from its own default.
  const [override, setOverride] = useState<string | null>(null);
  // Travel mode: a global switch that swaps every exercise with a travel
  // replacement for its variant. It is shared with the watch (persisted
  // server-side) and hydrated on mount; the local cache just seeds this initial
  // value. Already-logged days instead honour the travel flag stamped on them,
  // so history is authoritative.
  const [travelMode, setTravel] = useState(getTravelMode);
  // Default set of exercises kept on their normal version while travelling (see
  // travel.ts), also shared with the watch. Drives unlogged days; a logged day
  // instead uses the set it was stamped with (day.travelOff).
  const [travelOffState, setTravelOffState] = useState(getTravelOff);
  const [schedule, setSchedule] = useState<VersionAssignment[]>([]);
  const [versions, setVersions] = useState<RoutineVersion[]>([]);
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [sync, setSync] = useState(getSyncState());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reflect the offline sync queue in the status line.
  useEffect(() => subscribeSync(setSync), []);
  useEffect(() => {
    if (!sync.syncing && sync.pending === 0) setSaving(false);
  }, [sync.syncing, sync.pending]);

  // Streak history + recent workout days (once). The same fetch feeds the streak
  // dots and the rotation default (which workout day was last performed).
  useEffect(() => {
    api.listDays(RECENT_FROM, today)
      .then((days) => {
        addLogs(days);
        const worked = new Set<string>();
        const wd = new Map<string, string | undefined>();
        const skip = new Set<string>();
        for (const d of days) {
          if (dayMoved(d)) worked.add(d.date);
          wd.set(d.date, d.workoutDay);
          for (const t of d.statusTags ?? []) if (d.status === "skipped") skip.add(t);
        }
        setWorkoutDates(worked);
        setWorkoutDayByDate(wd);
        setKnownSkip([...skip]);
      })
      .catch(() => {});
  }, [addLogs]);

  // Weeks older than the recent window are fetched as they come into view.
  const week = useMemo(() => weekOf(date), [date]);
  useEffect(() => {
    if (week[0] >= RECENT_FROM) return;
    api.listDays(week[0], week[6]).then(addLogs).catch(() => {});
  }, [week, addLogs]);

  // Each viewed date starts from its own rotation default; drop any manual pick.
  useEffect(() => setOverride(null), [date]);

  // Schedule + versions, to label which version applied to the viewed date.
  useEffect(() => {
    Promise.all([api.listSchedule(), api.listVersions()])
      .then(([sch, vs]) => { setSchedule(sch); setVersions(vs); })
      .catch(() => {});
  }, []);

  // Travel mode is a shared trip setting: the watch reads the same server value,
  // so hydrate from the server on load (and mirror it into the device cache,
  // which seeds the initial render and keeps working offline). A failed fetch
  // just leaves the cached state in place.
  useEffect(() => {
    let cancelled = false;
    api.getTravel()
      .then(({ on, off }) => {
        if (cancelled) return;
        const offSet = new Set(off);
        setTravel(on);
        setTravelMode(on);
        setTravelOffState(offSet);
        setTravelOff(offSet);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Routine + selected day.
  useEffect(() => {
    let cancelled = false;
    setDay(null);
    setError("");
    Promise.all([api.listExercises(), getDay(date)])
      .then(([exs, d]) => {
        if (cancelled) return;
        setLiveExercises(exs);
        setDay(d);
      })
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    return () => { cancelled = true; };
  }, [date]);

  // The routine in effect for the viewed date: the version scheduled for that
  // date (so past days render against the routine that was actually in effect
  // then), falling back to the live routine for the current version or
  // unscheduled days.
  const routineExercises = useMemo(
    () => routineForDate(date, schedule, versions, liveExercises).filter((e) => e.active),
    [date, schedule, versions, liveExercises]
  );
  const colors = useDayColors(liveExercises);
  const orderedDays = useMemo(() => orderedWorkoutDays(routineExercises), [routineExercises]);
  // The workout days marked as stretch days (any exercise flagged). They sit
  // outside the rotation cycle and are what a sport day switches to.
  const stretchLabels = useMemo(() => stretchDayLabels(routineExercises), [routineExercises]);
  // The rotation cycle excludes stretch days, so auto-advance goes Day 1 → 2 → 3
  // → 1 and never lands on a stretch day; a sport day doesn't consume the rotation.
  const rotationDays = useMemo(() => orderedDays.filter((d) => !stretchLabels.has(d)), [orderedDays, stretchLabels]);
  const stretchDayList = useMemo(() => orderedDays.filter((d) => stretchLabels.has(d)), [orderedDays, stretchLabels]);
  // Which stretch day a sport day switches to: the one most recently performed
  // (so it defaults to the stretch routine you usually pair with sport), else the
  // first. Undefined when no stretch day is set up. With several, you can still
  // switch to another via the day dropdown.
  const defaultStretchDay = useMemo(() => {
    let lastDate = "", last = "";
    for (const [dt, wd] of workoutDayByDate) {
      if (wd && stretchLabels.has(wd) && dt > lastDate) { lastDate = dt; last = wd; }
    }
    return last || stretchDayList[0];
  }, [workoutDayByDate, stretchLabels, stretchDayList]);

  // A legacy day (logged before rotation existed: has activity, no workoutDay)
  // keeps showing the whole routine as before. Every other date is a single
  // workout in the rotation.
  const legacy = !!day && !day.workoutDay && dayHasActivity(day);

  // The workout day shown for this date: a manual override (the day switcher),
  // else the one already stored on the day, else the rotation default — the day
  // after the most recently performed session.
  const rotationDefault = useMemo(
    () => nextWorkoutDay(workoutDayByDate, rotationDays, date),
    [workoutDayByDate, rotationDays, date]
  );
  // The chosen day must be one that still exists in the routine. A stored or
  // stamped workoutDay that no longer matches any day (e.g. logged under an
  // earlier model, or a since-renamed day) is ignored so we fall back to the
  // rotation default rather than filtering the list down to nothing.
  const validDay = (d?: string | null): d is string => !!d && orderedDays.includes(d);
  const selectedDay = legacy
    ? undefined
    : validDay(override) ? override
    : validDay(day?.workoutDay) ? day!.workoutDay
    : rotationDefault;

  // Exercises for the selected workout day (the subset in rotation mode, or the
  // whole routine on legacy days). If a stored workoutDay no longer matches any
  // exercise (label was renamed) but the day has logged work, show everything so
  // that history stays visible. These are the base exercises, before travel-mode
  // substitution.
  const dayExercises = useMemo(() => {
    if (legacy || !selectedDay) return routineExercises;
    const subset = routineExercises.filter((e) => dayOf(e) === selectedDay);
    if (subset.length === 0 && day && dayHasActivity(day)) return routineExercises;
    return subset;
  }, [legacy, selectedDay, routineExercises, day]);

  // Whether travel versions apply to the viewed date: an already-logged day
  // honours the travel flag it was stamped with; an unlogged day follows the
  // global travel switch. So past days always render as they were performed.
  const dayLogged = !!day && dayHasActivity(day);
  const useTravel = dayLogged ? !!day?.travel : travelMode;
  const travelCount = useMemo(
    () => dayExercises.filter((e) => e.travel && e.travel.name).length,
    [dayExercises]
  );
  // Which exercises are kept on their normal version this day: a logged day uses
  // the set it was stamped with; an unlogged day follows the device default.
  const offForDay = useMemo(
    () => (dayLogged ? new Set(day?.travelOff ?? []) : travelOffState),
    [dayLogged, day, travelOffState]
  );

  // Whether a given exercise runs as its travel variant on this day: day-level
  // travel is on and this one isn't individually opted out.
  const travelFor = useCallback(
    (id: string) => useTravel && !offForDay.has(id),
    [useTravel, offForDay]
  );

  // What's actually shown, logged and scored: each exercise swapped for its
  // travel variant when travel mode applies to it (kept under the same id, so
  // logs and scoring are unaffected).
  const exercises = useMemo(
    () => dayExercises.map((e) => applyTravel(e, travelFor(e.id))),
    [dayExercises, travelFor]
  );
  // How many are actually running as their travel version right now (travelCount
  // minus any individually kept on the normal version).
  const swappedCount = useMemo(
    () => dayExercises.filter((e) => e.travel?.name && travelFor(e.id)).length,
    [dayExercises, travelFor]
  );

  const scheduleSave = useCallback((next: DayLog) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaving(true);
    saveTimer.current = setTimeout(() => {
      // Stamp this browser's own time bucket (leaving other sources, e.g. the
      // watch, untouched) so the day's total stays correct across devices.
      const t = clockTotals(workoutClock.get(next.date), Date.now());
      const withTime: DayLog = {
        ...next,
        timeBySource: {
          ...(next.timeBySource ?? {}),
          app: { trainingSeconds: Math.round(t.trainingMs / 1000), restSeconds: Math.round(t.restMs / 1000) },
        },
      };
      // Local-first: the day is persisted to storage synchronously and pushed
      // to the server in the background, so an offline edit is never lost. The
      // streak dots can update immediately off the just-saved state.
      saveDay(withTime);
      addLogs([withTime]);
      // Keep the rotation map current so the next session advances correctly.
      setWorkoutDayByDate((prev) => new Map(prev).set(next.date, next.workoutDay));
      if (next.date === today) {
        setWorkoutDates((prev) => {
          const s = new Set(prev);
          if (dayMoved(next)) s.add(today); else s.delete(today);
          return s;
        });
      }
    }, 600);
  }, [addLogs]);

  const logFor = useCallback(
    (ex: Exercise): ExerciseLog => day?.exercises[ex.id] ?? newLog(ex),
    [day]
  );

  // Workout time this day recorded on other devices (the watch), summed across
  // every source except this browser's own, to fold into the on-screen clock.
  const externalTime = useMemo(() => {
    let t = 0;
    let r = 0;
    for (const [source, v] of Object.entries(day?.timeBySource ?? {})) {
      if (source === "app") continue;
      t += v.trainingSeconds ?? 0;
      r += v.restSeconds ?? 0;
    }
    return { trainingMs: t * 1000, restMs: r * 1000 };
  }, [day]);

  const update = useCallback(
    (ex: Exercise, mutate: (log: ExerciseLog) => ExerciseLog) => {
      setDay((prev) => {
        const base = prev ?? { date, exercises: {} };
        const current = base.exercises[ex.id] ?? newLog(ex);
        // Stamp which workout day this session is (rotation mode) so the date
        // renders and scores as a single workout. Legacy days keep it empty.
        const workoutDay = legacy ? base.workoutDay : (selectedDay ?? base.workoutDay);
        // Stamp travel mode + which exercises were kept normal, so the day is
        // recorded as (and keeps rendering as) it was performed. ex is already the
        // effective exercise, so its log below snapshots the right numbers.
        const travelOff = [...offForDay];
        const next: DayLog = {
          date, workoutDay, travel: useTravel,
          ...(travelOff.length ? { travelOff } : {}),
          // Carry any recorded status (e.g. a cross day the user also logged some
          // routine work on) so logging a set doesn't wipe it.
          ...(base.status ? { status: base.status, statusTags: base.statusTags, statusNote: base.statusNote } : {}),
          exercises: { ...base.exercises, [ex.id]: mutate(current) },
        };
        scheduleSave(next);
        return next;
      });
    },
    [date, scheduleSave, legacy, selectedDay, useTravel, offForDay]
  );

  // chooseDay switches which workout day this session is (the day switcher). It
  // persists the choice immediately — even before any set is logged — so the
  // pick sticks across reloads and drives the rotation.
  const chooseDay = useCallback(
    (d: string) => {
      setOverride(d);
      setDay((prev) => {
        const base = prev ?? { date, exercises: {} };
        if (base.workoutDay === d) return base;
        const next: DayLog = { ...base, date, workoutDay: d };
        scheduleSave(next);
        return next;
      });
    },
    [date, scheduleSave]
  );

  // chooseTravel flips travel mode. It updates the global switch, which persists
  // across days and reloads and drives the display of any not-yet-logged day (so
  // the swap takes effect immediately without writing an empty day record). An
  // already-logged day is instead re-stamped and saved, since its own flag — not
  // the global switch — is what its display follows.
  const chooseTravel = useCallback(
    (on: boolean) => {
      setTravelMode(on);
      setTravel(on);
      // Sync the shared setting so the watch (and other devices) pick it up.
      api.setTravel(on, [...getTravelOff()]).catch(() => {});
      setDay((prev) => {
        if (!prev || !dayHasActivity(prev) || !!prev.travel === on) return prev;
        const next: DayLog = { ...prev, date, travel: on };
        scheduleSave(next);
        return next;
      });
    },
    [date, scheduleSave]
  );

  // toggleExerciseTravel flips one exercise between its travel and normal version
  // within a travel day. It updates the device default (so the choice carries to
  // the rest of the trip) and, on an already-logged day, re-stamps and saves that
  // day's opt-out set so its history keeps rendering as performed.
  const toggleExerciseTravel = useCallback(
    (id: string) => {
      const next = new Set(offForDay);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setTravelOffState(next);
      setTravelOff(next);
      // Sync the opt-out set so the watch honours the same kept-normal exercises.
      api.setTravel(getTravelMode(), [...next]).catch(() => {});
      setDay((prev) => {
        if (!prev || !dayHasActivity(prev)) return prev;
        const arr = [...next];
        const updated: DayLog = { ...prev, date, ...(arr.length ? { travelOff: arr } : { travelOff: [] }) };
        scheduleSave(updated);
        return updated;
      });
    },
    [date, scheduleSave, offForDay]
  );

  // setStatus records (or clears) a non-routine day: cross-training or a skip,
  // with its type chips and optional note. It persists immediately via the same
  // local-first save path as logging, so it queues offline and updates the
  // streak dots. Passing null clears the status (keeping any routine work).
  const setStatus = useCallback(
    (status: DayStatus | null, tags: string[], note: string) => {
      // A sport day does the Stretch routine instead of the rotation, so switch
      // the selected day to Stretch (if one is set up). Clearing a sport day
      // returns to the rotation default. The override mirrors day.workoutDay so
      // the switcher and the rendered exercises stay in sync.
      const isStretch = (wd?: string | null) => !!wd && stretchLabels.has(wd);
      setOverride((ov) => {
        if (status === "cross" && defaultStretchDay) return defaultStretchDay;
        if (!status && isStretch(ov)) return rotationDefault ?? null;
        return ov;
      });
      setDay((prev) => {
        const base = prev ?? { date, exercises: {} };
        const next: DayLog = { ...base, date };
        if (status) {
          next.status = status;
          next.statusTags = tags;
          next.statusNote = note || undefined;
          if (status === "cross" && defaultStretchDay) next.workoutDay = defaultStretchDay;
        } else {
          delete next.status;
          delete next.statusTags;
          delete next.statusNote;
          if (isStretch(base.workoutDay)) next.workoutDay = rotationDefault;
        }
        scheduleSave(next);
        return next;
      });
      // Surface newly-typed types in the sheet immediately (they also resurface
      // from history on the next load).
      if (status === "skipped" && tags.length) setKnownSkip((k) => [...new Set([...k, ...tags])]);
    },
    [date, scheduleSave, defaultStretchDay, rotationDefault, stretchLabels]
  );

  // logSet marks the next incomplete set of ex as done with the given amount
  // (reps, or seconds/minutes held) and its timed duration in seconds. Used by
  // the exercise-bound timer to store a set directly. No-op once complete.
  const logSet = useCallback(
    (ex: Exercise, amount: number, seconds = 0) =>
      update(ex, (l) => {
        const i = l.sets.findIndex((s) => !s.completed);
        if (i < 0) return l;
        const sets = l.sets.map((s, k) => (k === i ? { completed: true, actualAmount: amount, seconds } : s));
        return { ...l, sets };
      }),
    [update]
  );

  // toggleSet ticks one set on or off from the list or the log sheet. Ticking a
  // set today also moves the session clock into rest and starts the countdown,
  // unless the stopwatch is busy timing a different exercise.
  const toggleSet = useCallback(
    (ex: Exercise, i: number) => {
      const before = logFor(ex);
      const completing = !before.sets[i].completed;
      // A set that was never filled in (0) is ticked as done to plan.
      const tick = (s: SetEntry) =>
        ({ ...s, completed: !s.completed, actualAmount: completing ? s.actualAmount || before.plannedAmount : s.actualAmount });
      update(ex, (l) => ({ ...l, sets: l.sets.map((s, k) => (k === i ? tick(s) : s)) }));
      if (!completing) return;
      const exDone = before.sets.every((s, k) => k === i || s.completed);
      if (exDone) setJustDone(ex.id);
      if (date !== today) return;
      const timer = setClock.get(date);
      if (timer.running && timer.exerciseId !== ex.id) return;
      const next = exercises.find((e) => e.id !== ex.id && logFor(e).sets.some((s) => !s.completed));
      setClock.select(date, ex.id);
      setClock.logged(date, exDone && !next ? 0 : ex.restSeconds);
      workoutClock.stopTraining(date);
      if (exDone && next) setClock.select(date, next.id);
    },
    [date, exercises, logFor, update]
  );
  useEffect(() => {
    if (!justDone) return;
    const t = setTimeout(() => setJustDone(null), FOLD_MS);
    return () => clearTimeout(t);
  }, [justDone]);

  const orderedSlots = useMemo(() => {
    const seen: string[] = [];
    for (const e of exercises) if (!seen.includes(e.timeSlot)) seen.push(e.timeSlot);
    return seen;
  }, [exercises]);

  const dayAvg = useMemo(() => dayCompletion(exercises, day ?? undefined), [exercises, day]);
  const streak = computeStreak(workoutDates, today);
  const loads = exercises.map((e) => exerciseCompletion(logFor(e)));
  const doneCount = loads.filter((v) => v >= 1).length;
  const allLogged = exercises.length > 0 && exercises.every((e) => logFor(e).sets.every((s) => s.completed));
  const hdr = dayHeader(date);
  const hue = legacy ? "none" : labelHue(selectedDay, routineExercises, colors);
  const title = selectedDay ? shortDay(selectedDay) : "Full routine";
  const savingLabel = syncLabel(saving, sync);
  const sheetEx = exercises.find((e) => e.id === sheetFor) ?? null;
  // The per-exercise travel control shown in the open log sheet: offered only
  // while the day is in travel mode and this exercise has a travel replacement.
  const sheetBase = dayExercises.find((e) => e.id === sheetFor) ?? null;
  const sheetTravel = useTravel && sheetBase?.travel?.name
    ? {
        isTravel: travelFor(sheetBase.id),
        normalName: sheetBase.name,
        travelName: sheetBase.travel.name,
        onToggle: () => toggleExerciseTravel(sheetBase.id),
      }
    : undefined;
  const scheduledVersion = useMemo(() => {
    const id = effectiveVersionId(schedule, date);
    return id ? versions.find((v) => v.id === id) : undefined;
  }, [schedule, versions, date]);
  const scheduledLabel = scheduledVersion
    ? (scheduledVersion.note?.trim() || dayHeader(scheduledVersion.createdAt.slice(0, 10)).label)
    : "";

  // Up top while travelling, since it changes what the list shows; otherwise it
  // waits below the exercises.
  const travelBar = travelCount > 0 && (
    <label className={`strip travel-bar ${useTravel ? "on" : "low"}`}>
      <span className="strip-txt">
        <b>Travel mode</b>
        <span>
          {!useTravel
            ? `${travelCount} exercise${travelCount === 1 ? " has" : "s have"} a travel version`
            : swappedCount === travelCount
              ? `${travelCount} exercise${travelCount === 1 ? "" : "s"} on the travel version`
              : `${swappedCount} of ${travelCount} on the travel version`}
        </span>
      </span>
      <span className="tb-switch" aria-hidden><span className="tb-knob" /></span>
      <input
        type="checkbox"
        className="tb-input"
        checked={useTravel}
        onChange={(e) => chooseTravel(e.target.checked)}
        aria-label="Travel mode"
      />
    </label>
  );
  const openStatus = (s: DayStatus) => { setSheetStatus(s); setStatusOpen(true); };

  // The sports to log with one tap: all of them when they fit, else the three
  // done most lately, with the rest behind More.
  const { sports, ready: sportsReady } = useSports();
  const mySports = activeSports(sports);
  const quick = useMemo(() => {
    if (mySports.length <= 4) return mySports;
    const n = countDays([...logs.values()].filter((l) => l.date >= RECENT_FROM), sports);
    const times = (name: string) => n.get(name) ?? 0;
    return [...mySports].sort((a, b) => times(b.name) - times(a.name)).slice(0, 3);
  }, [sports, logs]);
  const pickSport = (name: string) => { setMoreSports(false); setStatus("cross", [name], ""); };
  const played = day ? daySports(day, sports) : [];

  // Right under the title until something is logged; below the list once the
  // routine is under way, for a session cut short.
  const otherDay = day && !day.status && (
    <div className={`other${dayLogged ? " low" : ""}`}>
      <SportPicker sports={quick} onPick={pickSport}>
        {mySports.length > quick.length && (
          <button type="button" onClick={() => setMoreSports(true)} aria-label="More sports">
            <i className="plate plain num">+{mySports.length - quick.length}</i><span>More</span>
          </button>
        )}
        {sportsReady && mySports.length === 0 && (
          <button type="button" onClick={() => setAddingSport(true)}><i className="plate plain"><IconPlus /></i><span>Add sport</span></button>
        )}
        <button type="button" className="hue-none" onClick={() => openStatus("skipped")}><i className="plate skip" /><span>Didn't train</span></button>
      </SportPicker>
    </div>
  );

  return (
    <div className="screen-body">
      <div className="today-head">
        <button className="step" onClick={() => setDate(addDaysISO(date, -7))} aria-label="Previous week"><IconChevron className="left" /></button>
        <label className="date-jump">
          <b>{date === today ? "Today" : `${hdr.dow[0]}${hdr.dow.slice(1).toLowerCase()}`}, {hdr.label}</b>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            aria-label="Jump to a date"
          />
        </label>
        <button className="step" onClick={() => setDate(addDaysISO(date, 7) > today ? today : addDaysISO(date, 7))} disabled={week[6] >= today} aria-label="Next week"><IconChevron className="right" /></button>
        <span className="sync" aria-live="polite">{savingLabel}</span>
        {date !== today && <button className="link" onClick={() => setDate(today)}>Today</button>}
        <button className="avatar" title="Account" aria-label="Account" onClick={() => setProfileOpen(true)}>{(email.trim()[0] || "?").toUpperCase()}</button>
      </div>

      <div className="week">
        {week.map((d, i) => {
          const log = d === date ? day ?? logs.get(d) : logs.get(d);
          const routine = log ? activeRoutineForDay(log, schedule, versions, liveExercises) : [];
          const trained = !!log && dayMoved(log);
          const done = log ? (log.status === "cross" ? 1 : dayCompletion(routine, log)) : 0;
          const parts = trained ? logParts(log, routine, colors, sports) : [];
          const hues = trained ? parts.map((p) => p.hue) : [d === date ? hue : "none" as const];
          return (
            <div key={d} className={`week-day${d === date ? " on" : ""}`}>
              <span aria-hidden>{WEEKDAYS[i]}</span>
              <DayDot
                date={d} hues={hues} fraction={done} trained={trained}
                today={d === today} selected={d === date} disabled={d > today}
                label={`${dayHeader(d).label}, ${trained ? `${parts.map((p) => p.name).join(" and ")}, ${formatPercent(done)}` : log?.status === "skipped" ? "skipped" : "nothing logged"}`}
                onClick={() => setDate(d)}
              />
            </div>
          );
        })}
      </div>

      <section className={`hero hue-${hue}`}>
        {!legacy && orderedDays.length > 0 ? (
          <label className={`hero-title ${title.length > 14 ? "xs" : title.length > 8 ? "sm" : ""}`}>
            <h1>{title}</h1>{orderedDays.length > 1 && <IconChevron />}
            <select value={selectedDay ?? ""} onChange={(e) => chooseDay(e.target.value)} aria-label="Workout day">
              {orderedDays.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        ) : (
          <div className={`hero-title ${exercises.length ? "sm" : ""}`}><h1>{exercises.length ? title : "Workout"}</h1></div>
        )}
        <Barbell loads={loads} label={`${doneCount} of ${exercises.length} exercises done, ${formatPercent(dayAvg)} of the reps`} />
        <div className="hero-foot">
          <span>
            {doneCount === 0 && dayAvg === 0
              ? `${exercises.length} exercise${exercises.length === 1 ? "" : "s"} to load`
              : doneCount === exercises.length ? "Bar loaded" : `${doneCount} of ${exercises.length} exercises on the bar`}
          </span>
          {streak > 0 && <span title="Consecutive days you worked out: routine, or a sport and stretch"><span className="num">{streak}</span>-day streak</span>}
        </div>
      </section>

      {!dayLogged && otherDay}
      {useTravel && travelBar}

      {day?.status && (
        <button className={`strip${day.status === "cross" ? ` sport hue-${played[0]?.hue ?? "none"}` : ""}`} onClick={() => openStatus(day.status!)} aria-label="Change what happened">
          <span className="strip-txt">
            <b>{day.status === "cross" ? played.map((p) => p.name).join(", ") || "Another sport" : "Didn't train"}</b>
            <span>
              {[
                day.status === "skipped" ? (day.statusTags ?? []).join(", ") : "",
                day.statusNote,
              ].filter(Boolean).join(": ") || (day.status === "skipped" ? "No reason set" : stretchDayList.length ? "Stretches below are optional" : "Logged")}
            </span>
          </span>
          <span className="link">Change</span>
        </button>
      )}
      {day?.status === "cross" && stretchDayList.length === 0 && (
        <p className="hint">
          To check off your stretches on sport days, go to Plan, tap Edit, open a workout day's menu and mark it as a stretch day.
        </p>
      )}

      {error && <p className="error">{error}</p>}
      {!day && !error && <p className="empty">Loading…</p>}
      {day && exercises.length === 0 && <p className="empty">No active exercises yet. Add some in the Plan tab.</p>}

      {day && orderedSlots.map((slot) => (
        <div key={slot}>
          {orderedSlots.length > 1 && <h2 className="slot">{slot || "Other"}</h2>}
          {exercises.filter((e) => e.timeSlot === slot).map((ex) => (
            <ExerciseRow
              key={ex.id}
              exercise={ex}
              log={logFor(ex)}
              folded={ex.id !== justDone && logFor(ex).sets.every((s) => s.completed)}
              travel={travelFor(ex.id) && !!ex.travel?.name}
              onOpen={() => setSheetFor(ex.id)}
              onToggle={(i) => toggleSet(ex, i)}
            />
          ))}
        </div>
      ))}

      {dayLogged && !allLogged && otherDay}

      {day && !useTravel && travelBar}

      {scheduledVersion && <p className="hint">Plan in effect on this date: {scheduledLabel}</p>}

      <div className={date === today ? "scroll-pad bar" : "scroll-pad"} />

      {date === today && day && exercises.length > 0 && (
        <>
          <WorkoutChimes date={today} exercises={exercises} logFor={logFor} />
          <WorkoutBar date={today} allDone={allLogged} anyDone={dayAvg > 0} onOpen={() => setTraining(true)} />
          {training && (
            <WorkoutMode
              date={today} hue={hue} exercises={exercises} logFor={logFor} onLogSet={logSet}
              onClose={() => setTraining(false)}
              externalTrainingMs={externalTime.trainingMs} externalRestMs={externalTime.restMs}
            />
          )}
        </>
      )}

      {sheetEx && (
        <LogSheet
          exercise={sheetEx}
          log={logFor(sheetEx)}
          travel={sheetTravel}
          onChange={(m) => update(sheetEx, m)}
          onToggle={(i) => toggleSet(sheetEx, i)}
          onClose={() => setSheetFor(null)}
        />
      )}

      {statusOpen && (
        <StatusSheet
          date={date}
          initialStatus={sheetStatus}
          current={{ status: day?.status, statusTags: day?.statusTags, statusNote: day?.statusNote }}
          sports={sports}
          knownSkip={knownSkip}
          onSave={(s, t, n) => setStatus(s, t, n)}
          onClear={() => setStatus(null, [], "")}
          onClose={() => setStatusOpen(false)}
        />
      )}

      {moreSports && (
        <>
          <div className="sheet-backdrop" onClick={() => setMoreSports(false)} />
          <div className="sheet" role="dialog" aria-label="Which sport?">
            <div className="sheet-grabber" />
            <div className="sheet-head"><div className="sheet-title">Which sport?</div></div>
            <SportPicker sports={mySports} onPick={pickSport} />
            <p className="hint">Add, rename or remove sports in Plan.</p>
          </div>
        </>
      )}
      {addingSport && <SportEditor sport={null} sports={sports} counts={new Map()} onClose={() => setAddingSport(false)} />}

      {profileOpen && (
        <ProfileMenu
          email={email}
          onClose={() => setProfileOpen(false)}
          onSignOut={() => { setProfileOpen(false); setSigningOut(true); }}
        />
      )}

      {signingOut && (
        <ConfirmDialog
          title="Sign out?"
          message="You'll need to sign in with Google again to track your workouts."
          confirmLabel="Sign out"
          danger
          onConfirm={() => api.logout().then(() => location.reload())}
          onCancel={() => setSigningOut(false)}
        />
      )}
    </div>
  );
}

const amountOf = (ex: Exercise, n: number) => `${n}${ex.unit === "reps" ? "" : ex.unit === "seconds" ? "s" : " min"}`;

// ExerciseRow is one exercise in the day's list. Its sets are buttons: a tap logs
// one as planned. The name opens the sheet for changing reps. Once every set is
// ticked the row folds to a single line.
function ExerciseRow({
  exercise, log, folded, travel, onOpen, onToggle,
}: {
  exercise: Exercise; log: ExerciseLog; folded: boolean; travel?: boolean;
  onOpen: () => void; onToggle: (i: number) => void;
}) {
  const plan = `${exercise.plannedSets} × ${amountOf(exercise, exercise.plannedAmount)}`;
  const notes = [exercise.note, travel ? "travel version" : ""].filter(Boolean).join(", ");
  if (folded) {
    const pct = exerciseCompletion(log);
    return (
      <button className="ex folded" onClick={onOpen}>
        <b>{exercise.name}</b>
        {pct >= 1
          ? <span className="ok"><IconCheck /><span className="num">{plan}</span></span>
          : <span className="num">{formatPercent(pct)} of {plan}</span>}
      </button>
    );
  }
  return (
    <div className="ex">
      <button className="ex-top" onClick={onOpen} aria-label={`${exercise.name}, change sets`}>
        <span><b>{exercise.name}</b>{notes && <small>{notes}</small>}</span>
        <span>{plan}{exercise.perSide ? " each side" : ""}{exercise.restSeconds > 0 ? `, ${exercise.restSeconds}s rest` : ""}</span>
      </button>
      <div className="sets">
        {log.sets.map((s, i) => {
          const { side, label } = setMeta(i, exercise.perSide);
          const amount = s.completed ? s.actualAmount : s.actualAmount || exercise.plannedAmount;
          const part = s.completed && s.actualAmount < exercise.plannedAmount;
          return (
            <button
              key={i}
              className={`set num${s.completed ? " done" : ""}${part ? " part" : ""}`}
              onClick={() => onToggle(i)}
              aria-pressed={s.completed}
              aria-label={`${exercise.name}, ${label}, ${amountOf(exercise, amount)}`}
            >
              {s.completed && !part && <IconCheck />}
              {side ? (s.completed && part ? `${side} ${s.actualAmount}` : side) : amountOf(exercise, amount)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

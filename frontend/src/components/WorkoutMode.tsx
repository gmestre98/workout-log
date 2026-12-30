import { useEffect, useRef, useState } from "react";
import type { Exercise, ExerciseLog } from "../types";
import type { Hue } from "../dayColors";
import { setClock, useSetClock, useWorkoutClock, workoutClock } from "../timer";
import { exerciseCompletion, formatDuration, setMeta, unitLabel } from "../format";
import { playRestDone, playSetDone } from "../sound";
import { Barbell } from "./Barbell";
import { ConfirmDialog } from "./Modal";
import { IconChevron } from "./icons";

const EXTRA_REST = 15;

const targetMsOf = (ex: Exercise) =>
  ex.unit === "reps" ? 0 : ex.plannedAmount * (ex.unit === "minutes" ? 60000 : 1000);

// trackedExercise is the one the timers are on: the picked exercise while it is
// still part of the day, else the first unfinished one.
function trackedExercise(exercises: Exercise[], id: string | null, logFor: (ex: Exercise) => ExerciseLog) {
  return exercises.find((e) => e.id === id)
    ?? exercises.find((e) => exerciseCompletion(logFor(e)) < 1)
    ?? exercises[0];
}

const isOpen = (log: ExerciseLog) => log.sets.some((s) => !s.completed);

// WorkoutChimes plays the target-reached and rest-over sounds. It renders
// nothing and stays mounted with Today, so the sounds fire whether or not
// workout mode is open.
export function WorkoutChimes({
  date, exercises, logFor,
}: { date: string; exercises: Exercise[]; logFor: (ex: Exercise) => ExerciseLog }) {
  const { state: set, elapsedMs, restLeft } = useSetClock(date);
  const tracked = trackedExercise(exercises, set.exerciseId, logFor);
  const target = tracked ? targetMsOf(tracked) : 0;

  // Chime once when a timed set first reaches its target duration.
  useEffect(() => {
    if (!set.running || set.beeped || target <= 0 || elapsedMs < target) return;
    setClock.markBeeped(date);
    playSetDone();
  }, [elapsedMs, set.running, set.beeped, target, date]);

  // Chime when the rest countdown reaches zero on its own (not when it had
  // already expired during a reload), then clear it.
  const prevRest = useRef(restLeft);
  useEffect(() => {
    if (restLeft === 0) {
      if (prevRest.current !== null && prevRest.current > 0) playRestDone();
      setClock.clearRest(date);
    }
    prevRest.current = restLeft;
  }, [restLeft, date]);

  return null;
}

// WorkoutBar is the one big button at the bottom of Today. Its label tracks the
// session, so a running rest or workout is visible without opening the mode.
export function WorkoutBar({
  date, allDone, anyDone, onOpen,
}: { date: string; allDone: boolean; anyDone: boolean; onOpen: () => void }) {
  const session = useWorkoutClock(date);
  const { restLeft } = useSetClock(date);
  const active = session.training || session.resting;
  if (allDone && !active) return null;
  const label = allDone
    ? "Finish workout"
    : session.paused ? "Resume workout"
      : session.started || anyDone ? "Continue workout" : "Start workout";
  const aside = restLeft ? `Rest ${formatDuration(restLeft * 1000)}` : active ? formatDuration(session.totalMs) : "";
  const open = () => {
    if (!active) workoutClock.startWorkout(date);
    onOpen();
  };
  return (
    <div className="workbar">
      <button className="btn primary block tall" onClick={open}>
        {label}{aside && <span className="aside num">{aside}</span>}
      </button>
    </div>
  );
}

// WorkoutMode is the full-screen view for training: one set at a time, readable
// from the floor, with one obvious button. All timer state lives in ../timer, so
// closing it (or reloading) never stops the workout.
export function WorkoutMode({
  date, hue, exercises, logFor, onLogSet, onClose, externalTrainingMs = 0, externalRestMs = 0,
}: {
  date: string;
  hue: Hue;
  exercises: Exercise[];
  logFor: (ex: Exercise) => ExerciseLog;
  onLogSet: (ex: Exercise, amount: number, seconds: number) => void;
  onClose: () => void;
  // Workout time recorded on other devices (e.g. the watch) for this day.
  externalTrainingMs?: number;
  externalRestMs?: number;
}) {
  const session = useWorkoutClock(date);
  const { state: set, elapsedMs, restLeft } = useSetClock(date);
  const [timesOpen, setTimesOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const trainingMs = session.trainingMs + externalTrainingMs;
  const restMs = session.restMs + externalRestMs;
  const totalMs = trainingMs + restMs;

  const selected = trackedExercise(exercises, set.exerciseId, logFor);
  if (!selected) return null;

  const log = logFor(selected);
  const exerciseDone = !isOpen(log);
  const everythingDone = exercises.every((e) => !isOpen(logFor(e)));
  const doneSets = log.sets.filter((s) => s.completed).length;
  const nextIdx = Math.max(0, log.sets.findIndex((s) => !s.completed));
  const meta = setMeta(nextIdx, selected.perSide);
  const rounds = selected.perSide ? Math.ceil(log.sets.length / 2) : log.sets.length;
  const setLine = `Set ${selected.perSide ? Math.floor(nextIdx / 2) + 1 : nextIdx + 1} of ${rounds}${meta.side ? `, ${meta.side === "L" ? "left" : "right"} side` : ""}`;

  const timed = selected.unit !== "reps";
  const target = targetMsOf(selected);
  const reached = timed && elapsedMs >= target;
  const reps = set.reps ?? selected.plannedAmount;
  const begun = set.running || elapsedMs > 0;

  // What comes after the set on screen: the next set of this exercise is implied,
  // so this names the next unfinished exercise.
  const upNext = exercises.find((e) => e.id !== selected.id && isOpen(logFor(e)));

  const startSet = () => {
    setClock.select(date, selected.id); // pin the tracked exercise (no-op if same)
    setClock.start(date);
    workoutClock.startTraining(date); // training time accrues; resumes if paused
  };
  const pauseSet = () => {
    setClock.pause(date);
    workoutClock.stopTraining(date);
  };
  const stopWorkout = () => {
    setClock.pauseWorkout(date);
    workoutClock.pauseWorkout(date);
  };

  const logSet = () => {
    if (exerciseDone) return;
    const secs = Math.round(elapsedMs / 1000);
    let amount = reps;
    // A timed set logged without the stopwatch is taken as done to plan.
    if (timed) {
      amount = elapsedMs === 0 ? selected.plannedAmount
        : selected.unit === "minutes" ? Math.max(1, Math.round(secs / 60)) : secs;
    }
    onLogSet(selected, amount, secs);
    const last = doneSets + 1 >= log.sets.length;
    setClock.select(date, selected.id);
    // Rest before the next set, or before the next exercise when there is one.
    setClock.logged(date, last && !upNext ? 0 : selected.restSeconds);
    workoutClock.stopTraining(date);
    if (last && upNext) setClock.select(date, upNext.id);
  };

  const top = (
    <div className="wm-top">
      <button onClick={onClose}>Close</button>
      <button onClick={() => setTimesOpen(true)} aria-label="Workout times">
        {session.paused ? "Stopped" : "Workout"} <span className="num">{formatDuration(totalMs)}</span>
      </button>
    </div>
  );

  const picker = (
    <label className="wm-title">
      <span>{selected.name}</span><IconChevron />
      <select value={selected.id} onChange={(e) => { pauseIfRunning(); setClock.select(date, e.target.value); }} aria-label="Exercise">
        {exercises.map((e) => {
          const l = logFor(e);
          return <option key={e.id} value={e.id}>{e.name} ({l.sets.filter((s) => s.completed).length}/{l.sets.length})</option>;
        })}
      </select>
    </label>
  );
  // Switching exercise drops the running stopwatch, so stop counting it as
  // training time too.
  function pauseIfRunning() { if (set.running) workoutClock.stopTraining(date); }

  const overlays = (
    <>
      {timesOpen && (
        <>
          <div className="sheet-backdrop" onClick={() => setTimesOpen(false)} />
          <div className="sheet" role="dialog" aria-label="Workout times">
            <div className="sheet-grabber" />
            <div className="sheet-title">Workout time</div>
            <div className="figs">
              <div><b className="num">{formatDuration(totalMs)}</b><span>Total</span></div>
              <div><b className="num">{formatDuration(trainingMs)}</b><span>Work</span></div>
              <div><b className="num">{formatDuration(restMs)}</b><span>Rest</span></div>
            </div>
            <div className="btn-stack">
              {session.paused || !session.started ? (
                <button className="btn primary block" onClick={() => { workoutClock.startWorkout(date); setTimesOpen(false); }}>
                  {session.paused ? "Resume workout" : "Start workout"}
                </button>
              ) : (
                <button className="btn primary block" onClick={() => { stopWorkout(); setTimesOpen(false); onClose(); }}>Stop workout</button>
              )}
              <button className="btn block" onClick={() => { setTimesOpen(false); setConfirmReset(true); }} disabled={!session.started && elapsedMs === 0}>
                Reset timers
              </button>
            </div>
          </div>
        </>
      )}
      {confirmReset && (
        <ConfirmDialog
          title="Reset timers?"
          message="This clears today's workout, work and rest times and the current set timer. Your logged sets are not affected."
          confirmLabel="Reset"
          danger
          onConfirm={() => { setClock.reset(date); workoutClock.reset(date); setConfirmReset(false); }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </>
  );

  if (everythingDone) {
    return (
      <div className={`wm hue-${hue}`} role="dialog" aria-label="Workout done">
        <div className="wm-main">
          {top}
          <div className="wm-fill">
            <Barbell loads={exercises.map(() => 1)} />
            <div className="wm-done">Bar loaded.</div>
            <p>{exercises.length} exercise{exercises.length === 1 ? "" : "s"} done, <span className="num">{formatDuration(trainingMs)}</span> of work</p>
          </div>
          <button className="btn onday tall block" onClick={() => { stopWorkout(); onClose(); }}>Finish workout</button>
        </div>
        {overlays}
      </div>
    );
  }

  if (restLeft !== null && restLeft > 0) {
    const total = Math.max(set.restTotalMs / 1000, restLeft);
    const drained = `${(1 - restLeft / total) * 100}%`;
    const face = (
      <>
        <div className="wm-title plain">Rest</div>
        <p className="wm-sub">Next: {selected.name}, {setLine.toLowerCase()}</p>
        <div className="wm-fill"><div className="wm-num rest num">{formatDuration(restLeft * 1000)}</div></div>
      </>
    );
    return (
      <div className={`wm hue-${hue}`} role="dialog" aria-label="Resting">
        {/* The same face twice, one per background: the coloured copy is cut off
            from the top as the rest drains, so the text stays readable on both
            sides of the line. */}
        <div className="wm-rest">
          <div className="wm-face drained" aria-hidden>{face}</div>
          <div className="wm-face full" style={{ clipPath: `inset(${drained} 0 0 0)` }}>{face}</div>
          {top}
        </div>
        <div className="wm-foot two">
          <button className="btn tall" onClick={() => setClock.addRest(date, EXTRA_REST)}>+{EXTRA_REST} s</button>
          <button className="btn primary tall" onClick={startSet}>Start next set</button>
        </div>
        {overlays}
      </div>
    );
  }

  const big = timed ? (begun ? formatDuration(elapsedMs) : String(selected.plannedAmount)) : String(reps);
  const under = timed
    ? begun
      ? reached ? "Target reached" : `Target ${selected.plannedAmount} ${unitLabel(selected.unit)}`
      : selected.unit === "minutes" ? "minutes" : "seconds"
    : begun ? <>reps, set {set.running ? "running" : "paused"} <span className="num">{formatDuration(elapsedMs)}</span></> : "reps";

  return (
    <div className={`wm hue-${hue}`} role="dialog" aria-label={`Workout: ${selected.name}`}>
      <div className="wm-main">
        {top}
        {picker}
        <p className="wm-sub">{exerciseDone ? "All sets done" : setLine}{selected.note ? `, ${selected.note}` : ""}</p>
        <div className="wm-fill">
          <div className="wm-dial">
            {!timed && <button className="round" onClick={() => setClock.setReps(date, Math.max(0, reps - 1))} aria-label="Fewer reps">−</button>}
            <div className={`wm-num num ${big.length > 4 ? "xlong" : big.length > 2 ? "long" : ""}`}>{big}</div>
            {!timed && <button className="round" onClick={() => setClock.setReps(date, reps + 1)} aria-label="More reps">+</button>}
          </div>
          <p>{under}</p>
        </div>
        {exerciseDone ? (
          <button className="btn onday tall block" onClick={() => upNext && setClock.select(date, upNext.id)}>
            Go to {upNext?.name}
          </button>
        ) : set.running ? (
          <div className="wm-btns">
            <button className="btn ghostday tall" onClick={pauseSet}>Pause</button>
            <button className="btn onday tall" onClick={logSet}>Log set</button>
          </div>
        ) : (
          <div className="wm-btns">
            <button className="btn ghostday tall" onClick={logSet}>Log set</button>
            <button className="btn onday tall" onClick={startSet}>{begun ? "Resume set" : "Start set"}</button>
          </div>
        )}
      </div>
      <div className="wm-foot next">
        <div><span>Next</span><b>{upNext ? upNext.name : "Last exercise"}</b></div>
        {upNext && <span className="num">{upNext.plannedSets} × {upNext.plannedAmount}{upNext.unit === "reps" ? "" : upNext.unit === "seconds" ? "s" : " min"}</span>}
      </div>
      {overlays}
    </div>
  );
}

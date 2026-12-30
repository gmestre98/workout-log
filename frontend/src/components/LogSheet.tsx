import type { Exercise, ExerciseLog } from "../types";
import { exerciseCompletion, formatDuration, formatPercent, setAllSets, setMeta, unitLabel } from "../format";
import { IconCheck } from "./icons";

// LogSheet is the detail view of one exercise on one day: tick sets, adjust what
// was actually done, or mark everything at once (handy for backfilling).
export function LogSheet({
  exercise,
  log,
  travel,
  onChange,
  onToggle,
  onClose,
}: {
  exercise: Exercise;
  log: ExerciseLog;
  // When set, this exercise has a travel replacement and the day is in travel
  // mode, so the sheet offers a switch between its normal and travel version.
  travel?: { isTravel: boolean; normalName: string; travelName: string; onToggle: () => void };
  onChange: (mutate: (log: ExerciseLog) => ExerciseLog) => void;
  // Ticks a set on or off (also drives the session clock and rest countdown).
  onToggle: (i: number) => void;
  onClose: () => void;
}) {
  const suffix = unitLabel(exercise.unit);
  const allDone = log.sets.length > 0 && log.sets.every((s) => s.completed);
  const toggleAll = () => onChange((l) => setAllSets(l, !allDone));

  const bump = (i: number, delta: number) =>
    onChange((l) => {
      const sets = l.sets.map((s, idx) =>
        idx === i ? { ...s, actualAmount: Math.max(0, s.actualAmount + delta) } : s
      );
      return { ...l, sets };
    });

  const info = [exercise.muscleGroup, exercise.restSeconds > 0 ? `${exercise.restSeconds}s rest` : "", exercise.note].filter(Boolean).join(", ");

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={`Log ${exercise.name}`}>
        <div className="sheet-grabber" />
        <div className="sheet-head">
          <div>
            <div className="sheet-title">{exercise.name}</div>
            <p>{info}</p>
          </div>
          <b className="num">{formatPercent(exerciseCompletion(log))}</b>
        </div>

        {travel && (
          <div className="segmented" role="group" aria-label="Exercise version">
            <button type="button" className={`seg ${travel.isTravel ? "active" : ""}`} aria-pressed={travel.isTravel} onClick={() => { if (!travel.isTravel) travel.onToggle(); }}>
              Travel version
            </button>
            <button type="button" className={`seg ${!travel.isTravel ? "active" : ""}`} aria-pressed={!travel.isTravel} onClick={() => { if (travel.isTravel) travel.onToggle(); }}>
              Normal
            </button>
          </div>
        )}

        <div className="setrows">
          {log.sets.map((s, i) => {
            const meta = setMeta(i, exercise.perSide);
            return (
              <div key={i} className={`setrow ${s.completed ? "done" : ""}`}>
                <button className="tick" onClick={() => onToggle(i)} aria-pressed={s.completed} aria-label={`Toggle ${meta.label}`}>
                  {s.completed && <IconCheck />}
                </button>
                <span className="lbl">
                  {meta.label}
                  {s.seconds ? <small className="num">{formatDuration(s.seconds * 1000)}</small> : null}
                </span>
                <div className="stepper">
                  <button onClick={() => bump(i, -1)} aria-label="Decrease">−</button>
                  <span className="num">{s.actualAmount}<small>{suffix}</small></span>
                  <button onClick={() => bump(i, 1)} aria-label="Increase">+</button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="btn-pair">
          <button className="btn tall" onClick={toggleAll}>{allDone ? "Clear all" : "Mark all done"}</button>
          <button className="btn primary tall" onClick={onClose}>Done</button>
        </div>
      </div>
    </>
  );
}

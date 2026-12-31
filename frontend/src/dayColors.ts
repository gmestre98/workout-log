import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { dayHasActivity, dayOf, orderedWorkoutDays, stretchDayLabels } from "./format";
import type { DayLog, Exercise } from "./types";

// Every workout day owns a colour that follows it through the whole app (Today,
// workout mode, calendar, charts, plan). Rotation days take the next free colour
// in ROTATION_HUES and keep it when the plan is reordered or the day renamed;
// stretch days are always sage and another sport is always sky. "none" is the neutral used for days
// that belong to no single workout day (logged before rotation existed).
export type Hue = "clay" | "denim" | "ochre" | "plum" | "lavender" | "sage" | "sky" | "none";
export const ROTATION_HUES: Hue[] = ["clay", "denim", "ochre", "plum", "lavender"];

// Day label → index into ROTATION_HUES. Persisted server-side so every device
// shows a day in the same colour; localStorage seeds the first paint.
export type HueMap = Record<string, number>;

// assignHues gives each rotation day a colour: existing choices are kept, new
// days (or a day clashing with an earlier one) take the first free colour. With
// more days than colours, the extra ones repeat. Returns the same object when
// nothing changed. Labels no longer in the plan are kept for past days.
export function assignHues(map: HueMap, days: string[]): HueMap {
  const n = ROTATION_HUES.length;
  const taken = new Set<number>();
  const pending: string[] = [];
  for (const d of days) {
    const i = map[d];
    if (i !== undefined && !taken.has(i)) taken.add(i);
    else pending.push(d);
  }
  const added: HueMap = {};
  for (const d of pending) {
    let i = 0;
    while (i < n && taken.has(i)) i++;
    if (i < n) taken.add(i);
    else i = map[d] ?? days.indexOf(d) % n;
    if (map[d] !== i) added[d] = i;
  }
  return Object.keys(added).length ? { ...map, ...added } : map;
}

const rotationOf = (exercises: Exercise[]) => {
  const stretch = stretchDayLabels(exercises);
  return orderedWorkoutDays(exercises).filter((d) => !stretch.has(d));
};

// labelHue is the colour of one workout day of a routine.
export function labelHue(label: string | undefined, routine: Exercise[], map: HueMap): Hue {
  if (!label) return "none";
  if (stretchDayLabels(routine).has(label)) return "sage";
  const i = map[label] ?? rotationOf(routine).indexOf(label);
  return i < 0 ? "none" : ROTATION_HUES[i % ROTATION_HUES.length];
}

// workoutHue is the colour of the routine done on a day. A label that is gone from the plan (the
// day was renamed since) is resolved through the exercises that were done.
function workoutHue(log: DayLog, routine: Exercise[], map: HueMap): Hue {
  if (!log.workoutDay) return "none";
  const direct = labelHue(log.workoutDay, routine, map);
  if (direct !== "none") return direct;
  const counts = new Map<string, number>();
  for (const e of routine) {
    if (log.exercises[e.id]?.sets.some((s) => s.completed)) counts.set(dayOf(e), (counts.get(dayOf(e)) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? labelHue(best[0], routine, map) : "none";
}

// logHues lists the colours of a logged day. A sport day is sky, and shares its
// circle with the stretches (or routine work) that were also ticked off that day.
export function logHues(log: DayLog, routine: Exercise[], map: HueMap): Hue[] {
  if (log.status !== "cross") return [workoutHue(log, routine, map)];
  const also = dayHasActivity(log) ? workoutHue(log, routine, map) : "none";
  return also === "none" ? ["sky"] : ["sky", also];
}

// hueClass styles an element in one colour, or split between two.
export const hueClass = ([a, b]: Hue[]) => `hue-${a}${b ? ` split with-${b}` : ""}`;

const KEY = "wl.dayColors";
const listeners = new Set<() => void>();
let current: HueMap = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as HueMap;
  } catch {
    return {};
  }
})();
let hydration: Promise<boolean> | null = null;

function publish(next: HueMap) {
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore quota/availability errors */
  }
  for (const l of listeners) l();
}

// hydrate loads the shared map once. A failed load is retried on the next call,
// and nothing is written back until one succeeds, so a device that is offline
// can't overwrite the shared colours with its own guess.
async function hydrate(): Promise<boolean> {
  hydration ??= (async () => {
    try {
      publish(await api.getDayColors());
      return true;
    } catch {
      return false;
    }
  })();
  const ok = await hydration;
  if (!ok) hydration = null;
  return ok;
}

const push = (map: HueMap) => void api.setDayColors(map).catch(() => {});

async function syncDays(days: string[]) {
  const shared = await hydrate();
  const next = assignHues(current, days);
  if (next === current) return;
  publish(next);
  if (shared) push(next);
}

// renameDayColor carries a day's colour over to its new name.
export async function renameDayColor(from: string, to: string) {
  if (current[from] === undefined) return;
  const shared = await hydrate();
  publish({ ...current, [to]: current[from] });
  if (shared) push(current);
}

// useDayColors returns the shared colour map, assigning colours to any new days
// of the given live routine.
export function useDayColors(live: Exercise[]): HueMap {
  const map = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => current,
    () => current
  );
  const sig = rotationOf(live).join("\n");
  useEffect(() => {
    if (sig) void syncDays(sig.split("\n"));
  }, [sig]);
  return map;
}

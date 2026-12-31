import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import type { Hue } from "./dayColors";
import { todayISO } from "./format";
import type { DayLog, Sport } from "./types";

// Other sports: a short list the user sets up in Plan, each with its own colour.
//
// Logged days are never rewritten. They keep the sport name they were saved with,
// and everything on screen looks that name up here. So a rename or a new colour
// shows on every past day at once, and removing a sport only takes it off the
// list to pick from.
export const SPORT_HUES: Hue[] = ["sky", "pink", "lime", "violet", "aqua", "brown", "magenta", "navy"];
export const MAX_SPORTS = SPORT_HUES.length;

const key = (name: string) => name.trim().toLowerCase();

// findSport looks a name up, current or earlier.
export function findSport(name: string, sports: Sport[]): Sport | undefined {
  const k = key(name);
  return sports.find((s) => key(s.name) === k || s.was?.some((w) => key(w) === k));
}

// daySports lists the sports of a day as they are called now. A name that is not
// in the list is shown as it was logged.
export function daySports(log: DayLog, sports: Sport[]): { name: string; hue: Hue }[] {
  const out: { name: string; hue: Hue }[] = [];
  for (const tag of log.status === "cross" ? log.statusTags ?? [] : []) {
    const s = findSport(tag, sports);
    const name = s?.name ?? tag;
    if (!out.some((o) => o.name === name)) out.push({ name, hue: (s?.color ?? "none") as Hue });
  }
  return out;
}

// countDays counts the logged days of each sport, by its current name.
export function countDays(days: DayLog[], sports: Sport[]): Map<string, number> {
  const n = new Map<string, number>();
  for (const d of days) for (const s of daySports(d, sports)) n.set(s.name, (n.get(s.name) ?? 0) + 1);
  return n;
}

// addFromHistory adds every sport found in the logs that the list doesn't know
// yet, as a past sport. Returns the same list when there is nothing to add.
export function addFromHistory(sports: Sport[], days: DayLog[]): Sport[] {
  const out = [...sports];
  for (const d of days) {
    for (const tag of d.status === "cross" ? d.statusTags ?? [] : []) {
      if (tag.trim() && !findSport(tag, out)) out.push({ name: tag.trim(), color: "none", active: false });
    }
  }
  return out.length === sports.length ? sports : out;
}

// firstList builds the list from the logs: the most logged sports go on it, each
// with a colour, and the rest become past sports.
export function firstList(days: DayLog[]): Sport[] {
  const all = addFromHistory([], days);
  const n = countDays(days, all);
  return all
    .sort((a, b) => (n.get(b.name) ?? 0) - (n.get(a.name) ?? 0))
    .map((s, i) => (i < MAX_SPORTS ? { ...s, active: true, color: SPORT_HUES[i] } : s));
}

export const activeSports = (sports: Sport[]) => sports.filter((s) => s.active);

// freeHue is the first colour no active sport has, preferring one that no past
// sport has either.
export function freeHue(sports: Sport[]): Hue {
  const free = SPORT_HUES.filter((h) => !sports.some((s) => s.active && s.color === h));
  return free.find((h) => !sports.some((s) => s.color === h)) ?? free[0] ?? "none";
}

// putSport saves the sport called `from` (null for a new one) with a name, colour
// and place on or off the list.
// - A changed name keeps the old one in `was`, so past days follow.
// - A name another sport already has combines the two.
// - An active sport given another active one's colour swaps with it, so colours
//   on the list stay unique.
export function putSport(sports: Sport[], from: string | null, next: { name: string; color: Hue; active: boolean }): Sport[] {
  const name = next.name.trim();
  const old = from === null ? undefined : findSport(from, sports);
  const twin = sports.find((s) => s !== old && key(s.name) === key(name));
  const was = [...(old ? [old.name, ...(old.was ?? [])] : []), ...(twin ? [twin.name, ...(twin.was ?? [])] : [])]
    .filter((w, i, all) => key(w) !== key(name) && all.findIndex((x) => key(x) === key(w)) === i);
  const saved: Sport = { name, color: next.color, active: next.active, ...(was.length ? { was } : {}) };
  const spare = old?.active && old.color !== next.color ? (old.color as Hue) : null;

  const place = old ?? twin;
  const out = sports
    .filter((s) => s === place || (s !== old && s !== twin))
    .map((s) => (s === place ? saved : s));
  if (!place) out.push(saved);
  if (!saved.active) return out;
  return out.map((s) =>
    s !== saved && s.active && s.color === saved.color ? { ...s, color: spare ?? freeHue(out) } : s
  );
}

// takeOff removes a sport from the list to pick from. One that was never logged
// is dropped entirely.
export function takeOff(sports: Sport[], name: string, logged: boolean): Sport[] {
  return logged ? sports.map((s) => (s.name === name ? { ...s, active: false } : s)) : sports.filter((s) => s.name !== name);
}

const KEY = "wl.sports";
const listeners = new Set<() => void>();
type State = { sports: Sport[]; ready: boolean }; // ready once the shared list is known
let state: State = (() => {
  try {
    const cached = JSON.parse(localStorage.getItem(KEY) ?? "null") as Sport[] | null;
    return { sports: cached ?? [], ready: !!cached };
  } catch {
    return { sports: [], ready: false };
  }
})();

function publish(sports: Sport[]) {
  state = { sports, ready: true };
  try {
    localStorage.setItem(KEY, JSON.stringify(sports));
  } catch {
    /* ignore quota/availability errors */
  }
  for (const l of listeners) l();
}

export const allDays = () => api.listDays("2000-01-01", todayISO());

// loadSports fetches the shared list. The very first time there is none, so it is
// built from everything logged so far.
let loading: Promise<void> | null = null;
export function loadSports(): Promise<void> {
  loading ??= (async () => {
    const { sports } = await api.getSports();
    if (sports) return publish(sports);
    const first = firstList(await allDays());
    await api.setSports(first);
    publish(first);
  })().finally(() => { loading = null; });
  return loading;
}

// saveSports stores a changed list; the screen only changes once it is saved.
export async function saveSports(next: Sport[]): Promise<void> {
  await api.setSports(next);
  publish(next);
}

export function useSports(): State {
  useEffect(() => {
    const load = () => void loadSports().catch(() => {});
    load();
    window.addEventListener("online", load);
    return () => window.removeEventListener("online", load);
  }, []);
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => state,
    () => state
  );
}

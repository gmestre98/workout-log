import { describe, it, expect } from "vitest";
import { addFromHistory, countDays, daySports, findSport, firstList, freeHue, MAX_SPORTS, putSport, SPORT_HUES, takeOff } from "./sports";
import type { DayLog, Sport } from "./types";

const day = (date: string, ...statusTags: string[]): DayLog => ({ date, exercises: {}, status: "cross", statusTags });
const names = (d: DayLog, s: Sport[]) => daySports(d, s).map((x) => x.name);
const list: Sport[] = [
  { name: "Climbing", color: "sky", active: true },
  { name: "Running", color: "pink", active: true },
  { name: "Tennis", color: "lime", active: false },
];

describe("first list", () => {
  it("puts the most logged sports on the list and keeps the rest as past sports", () => {
    const tags = Array.from({ length: 10 }, (_, i) => `Sport ${i}`);
    const days = tags.flatMap((t, i) => Array.from({ length: i + 1 }, (_, k) => day(`2026-0${(k % 9) + 1}-01`, t)));
    const first = firstList(days);
    expect(first).toHaveLength(10);
    expect(first.filter((s) => s.active)).toHaveLength(MAX_SPORTS);
    expect(first[0]).toMatchObject({ name: "Sport 9", active: true });
    expect(new Set(first.filter((s) => s.active).map((s) => s.color)).size).toBe(MAX_SPORTS);
    expect(first.filter((s) => !s.active).map((s) => s.name)).toEqual(["Sport 1", "Sport 0"]);
  });
  it("ignores reasons for skipped days", () => {
    expect(firstList([{ ...day("2026-01-01", "Tired"), status: "skipped" }])).toEqual([]);
  });
});

describe("history", () => {
  it("adds logged sports missing from the list, once, as past sports", () => {
    const next = addFromHistory(list, [day("2026-01-01", "Yoga", "running"), day("2026-01-02", "yoga")]);
    expect(next.slice(3)).toEqual([{ name: "Yoga", color: "none", active: false }]);
    expect(addFromHistory(next, [day("2026-01-01", "Yoga")])).toBe(next);
  });
  it("shows a renamed sport under its new name on past days, through several renames", () => {
    let s = putSport(list, "Tennis", { name: "Padel", color: "lime", active: false });
    s = putSport(s, "Padel", { name: "Racket sports", color: "lime", active: false });
    for (const old of ["Tennis", "Padel", "Racket sports"]) expect(names(day("2026-01-01", old), s)).toEqual(["Racket sports"]);
    // Going back to an earlier name works too.
    s = putSport(s, "Racket sports", { name: "Tennis", color: "lime", active: false });
    expect(names(day("2026-01-01", "Padel"), s)).toEqual(["Tennis"]);
  });
  it("keeps the name and colour of a removed sport", () => {
    const s = takeOff(list, "Climbing", true);
    expect(s[0].active).toBe(false);
    expect(daySports(day("2026-01-01", "Climbing"), s)).toEqual([{ name: "Climbing", hue: "sky" }]);
    expect(takeOff(list, "Climbing", false).map((x) => x.name)).toEqual(["Running", "Tennis"]);
  });
  it("combines two sports without losing either's days", () => {
    const s = putSport(list, "Tennis", { name: "running", color: "pink", active: true });
    expect(s.map((x) => x.name)).toEqual(["Climbing", "running"]);
    const days = [day("2026-01-01", "Tennis"), day("2026-01-02", "Running"), day("2026-01-03", "Tennis", "Running")];
    expect(countDays(days, s).get("running")).toBe(3);
  });
});

describe("colours", () => {
  it("swaps when a sport takes another one's colour", () => {
    const s = putSport(list, "Climbing", { name: "Climbing", color: "pink", active: true });
    expect(s.map((x) => x.color)).toEqual(["pink", "sky", "lime"]);
  });
  it("moves the other sport to a free colour when a new one takes its colour", () => {
    const s = putSport(list, null, { name: "Yoga", color: "sky", active: true });
    expect(findSport("Yoga", s)?.color).toBe("sky");
    const active = s.filter((x) => x.active).map((x) => x.color);
    expect(new Set(active).size).toBe(active.length);
  });
  it("never repeats a colour on a full list", () => {
    const full: Sport[] = SPORT_HUES.map((color, i) => ({ name: `S${i}`, color, active: true }));
    expect(new Set(putSport(full, "S0", { name: "S0", color: "navy", active: true }).map((x) => x.color)).size).toBe(MAX_SPORTS);
  });
  it("prefers a colour no past sport has", () => {
    expect(freeHue(list)).toBe("violet");
  });
});

import { describe, it, expect } from "vitest";
import { assignHues, hueProps, labelHue, logParts } from "./dayColors";
import type { DayLog, Exercise, Sport } from "./types";

const ex = (id: string, workoutDay: string, stretchDay = false): Exercise => ({
  id, workoutDay, stretchDay, timeSlot: "", name: id, plannedSets: 1, plannedAmount: 10, unit: "reps",
  note: "", restSeconds: 0, muscleGroup: "", equipment: "", sortOrder: 0, active: true, perSide: false,
});
const routine = [ex("a", "Push"), ex("b", "Pull"), ex("c", "Legs"), ex("s", "Mobility", true)];
const log = (over: Partial<DayLog>): DayLog => ({ date: "2026-09-01", exercises: {}, ...over });

describe("assignHues", () => {
  it("hands out colours in plan order", () => {
    expect(assignHues({}, ["Push", "Pull", "Legs"])).toEqual({ Push: 0, Pull: 1, Legs: 2 });
  });
  it("keeps a day's colour when the plan is reordered, and returns the same map", () => {
    const map = { Push: 0, Pull: 1, Legs: 2 };
    expect(assignHues(map, ["Legs", "Push", "Pull"])).toBe(map);
  });
  it("gives a new day the first free colour and remembers removed days", () => {
    expect(assignHues({ Push: 0, Pull: 1, Legs: 2 }, ["Push", "Legs", "Arms"])).toEqual({ Push: 0, Pull: 1, Legs: 2, Arms: 1 });
  });
  it("separates two live days that share a colour", () => {
    expect(assignHues({ Pull: 1, Arms: 1 }, ["Pull", "Arms"])).toEqual({ Pull: 1, Arms: 0 });
  });
  it("repeats colours past the fifth day and then stays put", () => {
    const days = ["a", "b", "c", "d", "e", "f"];
    const map = assignHues({}, days);
    expect(map.f).toBe(0);
    expect(assignHues(map, days)).toBe(map);
  });
});

describe("day hues", () => {
  const map = { Push: 0, Pull: 1, Legs: 2 };
  const sports: Sport[] = [{ name: "Climbing", color: "sky", active: true, was: ["Bouldering"] }, { name: "Running", color: "pink", active: false }];
  const logHues = (l: DayLog, r: Exercise[], m: Record<string, number>) => logParts(l, r, m, sports).map((p) => p.hue);
  it("colours rotation days from the map and stretch days sage", () => {
    expect(labelHue("Legs", routine, map)).toBe("ochre");
    expect(labelHue("Mobility", routine, map)).toBe("sage");
    expect(labelHue("Pull", routine, {})).toBe("denim"); // falls back to plan order
  });
  const did = (id: string) => ({
    [id]: { exerciseId: id, plannedSets: 1, plannedAmount: 10, unit: "reps" as const, sets: [{ completed: true, actualAmount: 10 }] },
  });
  it("gives a sport day its own colour, different from a stretch day", () => {
    expect(logHues(log({ status: "cross", statusTags: ["Climbing"], workoutDay: "Mobility" }), routine, map)).toEqual(["sky"]);
    expect(logHues(log({ workoutDay: "Mobility", exercises: did("s") }), routine, map)).toEqual(["sage"]);
  });
  it("shares the circle when a sport day also has stretches or routine work", () => {
    expect(logHues(log({ status: "cross", statusTags: ["Climbing"], workoutDay: "Mobility", exercises: did("s") }), routine, map)).toEqual(["sky", "sage"]);
    expect(logHues(log({ status: "cross", statusTags: ["Climbing"], workoutDay: "Push", exercises: did("a") }), routine, map)).toEqual(["sky", "clay"]);
  });
  it("follows renames, keeps removed sports, and shows every sport of a day", () => {
    const l = log({ status: "cross", statusTags: ["Bouldering", "Running", "Chess boxing"] });
    expect(logParts(l, routine, map, sports)).toEqual([
      { name: "Climbing", hue: "sky" }, { name: "Running", hue: "pink" }, { name: "Chess boxing", hue: "none" },
    ]);
  });
  it("bands several colours and keeps a single one plain", () => {
    expect(hueProps(["sky", "sky"])).toEqual({ className: "hue-sky" });
    expect(hueProps(["sky", "sage"]).className).toBe("hue-sky split");
  });
  it("leaves whole-routine days neutral", () => {
    expect(logHues(log({}), routine, map)).toEqual(["none"]);
  });
  it("finds a renamed day through the exercises that were done", () => {
    expect(logHues(log({ workoutDay: "Back day", exercises: did("b") }), routine, map)).toEqual(["denim"]);
  });
});

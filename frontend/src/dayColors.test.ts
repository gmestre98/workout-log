import { describe, it, expect } from "vitest";
import { assignHues, labelHue, logHue } from "./dayColors";
import type { DayLog, Exercise } from "./types";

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
  it("colours rotation days from the map and stretch days sage", () => {
    expect(labelHue("Legs", routine, map)).toBe("ochre");
    expect(labelHue("Mobility", routine, map)).toBe("sage");
    expect(labelHue("Pull", routine, {})).toBe("denim"); // falls back to plan order
  });
  it("colours sport days sage and whole-routine days neutral", () => {
    expect(logHue(log({ status: "cross", workoutDay: "Push" }), routine, map)).toBe("sage");
    expect(logHue(log({}), routine, map)).toBe("none");
  });
  it("finds a renamed day through the exercises that were done", () => {
    const done = { exerciseId: "b", plannedSets: 1, plannedAmount: 10, unit: "reps" as const, sets: [{ completed: true, actualAmount: 10 }] };
    expect(logHue(log({ workoutDay: "Back day", exercises: { b: done } }), routine, map)).toBe("denim");
  });
});

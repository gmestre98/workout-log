import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { api, UnauthorizedError } from "./api";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    api: {
      me: vi.fn(),
      logout: vi.fn().mockResolvedValue(undefined),
      listExercises: vi.fn().mockResolvedValue([]),
      getDay: vi.fn().mockResolvedValue({ date: "2026-07-21", exercises: {} }),
      listDays: vi.fn().mockResolvedValue([]),
      summary: vi.fn().mockResolvedValue({ days: 0, avgCompletion: 0, daysAbove0: 0, daysAbove50: 0, perDay: [] }),
      listVersions: vi.fn().mockResolvedValue([]),
      saveVersion: vi.fn().mockResolvedValue({}),
      deleteVersion: vi.fn().mockResolvedValue(undefined),
      renameVersion: vi.fn().mockResolvedValue({}),
      setVersionStatus: vi.fn().mockResolvedValue({}),
      activateVersion: vi.fn().mockResolvedValue({}),
      loadVersion: vi.fn().mockResolvedValue([]),
      getTravel: vi.fn().mockResolvedValue({ on: false, off: [] }),
      setTravel: vi.fn().mockResolvedValue({ on: false, off: [] }),
      getDayColors: vi.fn().mockResolvedValue({}),
      setDayColors: vi.fn().mockResolvedValue({}),
      getSports: vi.fn().mockResolvedValue({ sports: [] }),
      listSchedule: vi.fn().mockResolvedValue([]),
      setAssignment: vi.fn().mockResolvedValue({}),
      deleteAssignment: vi.fn().mockResolvedValue(undefined),
    },
  };
});

describe("App auth gating", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows sign-in when unauthenticated", async () => {
    (api.me as any).mockRejectedValue(new UnauthorizedError());
    render(<App />);
    await waitFor(() => expect(screen.getByText("Sign in with Google")).toBeInTheDocument());
  });

  it("shows the three tabs when authenticated", async () => {
    (api.me as any).mockResolvedValue({ email: "me@gmail.com" });
    render(<App />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Progress" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Plan" })).toBeInTheDocument();
  });
});

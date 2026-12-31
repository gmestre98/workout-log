import type { DayLog, Exercise, RoutineVersion, Summary, VersionAssignment, VersionStatus, Sport } from "./types";

// Thrown when the user is not signed in (HTTP 401). The app uses this to show
// the sign-in screen.
export class UnauthorizedError extends Error {
  constructor() {
    super("unauthorized");
    this.name = "UnauthorizedError";
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const resp = await fetch(path, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (resp.status === 401) throw new UnauthorizedError();
  if (!resp.ok) {
    let msg = `${method} ${path} failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.error) msg = data.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

export const api = {
  me: () => request<{ email: string }>("GET", "/auth/me"),
  logout: () => request<void>("POST", "/auth/logout"),

  // Watch access: a long-lived bearer token the Garmin watch app uses to log
  // sets without Google SSO. Minting rotates the token (invalidating any prior
  // one); revoking cuts off all tokens.
  watchTokenStatus: () => request<{ active: boolean }>("GET", "/auth/watch-token"),
  mintWatchToken: () =>
    request<{ token: string; expiresAt: string }>("POST", "/auth/watch-token"),
  revokeWatchToken: () => request<void>("DELETE", "/auth/watch-token"),

  listExercises: () => request<Exercise[]>("GET", "/api/exercises"),
  createExercise: (e: Omit<Exercise, "id">) => request<Exercise>("POST", "/api/exercises", e),
  updateExercise: (e: Exercise) => request<Exercise>("PUT", `/api/exercises/${e.id}`, e),
  deleteExercise: (id: string) => request<void>("DELETE", `/api/exercises/${id}`),

  getDay: (date: string) => request<DayLog>("GET", `/api/days/${date}`),
  saveDay: (day: DayLog) => request<DayLog>("PUT", `/api/days/${day.date}`, day),
  listDays: (from: string, to: string) =>
    request<DayLog[]>("GET", `/api/days?from=${from}&to=${to}`),

  summary: (from: string, to: string) =>
    request<Summary>("GET", `/api/summary?from=${from}&to=${to}`),

  listVersions: () => request<RoutineVersion[]>("GET", "/api/routine/versions"),
  saveVersion: (note: string, status: VersionStatus = "current") =>
    request<RoutineVersion>("POST", "/api/routine/versions", { note, status }),
  deleteVersion: (id: string) => request<void>("DELETE", `/api/routine/versions/${id}`),
  renameVersion: (id: string, note: string) =>
    request<RoutineVersion>("PUT", `/api/routine/versions/${id}/note`, { note }),
  setVersionStatus: (id: string, status: "future" | "past") =>
    request<RoutineVersion>("PUT", `/api/routine/versions/${id}/status`, { status }),
  activateVersion: (id: string) =>
    request<RoutineVersion>("POST", `/api/routine/versions/${id}/activate`),
  loadVersion: (id: string) =>
    request<Exercise[]>("POST", `/api/routine/versions/${id}/load`),

  // Google Sheets export. Connecting is an OAuth redirect (a full-page
  // navigation to /auth/sheets/connect), so it is not a fetch here; these cover
  // status, export, and disconnect.
  sheetsStatus: () => request<{ connected: boolean }>("GET", "/auth/sheets"),
  exportSheets: () => request<{ url: string; title: string }>("POST", "/api/export/sheets"),
  disconnectSheets: () => request<void>("DELETE", "/auth/sheets"),

  // Travel mode: the shared trip switch (global on/off + per-exercise opt-outs).
  // Stored server-side so the phone and the watch agree on it, rather than each
  // device keeping its own flag.
  getTravel: () => request<{ on: boolean; off: string[] }>("GET", "/api/travel"),
  setTravel: (on: boolean, off: string[]) =>
    request<{ on: boolean; off: string[] }>("PUT", "/api/travel", { on, off }),

  // Workout-day colours (day label → palette index), shared across devices.
  getDayColors: () => request<Record<string, number>>("GET", "/api/day-colors"),
  setDayColors: (map: Record<string, number>) =>
    request<Record<string, number>>("PUT", "/api/day-colors", map),

  // Other sports. null until the list was first set up.
  getSports: () => request<{ sports: Sport[] | null }>("GET", "/api/sports"),
  setSports: (sports: Sport[]) => request<{ sports: Sport[] }>("PUT", "/api/sports", { sports }),

  listSchedule: () => request<VersionAssignment[]>("GET", "/api/routine/schedule"),
  setAssignment: (startDate: string, versionId: string) =>
    request<VersionAssignment>("PUT", `/api/routine/schedule/${startDate}`, { versionId }),
  deleteAssignment: (startDate: string) =>
    request<void>("DELETE", `/api/routine/schedule/${startDate}`),
};

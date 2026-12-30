import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { RoutineVersion, VersionAssignment, VersionStatus } from "../types";
import { dayOf, firstOfMonth, todayISO } from "../format";
import { toast } from "../toast";
import { useOnline } from "../useOnline";
import { ConfirmDialog, Modal } from "./Modal";

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

// A version's display name: its note, or its save date if unnamed.
const versionName = (v: RoutineVersion) => v.note?.trim() || fmtDate(v.createdAt);

// A short "3 days, 6 exercises" line for a version snapshot.
const versionShape = (v: RoutineVersion) => {
  const days = new Set(v.exercises.map((e) => dayOf(e))).size;
  const n = v.exercises.length;
  return `${days} day${days === 1 ? "" : "s"}, ${n} exercise${n === 1 ? "" : "s"}`;
};

// fmtBoundary shows a schedule start date, collapsing a month's 1st to just the
// month (the common monthly case) and showing the full date otherwise.
const fmtBoundary = (iso: string) => {
  const d = new Date(iso);
  if (iso.endsWith("-01")) return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return fmtDate(iso);
};

// The three status buckets, in the order they appear on screen.
const GROUPS: { status: VersionStatus; title: string }[] = [
  { status: "current", title: "In use" },
  { status: "future", title: "Planned" },
  { status: "past", title: "Past" },
];

// Versions is the lower half of the Plan tab: saved copies of the plan and the
// dates each one applies from.
export function Versions({ onRoutineChanged }: { onRoutineChanged: () => void }) {
  // Like the routine editor, version changes hit the server directly and can't
  // be queued, so the whole screen is read-only while offline.
  const online = useOnline();
  const offline = !online;
  const [versions, setVersions] = useState<RoutineVersion[]>([]);
  const [schedule, setSchedule] = useState<VersionAssignment[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [menuFor, setMenuFor] = useState<RoutineVersion | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [activateFor, setActivateFor] = useState<RoutineVersion | null>(null);
  const [deleteFor, setDeleteFor] = useState<RoutineVersion | null>(null);
  const [copyFor, setCopyFor] = useState<RoutineVersion | null>(null);
  const [renameFor, setRenameFor] = useState<RoutineVersion | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [editAssign, setEditAssign] = useState<VersionAssignment | null>(null);

  const load = () => {
    setLoading(true);
    Promise.all([api.listVersions(), api.listSchedule()])
      .then(([vs, sch]) => { setVersions(vs); setSchedule(sch); })
      .catch((e) => setError(String(e.message ?? e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const doSaveVersion = async (note: string, status: VersionStatus) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.saveVersion(note, status);
      setSaveOpen(false);
      toast(status === "future" ? "Saved as a planned one" : "Plan saved");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const doActivate = async (v: RoutineVersion) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.activateVersion(v.id);
      setActivateFor(null);
      toast("Now using this plan");
      load();
      onRoutineChanged();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const doDeleteVersion = async (v: RoutineVersion) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.deleteVersion(v.id);
      setDeleteFor(null);
      toast("Saved plan deleted");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const relabel = async (v: RoutineVersion, status: "future" | "past") => {
    if (offline) return;
    try {
      await api.setVersionStatus(v.id, status);
      toast(status === "future" ? "Moved to planned" : "Moved to past");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
  };

  // Load a copy of a version into the live routine so the user can tweak a few
  // exercises and save it as a new version — no re-entering everything.
  const doEditCopy = async (v: RoutineVersion) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.loadVersion(v.id);
      setCopyFor(null);
      toast(`Loaded a copy of "${versionName(v)}". Edit it, then save it`);
      load();
      onRoutineChanged();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const doRename = async (v: RoutineVersion, note: string) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.renameVersion(v.id, note);
      setRenameFor(null);
      toast(note ? "Plan renamed" : "Plan name cleared");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const doAssign = async (startDate: string, versionId: string) => {
    if (offline) return;
    setBusy(true);
    try {
      await api.setAssignment(startDate, versionId);
      setAssignOpen(false);
      toast("Plan scheduled");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const doUnassign = async (startDate: string) => {
    if (offline) return;
    try {
      await api.deleteAssignment(startDate);
      toast("Removed from schedule");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
  };

  // Update an existing schedule entry. If the start date moved, the old entry
  // (keyed by its date) is removed and the new one created; otherwise the
  // version is simply reassigned for that date.
  const doEditAssign = async (prev: VersionAssignment, startDate: string, versionId: string) => {
    if (offline) return;
    setBusy(true);
    try {
      if (startDate !== prev.startDate) await api.deleteAssignment(prev.startDate);
      await api.setAssignment(startDate, versionId);
      setEditAssign(null);
      toast("Schedule updated");
      load();
    } catch (e: any) { setError(String(e.message ?? e)); }
    finally { setBusy(false); }
  };

  const menu = menuFor && {
    v: menuFor,
    // Closes the menu, then runs the picked action.
    pick: (fn: () => void) => () => { setMenuFor(null); fn(); },
  };

  return (
    <div>
      <div className="sec-head">
        <h2>Saved plans</h2>
        <button className="link" onClick={() => setSaveOpen(true)} disabled={offline}>Save this one</button>
      </div>
      {error && <p className="error">{error}</p>}
      {loading && versions.length === 0 && <p className="empty">Loading…</p>}
      {!loading && versions.length === 0 && (
        <p className="hint">Save your plan to keep a copy. You can keep past, current and future plans side by side and switch between them anytime.</p>
      )}
      <div className="rows">
        {GROUPS.flatMap(({ status, title }) =>
          versions.filter((v) => v.status === status).map((v) => (
            <button key={v.id} className="row" onClick={() => setMenuFor(v)} disabled={offline}>
              <span><b>{versionName(v)}</b><small>{versionShape(v)}{v.note?.trim() ? `, saved ${fmtDate(v.createdAt)}` : ""}</small></span>
              <span className={status === "current" ? "ok" : ""}>{title}</span>
            </button>
          ))
        )}
      </div>

      {(versions.length > 0 || schedule.length > 0) && (
        <>
          <div className="sec-head">
            <h2>Schedule</h2>
            {versions.length > 0 && <button className="link" onClick={() => setAssignOpen(true)} disabled={offline}>Add</button>}
          </div>
          <ScheduleList
            schedule={schedule}
            versions={versions}
            disabled={offline}
            onEdit={setEditAssign}
            onUnassign={doUnassign}
          />
        </>
      )}

      {menu && (
        <Modal title={versionName(menu.v)} onClose={() => setMenuFor(null)}>
          <p className="modal-msg">{versionShape(menu.v)}{menu.v.status === "current" ? ", in use now" : ""}</p>
          <div className="btn-stack">
            {menu.v.status !== "current" && <button className="btn primary block" onClick={menu.pick(() => setActivateFor(menu.v))}>Use this plan</button>}
            <button className="btn block" onClick={menu.pick(() => setCopyFor(menu.v))}>Edit a copy</button>
            <button className="btn block" onClick={menu.pick(() => setRenameFor(menu.v))}>Rename</button>
            {menu.v.status === "past" && <button className="btn block" onClick={menu.pick(() => relabel(menu.v, "future"))}>Move to planned</button>}
            {menu.v.status === "future" && <button className="btn block" onClick={menu.pick(() => relabel(menu.v, "past"))}>Move to past</button>}
            <button className="btn danger block" onClick={menu.pick(() => setDeleteFor(menu.v))}>Delete</button>
            <button className="btn ghost block" onClick={() => setMenuFor(null)}>Close</button>
          </div>
        </Modal>
      )}

      {saveOpen && (
        <SaveVersionDialog busy={busy} onSave={doSaveVersion} onCancel={() => setSaveOpen(false)} />
      )}
      {activateFor && (
        <ConfirmDialog
          title="Use this plan?"
          message={`Your current plan will be replaced with “${versionName(activateFor)}” (${versionShape(activateFor)}). Your logged history is untouched.`}
          confirmLabel="Use it"
          busy={busy}
          onConfirm={() => doActivate(activateFor)}
          onCancel={() => setActivateFor(null)}
        />
      )}
      {deleteFor && (
        <ConfirmDialog
          title="Delete saved plan?"
          message={`This permanently removes the saved plan "${versionName(deleteFor)}". Your current plan and logged history are not affected.`}
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={() => doDeleteVersion(deleteFor)}
          onCancel={() => setDeleteFor(null)}
        />
      )}
      {copyFor && (
        <ConfirmDialog
          title="Edit a copy?"
          message={`Loads a copy of "${versionName(copyFor)}" (${versionShape(copyFor)}) so you can change it and save it as a new plan. This replaces what's in your plan right now.`}
          confirmLabel="Load copy"
          busy={busy}
          onConfirm={() => doEditCopy(copyFor)}
          onCancel={() => setCopyFor(null)}
        />
      )}
      {assignOpen && (
        <AssignVersionDialog
          versions={versions}
          busy={busy}
          onSave={doAssign}
          onCancel={() => setAssignOpen(false)}
        />
      )}
      {editAssign && (
        <AssignVersionDialog
          versions={versions}
          busy={busy}
          initial={editAssign}
          onSave={(sd, vid) => doEditAssign(editAssign, sd, vid)}
          onCancel={() => setEditAssign(null)}
        />
      )}
      {renameFor && (
        <RenameVersionDialog
          version={renameFor}
          busy={busy}
          onSave={(note) => doRename(renameFor, note)}
          onCancel={() => setRenameFor(null)}
        />
      )}
    </div>
  );
}

function RenameVersionDialog({
  version, busy, onSave, onCancel,
}: {
  version: RoutineVersion;
  busy: boolean;
  onSave: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState(version.note ?? "");
  return (
    <Modal title="Rename plan" onClose={busy ? undefined : onCancel}>
      <p className="modal-msg">Give this plan a name. Leave it empty to show its save date instead.</p>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave(note.trim()); }}>
        <label>Name
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Winter block, deload week" autoFocus />
        </label>
      </form>
      <div className="modal-btns">
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={() => onSave(note.trim())} disabled={busy}>
          {busy ? "Saving…" : "Save name"}
        </button>
      </div>
    </Modal>
  );
}

function ScheduleList({
  schedule, versions, disabled, onEdit, onUnassign,
}: {
  schedule: VersionAssignment[];
  versions: RoutineVersion[];
  disabled?: boolean;
  onEdit: (a: VersionAssignment) => void;
  onUnassign: (startDate: string) => void;
}) {
  const byId = useMemo(() => new Map(versions.map((v) => [v.id, v])), [versions]);
  if (schedule.length === 0) {
    return <p className="hint">Give a saved plan a start date and it becomes the one used for tracking from then until the next scheduled plan.</p>;
  }
  return (
    <div className="rows">
      {schedule.map((a, i) => {
        const v = byId.get(a.versionId);
        const next = schedule[i + 1];
        return (
          <div key={a.startDate} className="row">
            <span>
              <b>{v ? versionName(v) : "Deleted plan, remove this entry"}</b>
              <small>{next ? `${fmtBoundary(a.startDate)} to ${fmtBoundary(next.startDate)}` : `From ${fmtBoundary(a.startDate)}`}</small>
            </span>
            <button className="link" onClick={() => onEdit(a)} disabled={disabled}>Edit</button>
            <button className="link danger" onClick={() => onUnassign(a.startDate)} disabled={disabled}>Remove</button>
          </div>
        );
      })}
    </div>
  );
}

function AssignVersionDialog({
  versions, busy, initial, onSave, onCancel,
}: {
  versions: RoutineVersion[];
  busy: boolean;
  initial?: VersionAssignment;
  onSave: (startDate: string, versionId: string) => void;
  onCancel: () => void;
}) {
  const editing = !!initial;
  const [startDate, setStartDate] = useState(initial?.startDate ?? firstOfMonth(todayISO()));
  const [versionId, setVersionId] = useState(initial?.versionId ?? versions[0]?.id ?? "");
  return (
    <Modal title={editing ? "Edit schedule entry" : "Schedule a plan"} onClose={busy ? undefined : onCancel}>
      <p className="modal-msg">Sets which plan is used for tracking from a given date until the next scheduled one. Pick the 1st of a month for a monthly plan, or any day for a mid-month change. Move the date earlier to cover more history.</p>
      <div className="form">
        <label>In effect from
          <input type="date" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
        </label>
        <label>Plan
          <select value={versionId} onChange={(e) => setVersionId(e.target.value)}>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>{versionName(v)} ({v.status})</option>
            ))}
          </select>
        </label>
      </div>
      <div className="modal-btns">
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={() => versionId && onSave(startDate, versionId)} disabled={busy || !versionId}>
          {busy ? "Saving…" : editing ? "Save" : "Schedule"}
        </button>
      </div>
    </Modal>
  );
}

function SaveVersionDialog({
  busy, onSave, onCancel,
}: {
  busy: boolean;
  onSave: (note: string, status: VersionStatus) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<VersionStatus>("current");
  return (
    <Modal title="Save this plan" onClose={busy ? undefined : onCancel}>
      <p className="modal-msg">Keeps a copy of your current plan so you can look back on it or switch to it later.</p>
      <div className="form">
        <label>Name / note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Winter block, deload week" autoFocus />
        </label>
        <div className="segmented">
          <button
            type="button"
            className={`seg ${status === "current" ? "active" : ""}`}
            onClick={() => setStatus("current")}
          >
            <b>Current</b><span>Using it now</span>
          </button>
          <button
            type="button"
            className={`seg ${status === "future" ? "active" : ""}`}
            onClick={() => setStatus("future")}
          >
            <b>Planned</b><span>A plan for later</span>
          </button>
        </div>
      </div>
      <div className="modal-btns">
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={() => onSave(note.trim(), status)} disabled={busy}>
          {busy ? "Saving…" : "Save plan"}
        </button>
      </div>
    </Modal>
  );
}

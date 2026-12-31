import { useState } from "react";
import type { DayStatus, Sport } from "../types";
import { activeSports, findSport } from "../sports";
import { SKIP_REASONS } from "../types";
import { dayHeader } from "../format";
import { ChipSelect } from "./Combo";
import { SportPicker } from "./SportPicker";

// StatusSheet records what happened on a day the routine wasn't done: either the
// user trained a different sport ("cross") or skipped/missed it ("skipped"),
// picked from the sports list or as reason chips, with an optional note. It is the counterpart
// to LogSheet — same bottom-sheet chrome — for the negative/alternative space.
//
// Tag selections are kept per status so flipping the toggle doesn't lose what
// was picked. Saving a day without picking another sport keeps its sports exactly
// as they were logged.
export function StatusSheet({
  date,
  current,
  initialStatus,
  sports,
  knownSkip,
  onSave,
  onClear,
  onClose,
}: {
  date: string;
  current: { status?: DayStatus; statusTags?: string[]; statusNote?: string };
  // Which tab to open on when there is no existing status (the sport-first
  // action opens "cross", the tucked-away link opens "skipped").
  initialStatus?: DayStatus;
  sports: Sport[];
  knownSkip: string[];
  onSave: (status: DayStatus, tags: string[], note: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<DayStatus>(current.status ?? initialStatus ?? "cross");
  const [crossTags, setCrossTags] = useState<string[]>(
    current.status === "cross" ? current.statusTags ?? [] : []
  );
  const [skipTags, setSkipTags] = useState<string[]>(
    current.status === "skipped" ? current.statusTags ?? [] : []
  );
  const [note, setNote] = useState(current.statusNote ?? "");

  const h = dayHeader(date);
  const tags = status === "cross" ? crossTags : skipTags;
  const reasons = [...new Set([...SKIP_REASONS, ...knownSkip])];
  // The list, plus whatever this day already has that is no longer on it.
  const chosen = crossTags.map((t) => findSport(t, sports)?.name ?? t);
  const shown: Sport[] = activeSports(sports);
  for (const name of current.status === "cross" ? current.statusTags ?? [] : []) {
    const s = findSport(name, sports) ?? { name, color: "none", active: false };
    if (!shown.some((x) => x.name === s.name)) shown.push(s);
  }

  const save = () => {
    onSave(status, tags, note.trim());
    onClose();
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Log what happened">
        <div className="sheet-grabber" />
        <div className="sheet-head">
          <div>
            <div className="sheet-title">What happened?</div>
            <p>{h.dow[0]}{h.dow.slice(1).toLowerCase()} {h.label}</p>
          </div>
        </div>

        <div className="segmented" role="group" aria-label="Day type">
          <button type="button" className={`seg ${status === "cross" ? "active" : ""}`} aria-pressed={status === "cross"} onClick={() => setStatus("cross")}>
            Another sport
          </button>
          <button type="button" className={`seg ${status === "skipped" ? "active" : ""}`} aria-pressed={status === "skipped"} onClick={() => setStatus("skipped")}>
            Didn't train
          </button>
        </div>

        <div className="form">
          {status === "cross" ? (
            shown.length > 0
              ? <SportPicker sports={shown} selected={chosen} onPick={(name) => setCrossTags([name])} />
              : <p className="hint">Add your sports in Plan to pick one here.</p>
          ) : (
            <>
              <div className="field-label">Why did you miss it? Pick or add your own.</div>
              <ChipSelect values={skipTags} onChange={setSkipTags} options={reasons} addPlaceholder="Add a reason…" />
            </>
          )}
          <label>Note (optional)
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={status === "cross" ? "e.g. 2h bouldering session" : "e.g. slept badly, back to it tomorrow"}
            rows={2}
          />
          </label>
        </div>

        <button className="btn primary block tall" onClick={save}>Save</button>
        {current.status && (
          <button className="btn ghost block" onClick={() => { onClear(); onClose(); }}>
            Clear this entry
          </button>
        )}
      </div>
    </>
  );
}

import { useEffect, useMemo, useState } from "react";
import type { DayLog, Sport } from "../types";
import type { Hue } from "../dayColors";
import {
  activeSports, addFromHistory, allDays, countDays, findSport, freeHue, loadSports, MAX_SPORTS, putSport, saveSports, SPORT_HUES, takeOff, useSports,
} from "../sports";
import { toast } from "../toast";
import { IconCheck, IconChevron } from "./icons";

const daysLabel = (n: number) => (n ? `${n} day${n === 1 ? "" : "s"} logged` : "Not logged yet");

// Sports is the "Other sports" part of Plan: the list to pick from on Today, and
// below it the sports that are only in past days, which can still be renamed,
// recoloured or put back.
export function Sports({ offline }: { offline: boolean }) {
  const { sports, ready } = useSports();
  const [days, setDays] = useState<DayLog[] | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [editing, setEditing] = useState<{ name: string | null } | null>(null);

  // Read the whole history: for the day counts, and to pick up any sport that is
  // in a log but not in the list, so every past sport can be managed here.
  useEffect(() => {
    if (offline) return;
    let cancelled = false;
    Promise.all([loadSports(), allDays()])
      .then(([, all]) => { if (!cancelled) setDays(all); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [offline]);
  useEffect(() => {
    if (!days || !ready) return;
    const next = addFromHistory(sports, days);
    if (next !== sports) saveSports(next).catch(() => {});
  }, [days, sports, ready]);

  const counts = useMemo(() => countDays(days ?? [], sports), [days, sports]);
  const active = activeSports(sports);
  const past = sports.filter((s) => !s.active).sort((a, b) => (counts.get(b.name) ?? 0) - (counts.get(a.name) ?? 0));
  const full = active.length >= MAX_SPORTS;

  const row = (s: Sport) => (
    <button key={s.name} className={`row hue-${s.color}`} onClick={() => setEditing({ name: s.name })} disabled={offline || !days}>
      <i className="plate" />
      <span><b>{s.name}</b>{days && <small>{daysLabel(counts.get(s.name) ?? 0)}</small>}</span>
      <IconChevron className="right" />
    </button>
  );

  return (
    <section>
      <div className="sec-head">
        <h2>Other sports</h2>
        <button className="link" onClick={() => setEditing({ name: null })} disabled={offline || !ready || !days || full}>Add</button>
      </div>
      {ready && active.length === 0 && <p className="hint">Add the sports you do besides your workouts, and log them on Today with one tap.</p>}
      <div className="rows">{active.map(row)}</div>
      {full && <p className="hint">Your list is full at {MAX_SPORTS}, one per colour. Remove one to add another.</p>}

      {past.length > 0 && (
        <>
          <button className="row" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
            <span><b>Past sports ({past.length})</b><small>Not on Today, still in your history</small></span>
            <IconChevron className={showPast ? "up" : ""} />
          </button>
          {showPast && <div className="rows">{past.map(row)}</div>}
        </>
      )}

      {editing && (
        <SportEditor
          sport={sports.find((s) => s.name === editing.name) ?? null}
          sports={sports}
          counts={counts}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

// SportEditor adds or changes one sport. Renames and colours apply to past days
// too; removing only takes the sport off the list.
export function SportEditor({
  sport, sports, counts, onClose,
}: {
  sport: Sport | null; // null adds a new one
  sports: Sport[];
  counts: Map<string, number>;
  onClose: () => void;
}) {
  const [name, setName] = useState(sport?.name ?? "");
  const [color, setColor] = useState<Hue>((sport?.color as Hue) ?? freeHue(sports));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const full = activeSports(sports).length >= MAX_SPORTS;
  const isPast = !!sport && !sport.active;
  const logged = sport ? counts.get(sport.name) ?? 0 : 0;
  const trimmed = name.trim();
  // Another sport that already has this name, or had it before a rename.
  const found = trimmed ? findSport(trimmed, sports) : undefined;
  const other = found && found !== sport ? found : undefined;
  const sameName = other && other.name.toLowerCase() === trimmed.toLowerCase();
  const blocked = (other && !sameName) || (!sport && other?.active);
  const holder = (!isPast && sports.find((s) => s !== sport && s !== other && s.active && s.color === color)) || undefined;

  const run = async (next: Sport[], done: string) => {
    setBusy(true);
    setError("");
    try {
      await saveSports(next);
      toast(done);
      onClose();
    } catch {
      setError("Couldn't save. Check your connection and try again.");
      setBusy(false);
    }
  };
  const save = (active: boolean, hue = color) =>
    run(putSport(sports, sport?.name ?? null, { name: trimmed, color: hue, active }), sport ? "Sport saved" : "Sport added");

  // Combining with a sport on the list keeps the result on the list.
  const stayActive = !isPast || !!other?.active;
  const joining = isPast && !!other?.active;
  const submit = () => {
    if (!trimmed || blocked || busy) return;
    save(stayActive, joining ? (other!.color as Hue) : color);
  };
  const putBack = () => {
    const taken = color === "none" || sports.some((s) => s.active && s.color === color);
    save(true, taken ? freeHue(sports) : color);
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={busy ? undefined : onClose} />
      <div className="sheet" role="dialog" aria-label={sport ? "Edit sport" : "Add sport"}>
        <div className="sheet-grabber" />
        <div className="sheet-head">
          <div>
            <div className="sheet-title">{sport ? "Edit sport" : "Add sport"}</div>
            {sport && <p>{daysLabel(logged)}{sport.was?.length ? `. Was: ${sport.was.join(", ")}` : ""}</p>}
          </div>
        </div>
        <form className="form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label>Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Climbing" maxLength={40} autoFocus={!sport} />
          </label>
          {blocked ? (
            <p className="error" style={{ padding: 0 }}>
              {sameName ? `${other!.name} is already on your list.` : `“${trimmed}” is an old name of ${other!.name}. Pick another name.`}
            </p>
          ) : other && (
            <p className="hint" style={{ margin: 0 }}>
              {sport
                ? `You already have ${other.name}. Saving combines the two, and all their days show as ${trimmed}. This can't be undone.`
                : `You've done ${other.name} before. Its past days are included.`}
            </p>
          )}
          {/* Joining a sport on the list takes over its colour. */}
          {!joining && (
            <div className="field-label">Colour
              <div className="swatches" role="radiogroup" aria-label="Colour">
                {SPORT_HUES.map((h) => (
                  <button key={h} type="button" role="radio" className={`hue-${h}`} aria-checked={h === color} aria-label={h} onClick={() => setColor(h)}>
                    {h === color && <IconCheck />}
                  </button>
                ))}
              </div>
            </div>
          )}
          {holder && (
            <p className="hint" style={{ margin: 0 }}>
              {holder.name} has this colour now{sport?.active ? ". They'll swap" : ". It gets another one"}.
            </p>
          )}
          {sport && <p className="hint" style={{ margin: 0 }}>Changes also show on your past days.{sport.active && logged > 0 ? " If you remove it, those days keep their name and colour." : ""}</p>}
          {error && <p className="error" style={{ padding: 0 }}>{error}</p>}
        </form>
        <button className="btn primary block tall" onClick={submit} disabled={busy || !trimmed || blocked}>
          {busy ? "Saving…" : sport && other ? "Combine" : sport ? "Save" : "Add"}
        </button>
        {sport?.active && (
          <button className="btn danger block" disabled={busy} onClick={() => run(takeOff(sports, sport.name, logged > 0), logged > 0 ? "Removed from your list" : "Sport removed")}>Remove from list</button>
        )}
        {isPast && !other && (
          <button className="btn block" onClick={putBack} disabled={busy || full || !trimmed || blocked}>{full ? "List is full" : "Put back on list"}</button>
        )}
      </div>
    </>
  );
}

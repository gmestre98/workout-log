import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { DayLog, Exercise, RoutineVersion, Sport, VersionAssignment } from "../types";
import { DEFAULT_WORKOUT_DAY } from "../types";
import {
  activeRoutineForDay, addDaysISO, computeStreak, dayCompletion, dayHeader, dayMoved, dayOf, formatDuration, formatPercent,
  monthRange, muscleBreakdown, orderedWorkoutDays, shortDay, todayISO, trainingSecondsOf,
} from "../format";
import { hueProps, labelHue, logParts, useDayColors, type Hue } from "../dayColors";
import { daySports, useSports } from "../sports";
import { DayDot } from "./DayDot";
import { IconChevron } from "./icons";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

// How many of the latest sessions the training-time chart shows as bars.
const BARS = 10;

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return todayISO(new Date(y, m - 1 + by, 1)).slice(0, 7);
};

// dayTitle names what happened on a day: the workout, the sport, or the reason
// it was skipped.
const dayTitle = (d: DayLog, sports: Sport[]) => {
  if (d.status === "cross") return daySports(d, sports).map((s) => s.name).join(", ") || "Another sport";
  const tags = (d.statusTags ?? []).join(", ");
  if (d.status === "skipped") return `Skipped${tags ? `: ${tags.toLowerCase()}` : ""}`;
  return d.workoutDay ? shortDay(d.workoutDay) : "Full routine";
};

// Progress is the month at a glance: a calendar where every day wears its
// workout's colour, then training time per workout day, trained parts and the
// recent days. Tapping any day opens it on Today.
export function Progress({ onOpenDay }: { onOpenDay: (date: string) => void }) {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [live, setLive] = useState<Exercise[]>([]);
  const [schedule, setSchedule] = useState<VersionAssignment[]>([]);
  const [versions, setVersions] = useState<RoutineVersion[]>([]);
  // The loaded days carry their month: right after switching, the previous
  // month's days are still here and must not be drawn into the new one.
  const [loaded, setLoaded] = useState<{ month: string; days: DayLog[] } | null>(null);
  const days = loaded?.month === month ? loaded.days : null;
  const [streak, setStreak] = useState(0);
  const [prevAvg, setPrevAvg] = useState<number | null>(null);
  // A rolling recent window (not the picked month) that feeds the per-workout-day
  // training-time trend, and which workout day that trend is currently showing.
  const [recentDays, setRecentDays] = useState<DayLog[]>([]);
  const [timeDay, setTimeDay] = useState<string | null>(null);
  const [pickedBar, setPickedBar] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const { from, to } = monthRange(`${month}-01`);
    const [y, m] = month.split("-").map(Number);
    const prev = monthRange(`${todayISO(new Date(y, m - 2, 1)).slice(0, 7)}-01`);
    let cancelled = false; // a slower answer for a month already left is dropped
    setError("");
    Promise.all([
      api.listExercises(),
      api.listDays(from, to),
      api.listDays(addDaysISO(todayISO(), -180), todayISO()),
      api.listDays(prev.from, prev.to),
      api.listSchedule(),
      api.listVersions(),
    ])
      .then(([exs, ds, recent, prevDays, sch, vs]) => {
        if (cancelled) return;
        setLive(exs);
        setLoaded({ month, days: ds });
        setSchedule(sch);
        setVersions(vs);
        setRecentDays(recent);
        const set = new Set<string>();
        for (const d of recent) if (dayMoved(d)) set.add(d.date);
        setStreak(computeStreak(set, todayISO()));
        // Previous-month average, scoring each day against the routine that
        // applied on it, over every day of that (fully elapsed) month.
        const prevMonthDays = Number(prev.to.slice(8));
        setPrevAvg(prevDays.length ? prevDays.reduce((a, d) => a + dayCompletion(activeRoutineForDay(d, sch, vs, exs), d), 0) / prevMonthDays : null);
      })
      .catch((e) => { if (!cancelled) setError(String(e.message ?? e)); });
    return () => { cancelled = true; };
  }, [month]);

  // Resolve each day to the routine it should be scored against (schedule, then
  // exercise-overlap fallback), so a mid-month routine switch attributes every
  // day to its own routine instead of scoring the whole month against one.
  const routineOf = useMemo(
    () => (d: DayLog) => activeRoutineForDay(d, schedule, versions, live),
    [schedule, versions, live]
  );

  const colors = useDayColors(live);
  const { sports } = useSports();

  const [year, mon] = month.split("-").map(Number);
  const byDate = useMemo(() => {
    const map = new Map<string, DayLog>();
    for (const d of days ?? []) map.set(d.date, d);
    return map;
  }, [days]);

  const logged = days ?? [];
  // Average completion is taken over every day in the month (days elapsed for
  // the current month), counting untracked days as 0% — the same way a missed
  // exercise counts as 0% within a day. So skipping days lowers the average
  // rather than being ignored.
  const isCurrentMonth = month === todayISO().slice(0, 7);
  const lastDay = new Date(year, mon, 0).getDate();
  const monthDays = isCurrentMonth ? Number(todayISO().slice(8)) : lastDay;
  const totalCompletion = logged.reduce((a, d) => a + dayCompletion(routineOf(d), d), 0);
  const avg = monthDays > 0 ? totalCompletion / monthDays : 0;
  // Routine work or a sport day: the same "did I train" test as the streak.
  const trainedDays = logged.filter(dayMoved).length;
  const daysAbove50 = logged.filter((d) => dayCompletion(routineOf(d), d) > 0.5).length;
  const avgDelta = prevAvg === null ? null : avg - prevAvg;
  const muscles = useMemo(() => muscleBreakdown(logged, routineOf), [logged, routineOf]);

  // The month's cells, and the workouts that appear in it (for the legend).
  const leadBlanks = (new Date(year, mon - 1, 1).getDay() + 6) % 7; // Monday-first
  const cells = useMemo(() => Array.from({ length: lastDay }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, "0")}`;
    const log = byDate.get(date);
    const routine = log ? routineOf(log) : [];
    const trained = !!log && dayMoved(log);
    const parts = trained ? logParts(log, routine, colors, sports) : [];
    return {
      date, log, trained, parts,
      hues: trained ? parts.map((p) => p.hue) : (["none"] as Hue[]),
      // A sport day counts as a full workout even without stretches ticked off.
      fraction: log ? (log.status === "cross" ? 1 : dayCompletion(routine, log)) : 0,
    };
  }), [lastDay, month, byDate, routineOf, colors, sports]);
  const legend = useMemo(() => {
    const out = new Map<string, Hue>();
    for (const c of cells) {
      for (const { name, hue } of c.parts) if (!out.has(name)) out.set(name, hue);
    }
    return [...out.entries()];
  }, [cells]);

  // --- Training-time trend, one series per workout day -----------------------
  // Group the recent window's *timed* sessions by their workout day, in date
  // order, so each rotation day (Push / Pull / Legs …) gets its own trend and
  // sessions of different day types aren't mixed into one misleading line. A
  // session counts only if it recorded active training time.
  const timeGroups = useMemo(() => {
    const map = new Map<string, { date: string; secs: number }[]>();
    for (const d of [...recentDays].sort((a, b) => a.date.localeCompare(b.date))) {
      const secs = trainingSecondsOf(d);
      if (secs <= 0) continue;
      const wd = dayOf(d); // normalises legacy "" → the single default day
      const arr = map.get(wd) ?? [];
      arr.push({ date: d.date, secs });
      map.set(wd, arr);
    }
    return map;
  }, [recentDays]);

  // Workout days that have timed sessions, ordered by the live routine's day
  // order first, then any retired labels still present in the history.
  const timeDayList = useMemo(() => {
    const ordered = orderedWorkoutDays(live).filter((wd) => timeGroups.has(wd));
    for (const wd of timeGroups.keys()) if (!ordered.includes(wd)) ordered.push(wd);
    return ordered;
  }, [live, timeGroups]);

  // Default to the most recently performed day — the one the user just did and
  // is deciding whether to make harder — unless they pick another.
  const latestTimeDay = useMemo(() => {
    let best = "", bestDate = "";
    for (const [wd, arr] of timeGroups) {
      const lastDate = arr[arr.length - 1].date;
      if (lastDate > bestDate) { bestDate = lastDate; best = wd; }
    }
    return best;
  }, [timeGroups]);
  const selTimeDay = timeDay && timeGroups.has(timeDay) ? timeDay : latestTimeDay;
  const series = selTimeDay ? timeGroups.get(selTimeDay) ?? [] : [];

  const avgSecs = series.length ? series.reduce((a, s) => a + s.secs, 0) / series.length : 0;
  const lastSecs = series.length ? series[series.length - 1].secs : 0;
  const prevSecs = series.length > 1 ? series[series.length - 2].secs : null;
  const deltaSecs = prevSecs === null ? null : lastSecs - prevSecs;

  // The chart's bars: the latest sessions, scaled from zero.
  const bars = series.slice(-BARS);
  const tMax = Math.max(1, ...bars.map((b) => b.secs));
  const picked = pickedBar !== null ? bars[pickedBar] : undefined;
  const recent = [...logged].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
  const delta = avgDelta === null ? null : Math.round(avgDelta * 100);

  return (
    <div>
      <div className="app-head">
        <label className="title month">
          {MONTHS[mon - 1]}{year !== Number(todayISO().slice(0, 4)) && ` ${year}`}
          <input type="month" value={month} max={todayISO().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Select month" />
        </label>
        <div className="steps">
          <button className="step" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month"><IconChevron className="left" /></button>
          <button className="step" onClick={() => setMonth(shiftMonth(month, 1))} disabled={isCurrentMonth} aria-label="Next month"><IconChevron className="right" /></button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {!days && !error && <p className="empty">Loading…</p>}

      {days && (
        <>
          <p className="lede">
            You trained <b className="num">{trainedDays} of {monthDays} days</b> and finished <b className="num">{formatPercent(avg)}</b> of the plan
            {delta === null ? "." : delta === 0 ? ", the same as the month before." : `, ${Math.abs(delta)}% ${delta > 0 ? "more" : "less"} than the month before.`}
          </p>

          <div className="cal">
            {WEEKDAYS.map((w, i) => <span key={i} aria-hidden>{w}</span>)}
            {Array.from({ length: leadBlanks }, (_, i) => <span key={`b${i}`} />)}
            {cells.map((c) => (
              <DayDot
                key={c.date} date={c.date} hues={c.hues} fraction={c.fraction} trained={c.trained}
                today={c.date === todayISO()} disabled={c.date > todayISO()}
                label={`${dayHeader(c.date).label}, ${c.log && (c.trained || c.log.status) ? `${c.trained ? c.parts.map((p) => p.name).join(" and ") : dayTitle(c.log, sports)}${c.trained ? `, ${formatPercent(c.fraction)}` : ""}` : "nothing logged"}`}
                onClick={() => onOpenDay(c.date)}
              />
            ))}
          </div>
          {legend.length > 0 && (
            <div className="legend">
              {legend.map(([name, hue]) => <span key={name} className={`hue-${hue}`}><i />{name}</span>)}
            </div>
          )}

          <div className="figs">
            <div><b className="num">{streak}</b><span>day streak now</span></div>
            <div><b className="num">{daysAbove50}</b><span>days above 50%</span></div>
          </div>

          <section className="card">
            <h2>Training time</h2>
            {timeDayList.length === 0 ? (
              <p className="empty">No timed workouts yet. Use workout mode on Today to track your session time.</p>
            ) : (
              <div className={`hue-${labelHue(selTimeDay, live, colors)}`}>
                {timeDayList.length > 1 && (
                  <div className="slotchips">
                    {timeDayList.map((wd) => (
                      <button key={wd} className={`chip dotted hue-${labelHue(wd, live, colors)}${wd === selTimeDay ? " active" : ""}`} aria-pressed={wd === selTimeDay} onClick={() => { setTimeDay(wd); setPickedBar(null); }}><i />{shortDay(wd)}</button>
                    ))}
                  </div>
                )}
                {timeDayList.length === 1 && selTimeDay !== DEFAULT_WORKOUT_DAY && <p className="hint">{shortDay(selTimeDay)}</p>}

                <div className="figs">
                  <div><b className="num">{formatDuration(avgSecs * 1000)}</b><span>average session</span></div>
                  <div>
                    <b className="num">{formatDuration(lastSecs * 1000)}</b>
                    <span>
                      last session
                      {deltaSecs !== null && deltaSecs !== 0 && <em className="num"> {deltaSecs > 0 ? "▲" : "▼"} {formatDuration(Math.abs(deltaSecs) * 1000)}</em>}
                    </span>
                  </div>
                </div>

                <div className="bars" role="group" aria-label={`Training time, last ${bars.length} sessions`}>
                  {bars.map((b, i) => (
                    <button
                      key={b.date}
                      className={i === (pickedBar ?? bars.length - 1) ? "on" : ""}
                      onClick={() => setPickedBar(i)}
                      onMouseEnter={() => setPickedBar(i)}
                      onMouseLeave={() => setPickedBar(null)}
                      aria-label={`${dayHeader(b.date).label}, ${formatDuration(b.secs * 1000)}`}
                    >
                      <span style={{ height: `${Math.max(3, (b.secs / tMax) * 100)}%` }} />
                    </button>
                  ))}
                </div>
                <p className="hint bars-foot">
                  <span>{picked ? `${dayHeader(picked.date).label}: ${formatDuration(picked.secs * 1000)}` : `longest ${formatDuration(tMax * 1000)}`}</span>
                  <span>{series.length} session{series.length === 1 ? "" : "s"} in 6 months</span>
                </p>
              </div>
            )}
          </section>

          <section className="card">
            <h2>By trained part</h2>
            {muscles.length === 0 ? (
              <p className="empty">Log a workout this month to see this.</p>
            ) : (
              <div className="parts">
                {muscles.map((m) => (
                  <div key={m.group}>
                    <span>{m.group}</span>
                    <div className="meter"><span style={{ width: `${m.completion * 100}%` }} /></div>
                    <b className="num">{formatPercent(m.completion)}</b>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h2>Recent days</h2>
            {recent.length === 0 ? (
              <p className="empty">Nothing logged this month yet.</p>
            ) : (
              <div className="rows">
                {recent.map((d) => {
                  const c = cells[Number(d.date.slice(8)) - 1];
                  const h = dayHeader(d.date);
                  const look = hueProps(c.hues);
                  return (
                    <button key={d.date} className={`row ${look.className}`} style={look.style} onClick={() => onOpenDay(d.date)}>
                      <i className="plate-dot" />
                      <span><b>{dayTitle(d, sports)}</b><small>{h.dow[0]}{h.dow.slice(1).toLowerCase()} {h.label}</small></span>
                      <span className="num">{d.status === "cross" ? "Done" : d.status === "skipped" && !c.trained ? "" : formatPercent(c.fraction)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
          <div className="scroll-pad" />
        </>
      )}
    </div>
  );
}

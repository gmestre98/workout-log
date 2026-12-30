import type { Hue } from "../dayColors";

// DayDot is one date, drawn as a plate: solid in its workout's colour when the
// day was finished, a ring filled part-way when it was only partly done, and
// plain grey when nothing was trained. Used by the week strip and the calendar.
export function DayDot({
  date, hue, fraction, trained, label, today, selected, disabled, onClick,
}: {
  date: string;
  hue: Hue;
  fraction: number; // completion, 0..1
  trained: boolean;
  label: string; // spoken description, e.g. "28 Dec, Push, 60%"
  today?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const state = !trained ? "off" : fraction >= 0.995 ? "full" : "part";
  return (
    <button
      className={`dot hue-${hue} ${state}${today ? " today" : ""}${selected ? " selected" : ""}`}
      style={state === "part" ? ({ "--p": `${Math.max(8, Math.round(fraction * 100))}%` } as React.CSSProperties) : undefined}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-current={selected ? "date" : undefined}
    >
      <span>{Number(date.slice(8))}</span>
    </button>
  );
}

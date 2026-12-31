import { hueProps, type Hue } from "../dayColors";

// DayDot is one date, drawn as a plate: solid in its workout's colour when the
// day was finished, a ring filled part-way when it was only partly done, and
// plain grey when nothing was trained. Several
// colours share the plate in equal bands. Used by the week strip and the calendar.
export function DayDot({
  date, hues, fraction, trained, label, today, selected, disabled, onClick,
}: {
  date: string;
  hues: Hue[];
  fraction: number; // completion, 0..1
  trained: boolean;
  label: string; // spoken description, e.g. "28 Dec, Push, 60%"
  today?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const state = !trained ? "off" : fraction >= 0.995 ? "full" : "part";
  const look = hueProps(hues);
  return (
    <button
      className={`dot ${look.className} ${state}${today ? " today" : ""}${selected ? " selected" : ""}`}
      style={state === "part" ? ({ "--p": `${Math.max(8, Math.round(fraction * 100))}%` } as React.CSSProperties) : look.style}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-current={selected ? "date" : undefined}
    >
      <span>{Number(date.slice(8))}</span>
    </button>
  );
}

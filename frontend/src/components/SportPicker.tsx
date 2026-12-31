import type { Sport } from "../types";

// SportPicker shows sports as coloured plates with their names; a tap picks one.
// Extra plates (More, Didn't train) come in as children.
export function SportPicker({
  sports, selected, onPick, children,
}: {
  sports: Sport[];
  selected?: string[];
  onPick: (name: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="sportpick">
      {sports.map((s) => (
        <button key={s.name} type="button" className={`hue-${s.color}`} title={s.name} aria-pressed={selected ? selected.includes(s.name) : undefined} onClick={() => onPick(s.name)}>
          <i className="plate" /><span>{s.name}</span>
        </button>
      ))}
      {children}
    </div>
  );
}

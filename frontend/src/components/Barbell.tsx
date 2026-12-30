// Barbell is the day's progress: every exercise is a pair of plates, and a plate
// fills up as its sets are done. It draws in currentColor, so it takes the text
// colour of whatever day it sits on.
export function Barbell({ loads, label }: { loads: number[]; label?: string }) {
  const n = Math.max(1, loads.length);
  // Plates get thinner as the day gets longer, so any number fits on the sleeve.
  const pitch = Math.min(20, 112 / n);
  const w = pitch * 0.8;
  return (
    <svg
      className="barbell"
      viewBox="0 0 350 100"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect x="0" y="46" width="350" height="8" rx="4" fill="currentColor" opacity=".5" />
      {loads.map((load, i) => {
        const h = 96 - (i / Math.max(5, n - 1)) * 52;
        const y = 50 - h / 2;
        const r = Math.min(5, w / 3);
        const fill = Math.max(0, Math.min(1, load));
        return [118 - i * pitch - w, 232 + i * pitch].map((x) => (
          <g key={x}>
            <rect x={x} y={y} width={w} height={h} rx={r} fill="none" stroke="currentColor" strokeWidth="1.8" opacity={fill >= 1 ? 1 : 0.6} />
            <rect
              className="load"
              x={x} y={y} width={w} height={h} rx={r}
              fill="currentColor"
              style={{ clipPath: `inset(${(1 - fill) * 100}% 0 0 0)` }}
            />
          </g>
        ));
      })}
    </svg>
  );
}

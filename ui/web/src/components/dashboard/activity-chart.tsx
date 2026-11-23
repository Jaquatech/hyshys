import { useState } from "react";
import type { SeriesPoint } from "@/lib/api-dashboard";
import { parseServerTime } from "@/lib/time";

const W = 600;
const H = 160;
const PAD = 8;

// Hour label in the viewer's local time, e.g. "Jan 10, 11:00 AM".
export function hourLabel(ts: string): string {
  const date = parseServerTime(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Pure SVG line chart: events (solid) and rule hits (faint, dashed), one hour per point.
// Hovering an hour shows its numbers in a tooltip and in the native title.
export function ActivityChart({ series }: { series: SeriesPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (series.length === 0) return <p className="text-sm text-muted-foreground">No data for this window.</p>;

  const n = series.length;
  // Shared scale for both lines; at least 1 so an all-zero series draws a flat line instead of dividing by zero.
  const max = Math.max(1, ...series.flatMap((p) => [p.events, p.hits]));
  const x = (i: number) => (n === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (n - 1));
  const y = (v: number) => H - PAD - (v / max) * (H - 2 * PAD);
  const slot = n === 1 ? W : (W - 2 * PAD) / (n - 1);

  const eventLine = series.map((p, i) => `${x(i)},${y(p.events)}`).join(" ");
  const hitLine = series.map((p, i) => `${x(i)},${y(p.hits)}`).join(" ");
  const area = `${x(0)},${H - PAD} ${eventLine} ${x(n - 1)},${H - PAD}`;
  const active = hover === null ? null : series[hover];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label="Events and rule hits per hour"
        onMouseLeave={() => setHover(null)}
      >
        <polygon points={area} className="fill-primary/10" />
        <polyline
          points={hitLine}
          fill="none"
          className="stroke-secondary"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          opacity={0.6}
        />
        <polyline points={eventLine} fill="none" className="stroke-primary" strokeWidth={2} />
        {series.map((p, i) => (
          <g key={p.ts} data-testid="chart-point">
            <title>{`${hourLabel(p.ts)}: ${p.events} events, ${p.hits} hits, ${p.errors} errors`}</title>
            <rect
              x={x(i) - slot / 2}
              y={0}
              width={slot}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
            <circle cx={x(i)} cy={y(p.events)} r={hover === i ? 4 : 1.5} className="fill-primary" />
          </g>
        ))}
      </svg>
      {active !== null && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-sm"
          style={{ left: `${(x(hover) / W) * 100}%` }}
        >
          <p className="font-medium">{hourLabel(active.ts)}</p>
          <p className="text-muted-foreground">
            <span className="text-primary">{active.events} events</span>
            {" · "}
            <span>{active.hits} hits</span>
            {" · "}
            <span className={active.errors > 0 ? "text-destructive" : undefined}>{active.errors} errors</span>
          </p>
        </div>
      )}
    </div>
  );
}

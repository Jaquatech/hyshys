import { Link } from "react-router-dom";
import { Panel } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import type { SeriesPoint } from "@/lib/api-dashboard";
import { chartBars } from "@/lib/overview";
import { parseServerTime } from "@/lib/time";
import type { TimeWindow } from "@/lib/use-window";
import { cn } from "@/lib/utils";

const W = 640;
const BAR_AREA = 180;
const TOP = 8;

function tickLabel(ts: string, span: number): string {
  const d = parseServerTime(ts);
  if (Number.isNaN(d.getTime())) return "";
  return span >= 24
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

// "Requests over time": bars are requests, the line is values hushed (each on its own scale). Pure SVG.
export function RequestsChart({ series, window }: { series: SeriesPoint[]; window?: TimeWindow }) {
  const bars = chartBars(series);
  const unit = bars[0]?.span === 24 ? "day" : "hour";
  const maxEvents = Math.max(1, ...bars.map((b) => b.events));
  const maxHits = Math.max(1, ...bars.map((b) => b.hits));
  const bw = bars.length > 0 ? W / bars.length : W;
  const gap = Math.min(3, bw / 4);
  const line = bars
    .map(
      (b, i) =>
        `${i === 0 ? "M" : "L"}${(i * bw + bw / 2).toFixed(1)} ${(TOP + BAR_AREA - (b.hits / maxHits) * BAR_AREA).toFixed(1)}`,
    )
    .join(" ");
  const totalEvents = bars.reduce((s, b) => s + b.events, 0);
  const totalHits = bars.reduce((s, b) => s + b.hits, 0);
  const ticks = [...new Set(bars.length > 1 ? [0, Math.floor((bars.length - 1) / 2), bars.length - 1] : bars.length === 1 ? [0] : [])];

  return (
    <Panel
      title="Requests over time"
      subtitle={`Per ${unit}. Bars are requests, the line is values hushed.`}
      actions={
        <Link
          to={window && window !== "24h" ? `/traffic?range=${window}` : "/traffic"}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
        >
          Open traffic
        </Link>
      }
      className="h-full min-w-0 lg:col-span-6"
    >
      <svg
        viewBox={`0 0 ${W} 205`}
        className="block h-[210px] w-full"
        role="img"
        aria-label={`Requests per ${unit}: ${totalEvents.toLocaleString("en-US")} requests and ${totalHits.toLocaleString("en-US")} values hushed in total`}
      >
        {bars.map((b, i) => {
          const h = (b.events / maxEvents) * BAR_AREA;
          return (
            <rect
              key={b.ts}
              x={i * bw + gap}
              y={TOP + BAR_AREA - h}
              width={Math.max(1, bw - 2 * gap)}
              height={h}
              rx={Math.min(4, bw / 4)}
              className="fill-hush/20"
            >
              <title>{`${tickLabel(b.ts, b.span)}: ${b.events} requests, ${b.hits} values hushed`}</title>
            </rect>
          );
        })}
        {bars.length > 0 && <path d={line} fill="none" strokeWidth={2.2} strokeLinejoin="round" className="stroke-hush" />}
        {ticks.map((i, k) => {
          const first = k === 0;
          const last = k === ticks.length - 1 && ticks.length > 1;
          return (
            <text
              key={i}
              x={first ? 4 : last ? W - 4 : i * bw + bw / 2}
              y={202}
              fontSize={11}
              textAnchor={first ? "start" : last ? "end" : "middle"}
              className="fill-text-3"
            >
              {tickLabel(bars[i].ts, bars[i].span)}
            </text>
          );
        })}
      </svg>
    </Panel>
  );
}

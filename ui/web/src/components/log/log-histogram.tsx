import type { KeyboardEvent } from "react";
import type { Histogram } from "@/lib/api-log";
import {
  axisLabel,
  barLabel,
  barRange,
  histogramCaption,
  maxBucket,
  SERIES,
} from "@/lib/log-histogram";
import { cn } from "@/lib/utils";

const W = 600;
const H = 140;
const AXIS = 16;
const MAX_AXIS_LABELS = 8;

interface LogHistogramProps {
  data: Histogram | null;
  error: boolean;
  // Sets the range to the clicked bar.
  onPick: (range: { from: string; to: string }) => void;
}

// Requests per bucket, stacked by status class. A bar is a button: a click (or Enter) sets the range to it.
export function LogHistogram({ data, error, onPick }: LogHistogramProps) {
  if (error) return <p className="text-sm text-muted-foreground">The chart is unavailable: the admin API did not answer.</p>;
  if (data === null) return <p className="text-sm text-muted-foreground">Loading the chart…</p>;
  const { buckets, bucket } = data;
  if (buckets.length === 0) return <p className="text-sm text-muted-foreground">No time in this range.</p>;

  const n = buckets.length;
  const max = Math.max(1, maxBucket(buckets));
  const slot = W / n;
  const barWidth = Math.max(1, slot * 0.8);
  const labelEvery = Math.ceil(n / MAX_AXIS_LABELS);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{histogramCaption(data)}</p>
      <svg viewBox={`0 0 ${W} ${H + AXIS}`} className="block h-auto w-full" role="group" aria-label="Requests over time">
        {buckets.map((b, i) => {
          const x = i * slot + (slot - barWidth) / 2;
          const label = barLabel(b);
          const pick = () => onPick(barRange(b, bucket));
          const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              pick();
            }
          };
          // Segments are stacked from the bottom in legend order.
          let top = H;
          const segments = SERIES.map((s) => {
            const height = (b[s.key] / max) * H;
            top -= height;
            return height > 0 ? <rect key={s.key} x={x} y={top} width={barWidth} height={height} className={s.fill} /> : null;
          });
          return (
            <g
              key={b.start}
              role="button"
              tabIndex={0}
              aria-label={label}
              onClick={pick}
              onKeyDown={onKeyDown}
              className="cursor-pointer outline-none focus-visible:opacity-80"
            >
              <title>{label}</title>
              <rect className="hit" x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              {segments}
              {i % labelEvery === 0 && (
                <text
                  x={i * slot + slot / 2}
                  y={H + 12}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {axisLabel(new Date(b.start), bucket)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={cn("inline-block size-2.5 rounded-sm", s.swatch)} aria-hidden="true" />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

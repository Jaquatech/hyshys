import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Histogram } from "@/lib/api-log";
import type { HistogramBucket } from "@/lib/api-log";
import { RESULT_SERIES } from "@/lib/log";
import { axisLabel, barRange, bucketTime, histogramCaption, maxBucket } from "@/lib/log-histogram";
import { cn } from "@/lib/utils";

// The text of one bar, for its tooltip and accessible name: the time, then the non-zero counts by result.
function resultBarLabel(b: HistogramBucket): string {
  const parts = RESULT_SERIES.filter((s) => b[s.key] > 0).map((s) => `${b[s.key]} ${s.label}`);
  return `${bucketTime(new Date(b.start))}: ${parts.length > 0 ? parts.join(", ") : "no requests"}`;
}

// The plot is a fixed number of pixels high; the axis row sits under it. Nothing scales with the window width:
// the SVG is drawn at its real pixel width, so the labels keep their size on a wide screen.
const PLOT_H = 160;
const AXIS_H = 30;
const HEIGHT = PLOT_H + AXIS_H;
const MAX_AXIS_LABELS = 8;
const MAX_BAR_WIDTH = 48;
// Used until the container has been measured (and where there is no layout, as in tests).
const FALLBACK_WIDTH = 600;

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
  if (data.buckets.length === 0) return <p className="text-sm text-muted-foreground">No time in this range.</p>;
  return <HistogramChart data={data} onPick={onPick} />;
}

// The pixel width of an element, kept up to date with a ResizeObserver where one exists.
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width: width > 0 ? width : FALLBACK_WIDTH };
}

function HistogramChart({ data, onPick }: { data: Histogram; onPick: LogHistogramProps["onPick"] }) {
  const { ref, width } = useWidth();
  const { buckets, bucket } = data;
  const n = buckets.length;
  const max = Math.max(1, maxBucket(buckets));
  const slot = width / n;
  const barWidth = Math.min(MAX_BAR_WIDTH, Math.max(1, slot * 0.8));
  const labelEvery = Math.ceil(n / MAX_AXIS_LABELS);

  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs text-muted-foreground">{histogramCaption(data)}</p>
      <div ref={ref} className="w-full min-w-0">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          className="block"
          role="group"
          aria-label="Requests over time"
        >
          {buckets.map((b, i) => {
            const x = i * slot + (slot - barWidth) / 2;
            const label = resultBarLabel(b);
            const pick = () => onPick(barRange(b, bucket));
            const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                pick();
              }
            };
            // Segments are stacked from the bottom in legend order.
            let top = PLOT_H;
            const segments = RESULT_SERIES.map((s) => {
              const height = (b[s.key] / max) * PLOT_H;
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
                <rect className="hit" x={i * slot} y={0} width={slot} height={PLOT_H} fill="transparent" />
                {segments}
                {i % labelEvery === 0 && (
                  <text
                    x={i * slot + slot / 2}
                    y={PLOT_H + 18}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    {axisLabel(new Date(b.start), bucket)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        {RESULT_SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={cn("inline-block size-2.5 rounded-sm", s.swatch)} aria-hidden="true" />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

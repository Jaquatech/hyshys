// Pure helpers for the Log page's histogram: the stacked series, the captions and labels, and the range a bar
// selects when clicked.
import type { Histogram, HistogramBucket } from "@/lib/api-log";
import { BUCKET_MS, type Bucket } from "@/lib/log-range";

export type SeriesKey = "ok" | "client_error" | "server_error" | "rejected" | "unreachable";

// Bottom to top, which is also the legend order. `fill` and `swatch` are the colour tokens of index.css.
export const SERIES: { key: SeriesKey; label: string; fill: string; swatch: string }[] = [
  { key: "ok", label: "OK", fill: "fill-primary", swatch: "bg-primary" },
  { key: "client_error", label: "4xx", fill: "fill-warning", swatch: "bg-warning" },
  { key: "server_error", label: "5xx", fill: "fill-destructive", swatch: "bg-destructive" },
  { key: "rejected", label: "Rejected", fill: "fill-rejected", swatch: "bg-rejected" },
  { key: "unreachable", label: "Unreachable", fill: "fill-unreachable", swatch: "bg-unreachable" },
];

export const bucketTotal = (b: HistogramBucket): number => SERIES.reduce((n, s) => n + b[s.key], 0);

export const maxBucket = (buckets: HistogramBucket[]): number => buckets.reduce((m, b) => Math.max(m, bucketTotal(b)), 0);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

// "24 Nov, 14:00" in the viewer's local time.
export function bucketTime(start: Date): string {
  return `${start.getDate()} ${MONTHS[start.getMonth()]}, ${pad(start.getHours())}:${pad(start.getMinutes())}`;
}

// The short label under a bar: the hour, or the day.
export function axisLabel(start: Date, bucket: Bucket): string {
  return bucket === "hour"
    ? `${pad(start.getHours())}:${pad(start.getMinutes())}`
    : `${start.getDate()} ${MONTHS[start.getMonth()]}`;
}

// "24 Nov, 14:00 - 25 Nov, 14:00 · hourly · 132 requests · max 59"
export function histogramCaption(h: Histogram): string {
  if (h.buckets.length === 0) return "No time in this range";
  const first = new Date(h.buckets[0].start);
  const last = new Date(h.buckets[h.buckets.length - 1].start);
  const end = new Date(last.getTime() + BUCKET_MS[h.bucket]);
  const total = h.buckets.reduce((n, b) => n + bucketTotal(b), 0);
  const every = h.bucket === "hour" ? "hourly" : "daily";
  return `${bucketTime(first)} - ${bucketTime(end)} · ${every} · ${total} requests · max ${maxBucket(h.buckets)}`;
}

// The text of one bar, for its tooltip and its accessible name: the time, then the non-zero counts.
export function barLabel(b: HistogramBucket): string {
  const parts = SERIES.filter((s) => b[s.key] > 0).map((s) => `${b[s.key]} ${s.label}`);
  return `${bucketTime(new Date(b.start))}: ${parts.length > 0 ? parts.join(", ") : "no requests"}`;
}

// The range a clicked bar selects: from its start up to the start of the next bucket.
export function barRange(b: HistogramBucket, bucket: Bucket): { from: string; to: string } {
  const start = new Date(b.start).getTime();
  return { from: new Date(start).toISOString(), to: new Date(start + BUCKET_MS[bucket]).toISOString() };
}

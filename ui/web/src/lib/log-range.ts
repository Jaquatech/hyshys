// The Log page's time range: a preset (1 h, 24 h, 7 d, 30 d) that moves with the clock, or a custom from and to.
// Kept in the URL as `range=24h`, or `from=..&to=..` (ISO times, UTC). Pure helpers, no React.

export const RANGE_PRESETS = [
  { id: "1h", label: "1 h", hours: 1 },
  { id: "24h", label: "24 h", hours: 24 },
  { id: "7d", label: "7 d", hours: 168 },
  { id: "30d", label: "30 d", hours: 720 },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["id"];

export type LogRange = { kind: "preset"; preset: RangePreset } | { kind: "custom"; from: string; to: string };

export const DEFAULT_RANGE: LogRange = { kind: "preset", preset: "24h" };

export type Bucket = "hour" | "day";

export const HOUR_MS = 3_600_000;
export const BUCKET_MS: Record<Bucket, number> = { hour: HOUR_MS, day: 24 * HOUR_MS };

// Ranges up to this span are charted by the hour, longer ones by the day.
const HOURLY_MAX_MS = 48 * HOUR_MS;

// An ISO time in UTC, or null when the text is not a time.
function isoOrNull(raw: string | null): string | null {
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

// Reads the range from the URL. A preset wins; a custom range needs both times with `from` before `to`.
// Anything else is the default (24 h).
export function parseLogRange(params: URLSearchParams): LogRange {
  const preset = RANGE_PRESETS.find((p) => p.id === params.get("range"));
  if (preset) return { kind: "preset", preset: preset.id };
  const from = isoOrNull(params.get("from"));
  const to = isoOrNull(params.get("to"));
  if (from !== null && to !== null && Date.parse(from) < Date.parse(to)) return { kind: "custom", from, to };
  return DEFAULT_RANGE;
}

export function logRangeToParams(range: LogRange): URLSearchParams {
  const params = new URLSearchParams();
  if (range.kind === "preset") {
    params.set("range", range.preset);
  } else {
    params.set("from", range.from);
    params.set("to", range.to);
  }
  return params;
}

// Stable text for the range: the feed and the chart restart when it changes.
export function logRangeKey(range: LogRange): string {
  return logRangeToParams(range).toString();
}

// The length of the range in milliseconds.
export function rangeMs(range: LogRange): number {
  if (range.kind === "custom") return Date.parse(range.to) - Date.parse(range.from);
  return (RANGE_PRESETS.find((p) => p.id === range.preset)?.hours ?? 24) * HOUR_MS;
}

// The range as [since, until) at `now`. A preset ends at `now`.
export function rangeWindow(range: LogRange, now: number): { since: string; until: string } {
  if (range.kind === "custom") return { since: range.from, until: range.to };
  return { since: new Date(now - rangeMs(range)).toISOString(), until: new Date(now).toISOString() };
}

// The time filter of the event list. A preset has no upper bound, so events that arrive while it is open still
// show up; a custom range is closed at its end.
export function rangeListBounds(range: LogRange, now: number): { since: string; until?: string } {
  const { since, until } = rangeWindow(range, now);
  return range.kind === "custom" ? { since, until } : { since };
}

// Hourly for ranges up to 48 hours, daily beyond.
export function bucketFor(range: LogRange): Bucket {
  return rangeMs(range) <= HOURLY_MAX_MS ? "hour" : "day";
}

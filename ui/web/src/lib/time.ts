// Times from the admin API are UTC strings in SQLite's form "YYYY-MM-DD HH:MM:SS" (or ISO strings).

const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

// Parses a server timestamp as UTC. Returns an invalid Date when the text cannot be parsed.
export function parseServerTime(ts: string): Date {
  return new Date(SQLITE_UTC.test(ts) ? `${ts.replace(" ", "T")}Z` : ts);
}

// "just now", "30 s ago", "2 min ago", "3 h ago", "4 d ago". Future times (clock skew) count as now.
export function relativeTime(ts: string, now: number = Date.now()): string {
  const then = parseServerTime(ts).getTime();
  if (Number.isNaN(then)) return ts;
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

// The full local date and time, for tooltips.
export function localTime(ts: string): string {
  const date = parseServerTime(ts);
  return Number.isNaN(date.getTime()) ? ts : date.toLocaleString();
}

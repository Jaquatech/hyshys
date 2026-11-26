// Pure helpers for the Docs page tabs and the Connect guide.

export type DocsTab = "docs" | "history" | "system";

// The tab named in the URL (?tab=history or ?tab=system); no value or an unknown one is the documentation.
export function tabFromParam(value: string | null): DocsTab {
  return value === "history" || value === "system" ? value : "docs";
}

// The ?tab= value for a tab. The documentation is the default, so it has none.
export function tabParam(tab: DocsTab): string | null {
  return tab === "docs" ? null : tab;
}

// A size in bytes as "812 B", "4.2 KB", "13.5 MB" (1024 steps).
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

// "24 hours (1 day)", "1 hour", "72 hours (3 days)".
export function retentionText(hours: number, days: number): string {
  const h = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return hours >= 24 ? `${h} (${days} ${days === 1 ? "day" : "days"})` : h;
}

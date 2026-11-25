// Export of the loaded traffic rows as CSV, in the browser. Metadata columns only: no prompt text, values or keys.
import { modeBadge, resultWord, type TrafficEvent } from "@/lib/log";

// One field per RFC 4180: quoted when it holds a comma, a quote, a CR or an LF, with inner quotes doubled.
// Text that a spreadsheet would run as a formula (starts with = + - @ or a tab) gets a leading apostrophe.
export function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Rows joined with CRLF, and a CRLF after the last row too.
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

export const CSV_HEADER = [
  "id",
  "time",
  "client",
  "model",
  "upstream",
  "status",
  "result",
  "error",
  "error_detail",
  "duration_ms",
  "hits",
  "mode",
];

export function eventsToCsv(events: TrafficEvent[]): string {
  return toCsv([
    CSV_HEADER,
    ...events.map((e) => [
      e.id,
      e.ts,
      e.client,
      e.model,
      e.upstream,
      e.status,
      resultWord(e),
      e.error,
      e.error_detail,
      e.duration_ms,
      e.hits,
      modeBadge(e) === "Relay" ? "relay" : "llm",
    ]),
  ]);
}

// Hands the text to the browser as a file download.
export function downloadCsv(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

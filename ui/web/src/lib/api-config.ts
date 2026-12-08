import { api, ApiError } from "./api";

// Configuration export and import (ui/src/routes/config-transfer.ts, docs/CONFIG-TRANSFER.md).

export type ChangeKind = "added" | "changed" | "removed";

export interface SectionSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  skipped: number;
}

export interface ConfigChange {
  section: string;
  kind: ChangeKind;
  item: string;
  detail: string;
}

export interface ImportResult {
  applied: boolean;
  summary: Record<string, SectionSummary>;
  changes: ConfigChange[];
  warnings: string[];
}

export interface ExportedFile {
  blob: Blob;
  filename: string;
}

// A file over this size is refused by the API (413); the page checks first.
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** Reads a file as text; falls back to FileReader where File.text is missing (older browsers, jsdom). */
export function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file."));
    reader.readAsText(file);
  });
}

// Event that tells other parts of the UI (the sidebar counts) to reload after an import.
export const CONFIG_APPLIED_EVENT = "hyshys:config-applied";

function filenameOf(disposition: string | null): string {
  const match = disposition === null ? null : /filename="?([^";]+)"?/i.exec(disposition);
  return match?.[1] ?? "hyshys-config.json";
}

export async function exportConfig(): Promise<ExportedFile> {
  const res = await fetch("/api/config/export", { method: "GET" });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload: unknown = JSON.parse(await res.text());
      if (typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string") {
        message = payload.error;
      }
    } catch {
      // keep the status text
    }
    throw new ApiError(res.status, message);
  }
  const blob = await res.blob();
  return { blob, filename: filenameOf(res.headers.get("content-disposition")) };
}

export const previewImport = (file: unknown) => api<ImportResult>("POST", "/config/import/preview", file);

export const applyImport = (file: unknown) => api<ImportResult>("POST", "/config/import/apply", file);

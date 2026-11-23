// View helpers for one debug run: its matches (with the original value), rule labels and size.
import { parseMatches, type DebugMatch } from "@/lib/payload";

// A stored match plus the original text it replaced. value is null on rows stored before values were recorded.
export interface MatchView extends DebugMatch {
  value: string | null;
}

// The match objects in the stored list, in order. Same filter as parseMatches, so the indexes line up.
function rawItems(value: unknown): Record<string, unknown>[] {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
}

export function matchViews(value: unknown): MatchView[] {
  const items = rawItems(value);
  return parseMatches(value).map((match, i) => {
    const raw = items[i]?.value;
    return { ...match, value: typeof raw === "string" ? raw : null };
  });
}

// The distinct labels of the matches, in the order they first appear.
export function ruleLabels(matches: MatchView[]): string[] {
  const labels: string[] = [];
  for (const m of matches) {
    if (m.label && !labels.includes(m.label)) labels.push(m.label);
  }
  return labels;
}

// Size of a payload in UTF-8 bytes. Objects are measured as compact JSON, so this is close to the stored size.
export function payloadBytes(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return new TextEncoder().encode(text).length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

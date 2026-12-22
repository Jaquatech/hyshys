// Helpers for the Tester page: request building, label colours and match geometry. Pure, no React.

import { ApiError } from "./api";
import { byteToCharOffsets } from "./offsets";
import type { TestMatch, TestRuleInput } from "./types";

export const MAX_TEXT_BYTES = 100_000;
export const MAX_DRAFT_RULES = 5;
export const LIVE_DEBOUNCE_MS = 300;
export const HIGHLIGHT_CLASSES = 6;

export const SAMPLE_TEXT = `Hei, I am Jan Virtanen. Please write to jan.virtanen@example.fi or call the office at 10.0.0.12.
Invoice payment goes to IBAN FI21 1234 5600 0007 85, reference 2024-118.
`;

export interface PlaygroundSample {
  id: string;
  name: string;
  description?: string;
  text: string;
  builtin: boolean;
}

export const BUILTIN_SAMPLES: readonly PlaygroundSample[] = [
  {
    id: "builtin-fi-invoice",
    name: "Finnish invoice & contact",
    description: "Name, email, internal IP, IBAN, and invoice reference.",
    text: SAMPLE_TEXT,
    builtin: true,
  },
  {
    id: "builtin-fi-hr",
    name: "Nordic HR note (FI / SE)",
    description: "Finnish HETU, Swedish personnummer, phone, and business ID.",
    text: `HR onboarding note (fictional):
Employee: Matti Meikäläinen, HETU 131052-308T, phone +358 40 123 4567.
Contractor in Sweden: Anna Lindberg, personnummer 19850709-9805, company Y-tunnus 1572860-0.
`,
    builtin: true,
  },
  {
    id: "builtin-eu-tax",
    name: "EU VAT & bank transfer",
    description: "German, French, and Spanish VAT IDs with IBAN and BIC.",
    text: `Vendor settlement (fictional):
Germany GmbH VAT DE123456789, France SAS VAT FR40303265045, Spain SL VAT ESA12345674.
Please pay to IBAN DE89 3704 0044 0532 0130 00 (BIC COBADEFFXXX).
`,
    builtin: true,
  },
  {
    id: "builtin-secrets",
    name: "Developer secrets & keys",
    description: "API key, AWS key, JWT, and password assignment.",
    text: `Debug snippet (fictional):
export OPENAI_API_KEY="sk-fictional0123456789abcdef0123456789"
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U
password = "correct-horse-battery-staple"
`,
    builtin: true,
  },
  {
    id: "builtin-telecom",
    name: "Telecom identifiers",
    description: "IMEI, IMSI, MSISDN, and support ticket email.",
    text: `SIM provisioning ticket (fictional):
Subscriber email: support.test@example.eu, MSISDN +358401234567.
Device IMEI: 490154203237518, IMSI: 244051234567890.
`,
    builtin: true,
  },
  {
    id: "builtin-nordveil-sales",
    name: "Nordveil sales JSON",
    description: "Relay-style JSON payload with customer PII and order amounts.",
    text: JSON.stringify(
      {
        order_id: "ORD-2026-0412",
        customer: "Aino Korhonen",
        email: "aino.korhonen@example.fi",
        phone: "+358 50 987 6543",
        iban: "FI21 1234 5600 0007 85",
        country: "FI",
        amount_eur: 1490.5,
      },
      null,
      2,
    ),
    builtin: true,
  },
];

export const CUSTOM_SAMPLES_KEY = "hyshys:playground-samples";

export function loadCustomSamples(): PlaygroundSample[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CUSTOM_SAMPLES_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is { id: string; name: string; text: string; description?: string } =>
          typeof x === "object" &&
          x !== null &&
          typeof (x as { id?: unknown }).id === "string" &&
          typeof (x as { name?: unknown }).name === "string" &&
          typeof (x as { text?: unknown }).text === "string",
      )
      .map((x) => ({ id: x.id, name: x.name, description: x.description, text: x.text, builtin: false }));
  } catch {
    return [];
  }
}

export function saveCustomSamples(samples: readonly PlaygroundSample[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    const data = samples.filter((s) => !s.builtin).map(({ id, name, description, text }) => ({ id, name, description, text }));
    localStorage.setItem(CUSTOM_SAMPLES_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// Upper-cases the label, turns spaces and hyphens into "_" and drops anything that is not A-Z, 0-9 or "_".
// "my label!" becomes "MY_LABEL".
export function coerceLabel(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, "_").replace(/[^A-Z0-9_]/g, "");
}

// Engine time: plain microseconds below 1 ms, milliseconds from 1000 µs up.
export function formatDuration(micros: number): string {
  if (micros >= 1000) return `${(micros / 1000).toFixed(2)} ms`;
  return `${micros} µs`;
}

// Draft rows from the Try mode editor. Each row is one custom rule that the engine compiles on the fly.
export interface DraftRule {
  id: number;
  name: string;
  kind: "regex" | "keyword";
  pattern: string;
  label: string;
}

let draftSeq = 0;
export function newDraftRule(): DraftRule {
  draftSeq += 1;
  return { id: draftSeq, name: "", kind: "regex", pattern: "", label: "" };
}

// Rows without a pattern are not sent. A missing name falls back to the label.
export function draftsToRules(drafts: readonly DraftRule[]): TestRuleInput[] {
  return drafts
    .filter((d) => d.pattern.trim() !== "")
    .map((d, i) => ({
      name: d.name.trim() || d.label || `draft ${i + 1}`,
      kind: d.kind,
      pattern: d.pattern,
      label: d.label,
    }));
}

// Colour index (0..5) per label, in order of first appearance. Same label, same highlight class.
export function labelColors(matches: readonly Pick<TestMatch, "label">[]): Map<string, number> {
  const colors = new Map<string, number>();
  for (const m of matches) {
    if (!colors.has(m.label)) colors.set(m.label, colors.size % HIGHLIGHT_CLASSES);
  }
  return colors;
}

export function highlightClass(colorIndex: number): string {
  return `hl-${colorIndex % HIGHLIGHT_CLASSES}`;
}

// A match that can be drawn: valid character offsets into the text, no overlap with an earlier one.
export interface CharMatch extends TestMatch {
  // Index into the original matches array (the response order), used for hover links.
  index: number;
  charStart: number;
  charEnd: number;
}

// Converts the engine's UTF-8 byte offsets to character offsets and drops invalid or overlapping matches.
// Result is sorted by start.
export function toCharMatches(text: string, matches: readonly TestMatch[]): CharMatch[] {
  const bytes = byteLength(text);
  const indexed = matches
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.start < m.end && m.end <= bytes);
  if (indexed.length === 0) return [];

  const converted = byteToCharOffsets(
    text,
    indexed.map(({ m }) => m),
  );
  const result: CharMatch[] = [];
  const order = indexed
    .map((item, i) => ({ index: item.index, match: converted[i] }))
    .sort((a, b) => a.match.start - b.match.start);

  let cursor = 0;
  for (const { index, match } of order) {
    if (match.start >= match.end || match.start < cursor) continue;
    result.push({ ...matches[index], index, charStart: match.start, charEnd: match.end });
    cursor = match.end;
  }
  return result;
}

export interface CleanedSegment {
  text: string;
  // Set for placeholder segments: the label that produced the placeholder.
  label?: string;
}

// Splits the cleaned text around the placeholders the engine inserted, so they can be coloured.
export function segmentCleaned(cleaned: string, matches: readonly TestMatch[]): CleanedSegment[] {
  const labelByPlaceholder = new Map<string, string>();
  for (const m of matches) {
    if (m.placeholder !== "" && !labelByPlaceholder.has(m.placeholder)) {
      labelByPlaceholder.set(m.placeholder, m.label);
    }
  }
  if (labelByPlaceholder.size === 0) return [{ text: cleaned }];

  // Longest first so that a placeholder that contains another one wins.
  const alternatives = [...labelByPlaceholder.keys()]
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(alternatives.join("|"), "g");

  const segments: CleanedSegment[] = [];
  let last = 0;
  for (const found of cleaned.matchAll(pattern)) {
    const at = found.index ?? 0;
    if (at > last) segments.push({ text: cleaned.slice(last, at) });
    segments.push({ text: found[0], label: labelByPlaceholder.get(found[0]) });
    last = at + found[0].length;
  }
  if (last < cleaned.length) segments.push({ text: cleaned.slice(last) });
  return segments;
}

// Message for a failed run. A 502 from /api/test means the proxy's debug listener is not answering.
export function describeTestError(err: unknown): string {
  if (err instanceof ApiError && err.status === 502) {
    return "Debug listener not reachable, is the proxy running?";
  }
  if (err instanceof Error && err.message !== "") return err.message;
  return "The test run failed.";
}

// Copies text with the async clipboard API. Returns false when the API is missing or refuses.
export async function copyToClipboard(text: string): Promise<boolean> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

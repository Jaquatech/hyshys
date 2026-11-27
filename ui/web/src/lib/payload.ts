// Helpers for the debug payloads. The API returns JSON columns parsed, but a column that was not valid
// JSON arrives as a raw string; both cases are handled here.

// One match as the debug listener stores it (proxy scrub.go, matchRecord). Offsets are UTF-8 bytes.
export interface DebugMatch {
  message: number | null;
  rule_name: string;
  label: string;
  placeholder: string;
  start: number;
  end: number;
  part: number | null;
  // Which text field of the message: content, name, tool_arguments, function_arguments, user. Absent on old rows.
  field?: string;
  // Index of the tool call, for tool_arguments.
  call?: number;
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Text for a payload column: objects and arrays as JSON with 2-space indent. A plain string is shown as is,
// unless it holds a JSON object or array (then it is pretty printed too).
export function formatPayload(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") {
    const parsed = tryParse(value);
    return typeof parsed === "object" && parsed !== null ? JSON.stringify(parsed, null, 2) : value;
  }
  return JSON.stringify(value, null, 2);
}

function asObject(value: unknown): Record<string, unknown> | null {
  const parsed = typeof value === "string" ? tryParse(value) : value;
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

// The stored matches as a list. Rows from before matches were recorded give an empty list.
export function parseMatches(value: unknown): DebugMatch[] {
  const parsed = typeof value === "string" ? tryParse(value) : value;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({
      message: numOrNull(item.message),
      rule_name: str(item.rule_name),
      label: str(item.label),
      placeholder: str(item.placeholder),
      start: num(item.start, 0),
      end: num(item.end, 0),
      part: numOrNull(item.part),
      ...(typeof item.field === "string" && item.field !== "" ? { field: item.field } : {}),
      ...(numOrNull(item.call) !== null ? { call: numOrNull(item.call) as number } : {}),
    }));
}

// The original text a match was found in, read from the original request: the message's string content, or
// the text of its part. Returns null when the request does not have that text.
export function matchValue(original: unknown, match: DebugMatch): string | null {
  const request = asObject(original);
  const messages = request?.messages;
  if (!Array.isArray(messages) || match.message === null) return null;
  const message = asObject(messages[match.message]);
  if (!message) return null;

  let text: string | null = null;
  if (typeof message.content === "string" && match.part === null) {
    text = message.content;
  } else if (Array.isArray(message.content) && match.part !== null) {
    const part = asObject(message.content[match.part]);
    text = part && typeof part.text === "string" ? part.text : null;
  }
  if (text === null) return null;

  // Offsets are UTF-8 bytes, so slice the encoded text and decode the piece.
  const bytes = new TextEncoder().encode(text);
  if (match.start < 0 || match.end > bytes.length || match.end < match.start) return null;
  return new TextDecoder().decode(bytes.slice(match.start, match.end));
}

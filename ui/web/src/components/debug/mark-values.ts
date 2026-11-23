// Finds the matched values inside a payload text, by their text (not by byte offsets) and splits the text
// into marked and unmarked pieces for rendering.

export interface TextSegment {
  text: string;
  marked: boolean;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The forms a value can take in the pretty-printed payload: as it is, and as JSON string content
// (quotes, backslashes and control characters escaped). Longest first, so the longer form wins.
export function needlesFor(values: string[]): string[] {
  const forms = new Set<string>();
  for (const value of values) {
    if (value === "") continue;
    forms.add(value);
    const escaped = JSON.stringify(value).slice(1, -1);
    if (escaped !== "") forms.add(escaped);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

export function markSegments(text: string, values: string[]): TextSegment[] {
  const needles = needlesFor(values);
  if (needles.length === 0 || text === "") return [{ text, marked: false }];

  const pattern = new RegExp(needles.map(escapeRegExp).join("|"), "g");
  const segments: TextSegment[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index ?? 0;
    if (start > last) segments.push({ text: text.slice(last, start), marked: false });
    segments.push({ text: found[0], marked: true });
    last = start + found[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), marked: false });
  return segments;
}

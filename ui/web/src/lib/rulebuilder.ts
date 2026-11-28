import type { TestRuleInput } from "./types";

// Turns the guided builder's answers into rule patterns. Pure: no fetch, no React.
// Every pattern uses only syntax that JavaScript and Go's RE2 both accept, so the engine check agrees with the preview.

export type Choice = "words" | "format" | "markers" | "prefix" | "advanced";

export const LABEL_MAX = 24;
export const NAME_MAX = 80;
export const WORDS_MAX = 50;
// A list kept as one rule (a deny list): at most this many phrases and this many characters in all.
export const LIST_MAX = 5000;
export const LIST_MAX_CHARS = 20000;
export const PREFIX_LENGTH_MAX = 100;
const KEYWORD_MAX_BYTES = 200;
const LABEL_RE = /^[A-Z][A-Z0-9_]{0,23}$/;
const LABEL_HINT = "Label must start with A-Z and use only A-Z, 0-9 and _ (up to 24 characters).";

const REGEX_META = /[\\^$.|?*+()[\]{}]/g;

export function escapeRegex(text: string): string {
  return text.replace(REGEX_META, "\\$&");
}

// Turns a label typed by the user into the allowed form: uppercase, anything outside A-Z 0-9 _ becomes _,
// leading characters before the first letter are dropped, and the result is at most 24 characters.
export function coerceLabel(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .replace(/^[^A-Z]+/, "")
    .slice(0, LABEL_MAX);
}

// The label suggested for a rule name. Falls back to CUSTOM when the name has no usable characters.
export function suggestLabel(name: string): string {
  return coerceLabel(name) || "CUSTOM";
}

type CharKind = "letter" | "digit" | "other";

function kindOf(ch: string): CharKind {
  if (/^[A-Za-z]$/.test(ch)) return "letter";
  if (/^[0-9]$/.test(ch)) return "digit";
  return "other";
}

// Builds a pattern from an example such as PROJ-1234: a run of ASCII letters becomes [A-Za-z]{n}, a run of
// digits \d{n}, and every other character is escaped. A word boundary goes on each end that is a word character,
// so PROJ-1234 does not match inside PROJ-12345.
// Letters match either case by design: the example shows a shape, not a literal, so proj-9876 matches as well.
// Returns null for an empty example.
export function regexFromExample(example: string): string | null {
  const chars = Array.from(example.trim());
  if (chars.length === 0) return null;

  let out = "";
  for (let i = 0; i < chars.length; ) {
    const kind = kindOf(chars[i]);
    let j = i + 1;
    if (kind !== "other") {
      while (j < chars.length && kindOf(chars[j]) === kind) j++;
    }
    const run = j - i;
    if (kind === "letter") out += run === 1 ? "[A-Za-z]" : `[A-Za-z]{${run}}`;
    else if (kind === "digit") out += run === 1 ? "\\d" : `\\d{${run}}`;
    else out += escapeRegex(chars[i]);
    i = j;
  }

  if (/^\w$/.test(chars[0])) out = `\\b${out}`;
  if (/^\w$/.test(chars[chars.length - 1])) out = `${out}\\b`;
  return out;
}

// Text from the start marker to the next end marker on the same line. Null when either marker is blank.
export function markersPattern(start: string, end: string): string | null {
  if (start.trim() === "" || end.trim() === "") return null;
  return `${escapeRegex(start)}[^\\n]*?${escapeRegex(end)}`;
}

// A word that starts with the prefix, followed by at least minLength characters of letters, digits, _ or -.
// A word boundary goes before the prefix when it starts with a word character. Null when the input is invalid.
export function prefixPattern(prefix: string, minLength: number): string | null {
  if (prefix.trim() === "") return null;
  if (!Number.isInteger(minLength) || minLength < 1 || minLength > PREFIX_LENGTH_MAX) return null;
  const boundary = /^\w/.test(prefix) ? "\\b" : "";
  return `${boundary}${escapeRegex(prefix)}[A-Za-z0-9_-]{${minLength},}`;
}

const LOOKAROUND_MESSAGE =
  "Lookahead and lookbehind, such as (?=...) or (?!...), are not supported: the proxy engine (Go RE2) rejects them.";
const NAMED_GROUP_MESSAGE = "Named groups, such as (?<name>...), are not supported here. Use (?:...) for grouping.";
const BACKREF_MESSAGE = "Back-references such as \\1 are not supported: the proxy engine (Go RE2) rejects them.";

// Returns a message for syntax the proxy engine (Go RE2) rejects, or null. Escaped characters and
// characters inside [...] are skipped, so \(?= and [(?=] are not flagged.
export function unsupportedSyntax(pattern: string): string | null {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      const next = pattern[i + 1] ?? "";
      if (next >= "1" && next <= "9") return BACKREF_MESSAGE;
      i++;
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") {
      inClass = true;
      continue;
    }
    if (c === "(" && pattern[i + 1] === "?") {
      const rest = pattern.slice(i + 2, i + 4);
      if (rest.startsWith("=") || rest.startsWith("!") || rest.startsWith("<=") || rest.startsWith("<!")) {
        return LOOKAROUND_MESSAGE;
      }
      if (rest.startsWith("<")) return NAMED_GROUP_MESSAGE;
    }
  }
  return null;
}

export interface ParsedWords {
  words: string[];
  error: string | null;
}

// Splits the textarea into words: trims each line, drops blank lines and repeats (ignoring case).
export function parseWords(text: string, asOne = false): ParsedWords {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const line of text.split("\n")) {
    const word = line.trim();
    if (word === "") continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  if (words.length === 0) return { words, error: "Enter at least one word." };
  if (asOne) {
    if (words.length > LIST_MAX) return { words, error: `Enter at most ${LIST_MAX} phrases.` };
    if (words.join("\n").length > LIST_MAX_CHARS) {
      return { words, error: `The list must be at most ${LIST_MAX_CHARS} characters.` };
    }
  } else if (words.length > WORDS_MAX) {
    return { words, error: `Enter at most ${WORDS_MAX} words at a time, or tick "Keep as one rule" for a longer list.` };
  }
  const tooLong = words.find((w) => new TextEncoder().encode(w).length > KEYWORD_MAX_BYTES);
  if (tooLong !== undefined) return { words, error: `Each word must be at most ${KEYWORD_MAX_BYTES} bytes.` };
  return { words, error: null };
}

// The answers from the builder's details step. `name` and `label` are the effective values (suggested or typed).
export interface BuilderInput {
  choice: Choice;
  editing: boolean;
  name: string;
  label: string;
  words: string;
  // Words only: keep all lines as one keyword rule (a deny list) instead of one rule per word.
  asOne?: boolean;
  regex: string;
  startMarker: string;
  endMarker: string;
  prefix: string;
  minLength: string;
  pattern: string;
}

export interface DraftResult {
  drafts: TestRuleInput[];
  error: string | null;
}

// Builds the rules the answers describe. Words make one keyword rule per word, named after the word, all with
// the same label; with asOne they make one keyword rule holding every line (a deny list) under the typed name. When editing, the one word is the rule itself and keeps the typed name. Every other choice
// makes one regex rule. Returns the first problem as `error`, with no drafts.
export function buildDrafts(input: BuilderInput): DraftResult {
  const fail = (error: string): DraftResult => ({ drafts: [], error });
  const label = input.label;
  if (!LABEL_RE.test(label)) return fail(LABEL_HINT);

  if (input.choice === "words") {
    const { words, error } = parseWords(input.words, input.asOne === true);
    if (error) return fail(error);
    if (input.editing || input.asOne) {
      if (input.editing && words.length !== 1 && !input.asOne) {
        return fail('Editing changes one word. Tick "Keep as one rule" to keep several lines, or create a new rule.');
      }
      const pattern = words.join("\n");
      return checkName(input.name, (name) => ({ drafts: [{ name, kind: "keyword", pattern, label }], error: null }));
    }
    const drafts = words.map((word): TestRuleInput => ({
      name: word.slice(0, NAME_MAX),
      kind: "keyword",
      pattern: word,
      label,
    }));
    return { drafts, error: null };
  }

  const built = regexFor(input);
  if (typeof built !== "string") return fail(built.error);
  const pattern = built;
  return checkName(input.name, (name) => ({ drafts: [{ name, kind: "regex", pattern, label }], error: null }));
}

// The regex for a non-word choice, or the error to show when its details are not usable.
function regexFor(input: BuilderInput): string | { error: string } {
  switch (input.choice) {
    case "format": {
      const pattern = input.regex.trim();
      return pattern === "" ? { error: "Type an example, like PROJ-1234." } : pattern;
    }
    case "markers": {
      const pattern = markersPattern(input.startMarker, input.endMarker);
      return pattern ?? { error: "Enter both the start marker and the end marker." };
    }
    case "prefix": {
      const pattern = prefixPattern(input.prefix, Number(input.minLength.trim()));
      return pattern ?? { error: `Enter a prefix and a minimum length from 1 to ${PREFIX_LENGTH_MAX}.` };
    }
    case "advanced": {
      const pattern = input.pattern.trim();
      if (pattern === "") return { error: "Enter a regular expression." };
      const unsupported = unsupportedSyntax(pattern);
      return unsupported === null ? pattern : { error: unsupported };
    }
    case "words":
      return { error: "Words are built separately." };
  }
}

function checkName(raw: string, build: (name: string) => DraftResult): DraftResult {
  const name = raw.trim();
  if (name === "" || name.length > NAME_MAX) return { drafts: [], error: `Name must be 1 to ${NAME_MAX} characters.` };
  return build(name);
}

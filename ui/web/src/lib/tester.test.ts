import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import {
  coerceLabel,
  describeTestError,
  draftsToRules,
  formatDuration,
  labelColors,
  segmentCleaned,
  toCharMatches,
} from "./tester";
import type { TestMatch } from "./types";

function match(overrides: Partial<TestMatch>): TestMatch {
  return { rule_name: "Email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 0, end: 0, value: "", ...overrides };
}

describe("coerceLabel", () => {
  it.each([
    ["my label!", "MY_LABEL"],
    ["email", "EMAIL"],
    ["card-number", "CARD_NUMBER"],
    ["ab12_x", "AB12_X"],
    ["ä-ö!?", "_"],
    ["", ""],
  ])("turns %j into %j", (input, want) => {
    expect(coerceLabel(input)).toBe(want);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0 µs"],
    [999, "999 µs"],
    [1000, "1.00 ms"],
    [1234, "1.23 ms"],
  ])("formats %d µs as %j", (micros, want) => {
    expect(formatDuration(micros)).toBe(want);
  });
});

describe("draftsToRules", () => {
  it("drops rows without a pattern and falls back to the label for the name", () => {
    const rules = draftsToRules([
      { id: 1, name: "", kind: "regex", pattern: "a+", label: "AAA" },
      { id: 2, name: "skip", kind: "keyword", pattern: "  ", label: "BBB" },
      { id: 3, name: " Named ", kind: "keyword", pattern: "word", label: "WORD" },
    ]);

    expect(rules).toEqual([
      { name: "AAA", kind: "regex", pattern: "a+", label: "AAA" },
      { name: "Named", kind: "keyword", pattern: "word", label: "WORD" },
    ]);
  });
});

describe("labelColors", () => {
  it("numbers labels by first appearance and wraps after six", () => {
    const labels = ["A", "B", "A", "C", "D", "E", "F", "G"];
    const colors = labelColors(labels.map((label) => ({ label })));

    expect(colors.get("A")).toBe(0);
    expect(colors.get("B")).toBe(1);
    expect(colors.get("F")).toBe(5);
    expect(colors.get("G")).toBe(0);
  });
});

describe("toCharMatches", () => {
  it("converts byte offsets and keeps the response index", () => {
    const text = "é jan@x.fi";
    // "é" is 2 bytes and the space 1 byte: the email starts at byte 3 and is 8 bytes long.
    const rows = toCharMatches(text, [match({ start: 3, end: 11 })]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ index: 0, charStart: 2, charEnd: 10 });
  });

  it.each([
    ["negative start", { start: -1, end: 2 }],
    ["end past the text", { start: 0, end: 999 }],
    ["empty range", { start: 2, end: 2 }],
    ["reversed range", { start: 4, end: 2 }],
    ["fractional offset", { start: 0.5, end: 2 }],
  ])("skips a match with %s", (_name, offsets) => {
    expect(toCharMatches("abcdef", [match(offsets)])).toEqual([]);
  });

  it("returns valid matches sorted by start and skips overlaps", () => {
    const rows = toCharMatches("abcdefgh", [
      match({ start: 4, end: 6, label: "B" }),
      match({ start: 0, end: 3, label: "A" }),
      match({ start: 2, end: 5, label: "C" }),
    ]);

    expect(rows.map((r) => [r.index, r.charStart, r.charEnd])).toEqual([
      [1, 0, 3],
      [0, 4, 6],
    ]);
  });
});

describe("segmentCleaned", () => {
  it("splits the cleaned text around placeholders and labels them", () => {
    const segments = segmentCleaned("mail <EMAIL_1> or <IPV4_1>.", [
      match({ placeholder: "<EMAIL_1>", label: "EMAIL" }),
      match({ placeholder: "<IPV4_1>", label: "IPV4" }),
    ]);

    expect(segments).toEqual([
      { text: "mail " },
      { text: "<EMAIL_1>", label: "EMAIL" },
      { text: " or " },
      { text: "<IPV4_1>", label: "IPV4" },
      { text: "." },
    ]);
  });

  it("returns the text as one plain segment without matches", () => {
    expect(segmentCleaned("nothing", [])).toEqual([{ text: "nothing" }]);
  });
});

describe("describeTestError", () => {
  it.each([
    ["502", new ApiError(502, "bad gateway"), "Debug listener not reachable, is the proxy running?"],
    ["other status", new ApiError(500, "boom"), "boom"],
    ["plain error", new Error("offline"), "offline"],
    ["unknown value", "nope", "The test run failed."],
  ])("describes a %s", (_name, err, want) => {
    expect(describeTestError(err)).toBe(want);
  });
});

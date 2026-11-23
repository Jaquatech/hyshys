import { describe, expect, it } from "vitest";
import { formatPayload, matchValue, parseMatches } from "./payload";

describe("formatPayload", () => {
  it("pretty prints objects with two spaces", () => {
    expect(formatPayload({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}');
  });

  it("pretty prints a raw string that holds JSON", () => {
    expect(formatPayload('{"a":1}')).toBe('{\n  "a": 1\n}');
  });

  it("shows a plain string as it is", () => {
    expect(formatPayload("not json {")).toBe("not json {");
  });

  it("gives an empty text for a missing value", () => {
    expect(formatPayload(null)).toBe("");
    expect(formatPayload(undefined)).toBe("");
  });
});

describe("parseMatches", () => {
  const match = { message: 0, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 5, end: 21, part: null };

  it("reads a parsed list and a raw JSON string the same way", () => {
    expect(parseMatches([match])).toEqual([match]);
    expect(parseMatches(JSON.stringify([match]))).toEqual([match]);
  });

  it("returns no matches for an old row or invalid JSON", () => {
    expect(parseMatches(null)).toEqual([]);
    expect(parseMatches("garbage")).toEqual([]);
    expect(parseMatches({ not: "a list" })).toEqual([]);
  });

  it("drops entries that are not objects and fills missing fields", () => {
    expect(parseMatches([null, 3, { rule_name: "x" }])).toEqual([
      { message: null, rule_name: "x", label: "", placeholder: "", start: 0, end: 0, part: null },
    ]);
  });
});

describe("matchValue", () => {
  const original = {
    messages: [
      { role: "user", content: "Mail anna@example.com" },
      { role: "user", content: [{ type: "text", text: "Hei ärlig bo@example.org" }] },
    ],
  };

  it("reads the matched text of a string content", () => {
    const m = { message: 0, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 5, end: 21, part: null };
    expect(matchValue(original, m)).toBe("anna@example.com");
  });

  it("reads the matched text of an array part, using UTF-8 byte offsets", () => {
    const text = "Hei ärlig bo@example.org";
    const bytes = new TextEncoder().encode(text);
    const start = new TextEncoder().encode("Hei ärlig ").length;
    const m = { message: 1, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_2>", start, end: bytes.length, part: 0 };
    expect(matchValue(original, m)).toBe("bo@example.org");
  });

  it("returns null when the original text is not there", () => {
    const m = { message: 0, rule_name: "x", label: "X", placeholder: "", start: 0, end: 3, part: 0 };
    expect(matchValue("not json", m)).toBeNull();
    expect(matchValue(original, { ...m, message: 9 })).toBeNull();
    expect(matchValue(original, { ...m, start: 0, end: 999 })).toBeNull();
  });
});

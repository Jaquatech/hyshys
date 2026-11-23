import { describe, expect, it } from "vitest";
import { markSegments } from "./mark-values";

describe("markSegments", () => {
  it("marks the value inside the text and keeps the rest", () => {
    expect(markSegments("Mail anna@example.com now", ["anna@example.com"])).toEqual([
      { text: "Mail ", marked: false },
      { text: "anna@example.com", marked: true },
      { text: " now", marked: false },
    ]);
  });

  it("marks the JSON-escaped form of a value that has quotes", () => {
    const text = '{\n  "content": "say \\"hi\\""\n}';
    const marked = markSegments(text, ['say "hi"']).filter((s) => s.marked);
    expect(marked.map((s) => s.text)).toEqual(['say \\"hi\\"']);
  });

  it("treats the value as plain text, not as a pattern", () => {
    expect(markSegments("axb a.b", ["a.b"]).filter((s) => s.marked).map((s) => s.text)).toEqual(["a.b"]);
  });

  it("prefers the longer of two overlapping values", () => {
    expect(markSegments("anna@example.com", ["anna", "anna@example.com"])).toEqual([
      { text: "anna@example.com", marked: true },
    ]);
  });

  it("gives the text unmarked when there is nothing to mark", () => {
    expect(markSegments("plain", [])).toEqual([{ text: "plain", marked: false }]);
    expect(markSegments("plain", [""])).toEqual([{ text: "plain", marked: false }]);
  });
});

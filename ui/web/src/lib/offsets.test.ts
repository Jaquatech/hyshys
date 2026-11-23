import { describe, expect, it } from "vitest";
import { byteToCharOffsets } from "./offsets";

// Helper: a match as the Go engine reports it (UTF-8 byte offsets).
const at = (start: number, end: number) => ({ start, end });

describe("byteToCharOffsets", () => {
  it("leaves ASCII offsets unchanged", () => {
    const text = "mail jan@x.fi now";
    const [m] = byteToCharOffsets(text, [at(5, 13)]);
    expect(m).toEqual({ start: 5, end: 13 });
    expect(text.slice(m.start, m.end)).toBe("jan@x.fi");
  });

  it("counts a 2-byte character before the match once", () => {
    // "ä" is 2 bytes in UTF-8 but 1 UTF-16 unit; the email starts at byte 7 and char 6.
    const text = "Hei ä jan@x.fi";
    const [m] = byteToCharOffsets(text, [at(7, 15)]);
    expect(m).toEqual({ start: 6, end: 14 });
    expect(text.slice(m.start, m.end)).toBe("jan@x.fi");
  });

  it("counts an emoji (4 bytes, 2 UTF-16 units) before the match", () => {
    const text = "😀 a@b.fi";
    const [m] = byteToCharOffsets(text, [at(5, 11)]);
    expect(m).toEqual({ start: 3, end: 9 });
    expect(text.slice(m.start, m.end)).toBe("a@b.fi");
  });

  it("handles CJK characters (3 bytes each)", () => {
    const text = "漢 a";
    const [m] = byteToCharOffsets(text, [at(4, 5)]);
    expect(m).toEqual({ start: 2, end: 3 });
    expect(text.slice(m.start, m.end)).toBe("a");
  });

  it("keeps the order of the matches and their other fields", () => {
    const text = "ä 10.0.0.1 ö jan@x.fi";
    const matches = [
      { rule_name: "IPv4 address", start: 3, end: 11 },
      { rule_name: "Email address", start: 15, end: 23 },
    ];
    const out = byteToCharOffsets(text, matches);
    expect(out.map((m) => m.rule_name)).toEqual(["IPv4 address", "Email address"]);
    expect(text.slice(out[0].start, out[0].end)).toBe("10.0.0.1");
    expect(text.slice(out[1].start, out[1].end)).toBe("jan@x.fi");
  });

  it("clamps offsets outside the text to 0 and the text length", () => {
    const text = "ä ab";
    const [m] = byteToCharOffsets(text, [at(-5, 999)]);
    expect(m).toEqual({ start: 0, end: text.length });
  });

  it("returns an empty list for no matches", () => {
    expect(byteToCharOffsets("anything", [])).toEqual([]);
  });
});

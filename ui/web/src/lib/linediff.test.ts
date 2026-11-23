import { describe, expect, it } from "vitest";
import { lineDiff } from "./linediff";

const changedOf = (lines: { changed: boolean }[]) => lines.map((l) => l.changed);

describe("lineDiff", () => {
  it("flags nothing for identical texts", () => {
    const diff = lineDiff("a\nb\nc", "a\nb\nc");

    expect(changedOf(diff.left)).toEqual([false, false, false]);
    expect(changedOf(diff.right)).toEqual([false, false, false]);
  });

  it("flags one changed line on both sides", () => {
    const diff = lineDiff("a\nb\nc", "a\nX\nc");

    expect(changedOf(diff.left)).toEqual([false, true, false]);
    expect(changedOf(diff.right)).toEqual([false, true, false]);
    expect(diff.right[1].text).toBe("X");
  });

  it("flags added lines on the cleaned side only", () => {
    const diff = lineDiff("a", "a\nb");

    expect(changedOf(diff.left)).toEqual([false]);
    expect(changedOf(diff.right)).toEqual([false, true]);
  });

  it("flags removed lines on the original side only", () => {
    const diff = lineDiff("a\nb", "a");

    expect(changedOf(diff.left)).toEqual([false, true]);
    expect(changedOf(diff.right)).toEqual([false]);
  });

  it("keeps the line texts in order", () => {
    const diff = lineDiff("x\ny", "y\nz");

    expect(diff.left.map((l) => l.text)).toEqual(["x", "y"]);
    expect(diff.right.map((l) => l.text)).toEqual(["y", "z"]);
    expect(changedOf(diff.left)).toEqual([true, false]);
    expect(changedOf(diff.right)).toEqual([false, true]);
  });

  it("never throws when the line counts differ", () => {
    expect(() => lineDiff("", "x\ny\nz")).not.toThrow();
    expect(() => lineDiff("x\ny\nz", "")).not.toThrow();
    expect(() => lineDiff("", "")).not.toThrow();
  });

  it("marks the middle as changed when the tables would be too large", () => {
    const left = Array.from({ length: 3000 }, (_, i) => `left ${i}`).join("\n");
    const right = Array.from({ length: 3000 }, (_, i) => `right ${i}`).join("\n");

    const diff = lineDiff(left, right);

    expect(diff.left.every((l) => l.changed)).toBe(true);
    expect(diff.right.every((l) => l.changed)).toBe(true);
  });
});

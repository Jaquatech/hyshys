import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { HIGHLIGHT_COLORS, HIGHLIGHT_TEXT, highlightStyle } from "./highlight-colors";
import { HIGHLIGHT_CLASSES } from "./tester";

describe("highlight colours", () => {
  it("has six colour pairs, one per highlight index", () => {
    expect(HIGHLIGHT_COLORS).toHaveLength(6);
    expect(HIGHLIGHT_COLORS).toHaveLength(HIGHLIGHT_CLASSES);
  });

  it("uses white text", () => {
    expect(HIGHLIGHT_TEXT).toBe("#ffffff");
  });

  it.each(HIGHLIGHT_COLORS.map((c, i) => [i, c.bg] as const))(
    "gives white text at least 4.5:1 on background %i (%s)",
    (_index, bg) => {
      expect(contrastRatio(HIGHLIGHT_TEXT, bg)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(HIGHLIGHT_COLORS.map((c, i) => [i, c] as const))("styles index %i from the list", (i, color) => {
    const style = highlightStyle(i);
    expect(style.backgroundColor).toBe(color.bg);
    expect(style.color).toBe("#ffffff");
    expect(style.textDecoration).toBe(`underline 2px ${color.underline}`);
  });

  it("wraps the index around the list", () => {
    expect(highlightStyle(HIGHLIGHT_COLORS.length)).toEqual(highlightStyle(0));
  });
});

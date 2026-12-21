import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { HIGHLIGHT_COLORS, HIGHLIGHT_TEXT } from "./highlight-colors";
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
});

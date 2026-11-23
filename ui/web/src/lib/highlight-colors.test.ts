import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { HIGHLIGHT_COLORS } from "./highlight-colors";
import { HIGHLIGHT_CLASSES } from "./tester";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

// The declarations of one .hl-N rule in index.css.
function cssRule(index: number): string {
  const match = new RegExp(`\\.hl-${index}\\s*\\{([^}]*)\\}`).exec(css);
  if (match === null) throw new Error(`no .hl-${index} rule in index.css`);
  return match[1];
}

describe("highlight colours", () => {
  it("has one colour pair per highlight class", () => {
    expect(HIGHLIGHT_COLORS).toHaveLength(HIGHLIGHT_CLASSES);
  });

  it.each(HIGHLIGHT_COLORS.map((c, i) => [i, c.bg] as const))(
    "gives white text at least 4.5:1 on background %i (%s)",
    (_index, bg) => {
      expect(contrastRatio("#ffffff", bg)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("mirrors each background and underline colour in index.css", () => {
    HIGHLIGHT_COLORS.forEach((color, i) => {
      const rule = cssRule(i);
      expect(rule).toMatch(new RegExp(`background-color:\\s*${color.bg}\\b`, "i"));
      expect(rule).toMatch(new RegExp(`underline\\s+2px\\s+${color.underline}\\b`, "i"));
    });
  });

  it("sets white text on every hl-N rule in index.css", () => {
    for (let i = 0; i < HIGHLIGHT_CLASSES; i++) {
      expect(cssRule(i)).toMatch(/color:\s*#ffffff\b/i);
    }
  });
});

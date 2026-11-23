import { describe, expect, it } from "vitest";
import { contrastRatio, relativeLuminance } from "./contrast";

describe("contrastRatio", () => {
  it("is 21 for black on white, in either order", () => {
    expect(Math.abs(contrastRatio("#ffffff", "#000000") - 21)).toBeLessThan(0.01);
    expect(Math.abs(contrastRatio("#000000", "#ffffff") - 21)).toBeLessThan(0.01);
  });

  it("is 1 for a colour against itself", () => {
    expect(contrastRatio("#3ddc97", "#3ddc97")).toBeCloseTo(1, 10);
  });

  it("matches the known pair #767676 on white (4.54:1)", () => {
    expect(Math.abs(contrastRatio("#767676", "#ffffff") - 4.54)).toBeLessThan(0.01);
  });

  it("has zero luminance for black and one for white", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(Math.abs(relativeLuminance("#ffffff") - 1)).toBeLessThan(1e-9);
  });

  it("rejects anything that is not #rrggbb", () => {
    expect(() => contrastRatio("#fff", "#000000")).toThrow();
    expect(() => contrastRatio("white", "#000000")).toThrow();
  });
});

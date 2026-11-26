import { describe, expect, it } from "vitest";
import { formatBytes, retentionText, tabFromParam, tabParam } from "./docs-model";

describe("docs tabs in the URL", () => {
  it("knows history and system and reads everything else as the documentation", () => {
    expect(tabFromParam("history")).toBe("history");
    expect(tabFromParam("system")).toBe("system");
    expect(tabFromParam("docs")).toBe("docs");
    expect(tabFromParam(null)).toBe("docs");
    expect(tabFromParam("nonsense")).toBe("docs");
  });

  it("gives the documentation no parameter", () => {
    expect(tabParam("docs")).toBeNull();
    expect(tabParam("history")).toBe("history");
    expect(tabParam("system")).toBe("system");
  });
});

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [812, "812 B"],
    [1024, "1.0 KB"],
    [4_404_019, "4.2 MB"],
    [250 * 1024 * 1024, "250 MB"],
    [-1, "unknown"],
    [Number.NaN, "unknown"],
  ])("%s is %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe("retentionText", () => {
  it("gives days from one day up", () => {
    expect(retentionText(24, 1)).toBe("24 hours (1 day)");
    expect(retentionText(72, 3)).toBe("72 hours (3 days)");
    expect(retentionText(1, 0)).toBe("1 hour");
  });
});

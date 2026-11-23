import { describe, expect, it } from "vitest";
import { parseServerTime, relativeTime } from "./time";

// A fixed "now" so the relative labels do not depend on the clock.
const NOW = Date.parse("2026-01-10T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString().slice(0, 19).replace("T", " ");

describe("relativeTime", () => {
  it.each([
    [2_000, "just now"],
    [30_000, "30 s ago"],
    [2 * 60_000, "2 min ago"],
    [3 * 3_600_000, "3 h ago"],
    [2 * 86_400_000, "2 d ago"],
  ])("formats %i ms ago as %s", (ms, expected) => {
    expect(relativeTime(ago(ms), NOW)).toBe(expected);
  });

  it("treats a time in the future (clock skew) as just now", () => {
    expect(relativeTime(ago(-60_000), NOW)).toBe("just now");
  });

  it("returns the input when it is not a time", () => {
    expect(relativeTime("not a time", NOW)).toBe("not a time");
  });
});

describe("parseServerTime", () => {
  it("reads SQLite UTC text as UTC", () => {
    expect(parseServerTime("2026-01-10 12:00:00").toISOString()).toBe("2026-01-10T12:00:00.000Z");
  });
});

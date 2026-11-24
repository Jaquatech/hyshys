import { describe, expect, it } from "vitest";
import { bucketFor, DEFAULT_RANGE, type LogRange, logRangeToParams, parseLogRange, rangeListBounds, rangeWindow } from "./log-range";

const NOW = Date.parse("2026-11-24T14:00:00Z");
const custom = (from: string, to: string): LogRange => ({ kind: "custom", from, to });

describe("the range in the URL", () => {
  it.each([
    ["range=1h", { kind: "preset", preset: "1h" }],
    ["range=30d", { kind: "preset", preset: "30d" }],
    ["range=nope", DEFAULT_RANGE],
    ["", DEFAULT_RANGE],
    ["from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z", custom("2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z")],
    // A custom range needs both ends, in order, and valid times.
    ["from=2026-11-20T00:00:00Z", DEFAULT_RANGE],
    ["from=2026-11-21T00:00:00Z&to=2026-11-20T00:00:00Z", DEFAULT_RANGE],
    ["from=soon&to=later", DEFAULT_RANGE],
  ])("reads %s", (query, range) => {
    expect(parseLogRange(new URLSearchParams(query))).toEqual(range);
  });

  it("writes a preset as range=, and a custom range as from= and to=", () => {
    expect(logRangeToParams({ kind: "preset", preset: "7d" }).toString()).toBe("range=7d");
    expect(logRangeToParams(custom("2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z")).toString()).toBe(
      "from=2026-11-20T00%3A00%3A00.000Z&to=2026-11-21T00%3A00%3A00.000Z",
    );
  });
});

describe("the window of the range", () => {
  it("ends a preset at now and starts it the preset's length before", () => {
    expect(rangeWindow({ kind: "preset", preset: "24h" }, NOW)).toEqual({
      since: "2026-11-23T14:00:00.000Z",
      until: "2026-11-24T14:00:00.000Z",
    });
    expect(rangeWindow({ kind: "preset", preset: "7d" }, NOW).since).toBe("2026-11-17T14:00:00.000Z");
  });

  it("gives the event list no upper bound for a preset, so new events still show", () => {
    expect(rangeListBounds({ kind: "preset", preset: "1h" }, NOW)).toEqual({ since: "2026-11-24T13:00:00.000Z" });
    expect(rangeListBounds(custom("2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z"), NOW)).toEqual({
      since: "2026-11-20T00:00:00.000Z",
      until: "2026-11-21T00:00:00.000Z",
    });
  });

  it("charts ranges up to 48 hours by the hour and longer ones by the day", () => {
    expect(bucketFor({ kind: "preset", preset: "24h" })).toBe("hour");
    expect(bucketFor(custom("2026-11-20T00:00:00Z", "2026-11-22T00:00:00Z"))).toBe("hour");
    expect(bucketFor({ kind: "preset", preset: "7d" })).toBe("day");
    expect(bucketFor(custom("2026-11-20T00:00:00Z", "2026-11-23T00:00:00Z"))).toBe("day");
  });
});

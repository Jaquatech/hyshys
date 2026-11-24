import { describe, expect, it } from "vitest";
import type { Histogram, HistogramBucket } from "@/lib/api-log";
import { barLabel, barRange, bucketTotal, histogramCaption, maxBucket, SERIES } from "./log-histogram";

const bucket = (start: string, over: Partial<HistogramBucket> = {}): HistogramBucket => ({
  start,
  ok: 0,
  client_error: 0,
  server_error: 0,
  rejected: 0,
  unreachable: 0,
  ...over,
});

describe("the histogram", () => {
  it("stacks the classes in legend order, from OK up to unreachable", () => {
    expect(SERIES.map((s) => s.label)).toEqual(["OK", "4xx", "5xx", "Rejected", "Unreachable"]);
  });

  it("totals a bucket and the chart's peak", () => {
    const buckets = [bucket("2026-11-24T14:00:00.000Z", { ok: 3, server_error: 2 }), bucket("2026-11-24T15:00:00.000Z", { unreachable: 9 })];
    expect(bucketTotal(buckets[0])).toBe(5);
    expect(maxBucket(buckets)).toBe(9);
  });

  it("captions the range in the form of the Log page, with the total and the peak", () => {
    const h: Histogram = {
      bucket: "hour",
      buckets: [
        bucket("2026-11-24T14:00:00.000Z", { ok: 100, rejected: 1 }),
        bucket("2026-11-24T15:00:00.000Z", { ok: 31 }),
      ],
    };
    expect(histogramCaption(h)).toMatch(/^\d{1,2} \w{3}, \d{2}:\d{2} - \d{1,2} \w{3}, \d{2}:\d{2} · hourly · 132 requests · max 101$/);
    expect(histogramCaption({ bucket: "day", buckets: [] })).toBe("No time in this range");
  });

  it("names the counts of a bar, leaving out the zero classes", () => {
    expect(barLabel(bucket("2026-11-24T14:00:00.000Z", { ok: 2, unreachable: 1 }))).toMatch(/: 2 OK, 1 Unreachable$/);
    expect(barLabel(bucket("2026-11-24T14:00:00.000Z"))).toMatch(/: no requests$/);
  });

  it("selects the bucket's own span when a bar is clicked", () => {
    expect(barRange(bucket("2026-11-24T14:00:00.000Z"), "hour")).toEqual({
      from: "2026-11-24T14:00:00.000Z",
      to: "2026-11-24T15:00:00.000Z",
    });
    expect(barRange(bucket("2026-11-24T00:00:00.000Z"), "day").to).toBe("2026-11-25T00:00:00.000Z");
  });
});

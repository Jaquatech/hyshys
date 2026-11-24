import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Histogram } from "@/lib/api-log";
import { LogHistogram } from "@/components/log/log-histogram";

// Three hourly buckets: the layout does not depend on how many there are.
const data: Histogram = {
  bucket: "hour",
  buckets: [
    { start: "2026-01-10T10:00:00.000Z", ok: 2, client_error: 0, server_error: 1, rejected: 0, unreachable: 0 },
    { start: "2026-01-10T11:00:00.000Z", ok: 5, client_error: 1, server_error: 0, rejected: 2, unreachable: 1 },
    { start: "2026-01-10T12:00:00.000Z", ok: 0, client_error: 0, server_error: 0, rejected: 0, unreachable: 0 },
  ],
};

// Makes the container report `width` px and calls the ResizeObserver callback at once (as a real observer does
// after layout).
function containerWidth(width: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: () => void;
      constructor(callback: () => void) {
        this.callback = callback;
      }
      observe() {
        this.callback();
      }
      disconnect() {}
    },
  );
}

const chart = () => screen.getByRole("group", { name: "Requests over time" });

function renderChart(histogram: Histogram = data) {
  return render(<LogHistogram data={histogram} error={false} onPick={() => {}} />);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("histogram size", () => {
  it.each([300, 1200, 2500])("has the same fixed pixel height at a %i px container width", (width) => {
    containerWidth(width);
    renderChart();

    const svg = chart();
    expect(svg).toHaveAttribute("height", "190");
    expect(svg).toHaveAttribute("viewBox", `0 0 ${width} 190`);
    expect(svg).toHaveAttribute("width", String(width));
    expect(svg.getAttribute("class")).not.toContain("h-auto");
  });

  it("keeps the axis labels at a fixed 11 px font size, whatever the width", () => {
    containerWidth(2500);
    renderChart();

    const labels = within(chart()).getAllByText(/./, { selector: "text" });
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label.getAttribute("class")).toContain("text-[11px]");
  });

  it("caps each bar at 48 px, so a single bucket is not a huge block", () => {
    containerWidth(2000);
    renderChart({ ...data, buckets: [data.buckets[1]] });

    const bars = chart().querySelectorAll("rect:not(.hit)");
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) expect(Number(bar.getAttribute("width"))).toBeLessThanOrEqual(48);
  });

  it("scales the bars to the plot height, not to the window", () => {
    containerWidth(2500);
    renderChart({ ...data, buckets: [data.buckets[1]] });

    // The tallest stacked column (the max) fills the 160 px plot exactly.
    const bars = Array.from(chart().querySelectorAll("rect:not(.hit)"));
    const top = Math.min(...bars.map((bar) => Number(bar.getAttribute("y"))));
    const bottom = Math.max(...bars.map((bar) => Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))));
    expect(bottom - top).toBeCloseTo(160, 5);
  });

  it("keeps the caption and the accessible labels", () => {
    containerWidth(1000);
    renderChart();

    expect(screen.getByText(/· hourly · 12 requests · max 9$/)).toBeInTheDocument();
    expect(within(chart()).getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("list", { name: "Legend" })).toBeInTheDocument();
  });
});

import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttentionPanel } from "@/components/overview/attention-panel";
import { FlowMap } from "@/components/overview/flow-map";
import { Ribbon } from "@/components/overview/ribbon";
import type { FlowNode } from "@/lib/overview";
import type { OverviewStats } from "@/lib/api-overview";

const node = (name: string, requests: number): FlowNode => ({
  key: name,
  name,
  sub: `${requests} requests`,
  requests,
  others: false,
});

const CLIENTS = [node("agentdesk", 812), node("claude-code", 402)];
const UPSTREAMS = [node("api.openai.com", 900), node("api.anthropic.com", 314)];

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FlowMap", () => {
  it("renders a node per client and upstream and an aria-label with the counts", () => {
    mockReducedMotion(true);
    render(<FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={1214} hours={24} ruleCount={13} />);
    const img = screen.getByRole("img");
    expect(img.getAttribute("aria-label")).toContain("1,214 requests");
    expect(img.getAttribute("aria-label")).toContain("agentdesk 812 requests");
    expect(img.getAttribute("aria-label")).toContain("api.anthropic.com 314 requests");
    expect(screen.getByText("agentdesk")).toBeTruthy();
    expect(screen.getByText("claude-code")).toBeTruthy();
    expect(screen.getByText("api.openai.com")).toBeTruthy();
    expect(screen.getByText("13 rules")).toBeTruthy();
  });

  it("hides the time HysHys added until the API provides it", () => {
    mockReducedMotion(true);
    const { rerender } = render(<FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={10} hours={24} ruleCount={13} />);
    expect(screen.queryByText(/ms per request/)).toBeNull();
    rerender(<FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={10} hours={24} ruleCount={13} proxyMs={3.1} />);
    expect(screen.getByText("13 rules · +3.1 ms per request")).toBeTruthy();
  });

  it("creates no timers with reduced motion", () => {
    mockReducedMotion(true);
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    render(<FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={100000} hours={1} />);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(raf).not.toHaveBeenCalled();
  });

  it("makes dots when motion is allowed, and stops the timer on unmount", () => {
    mockReducedMotion(false);
    vi.useFakeTimers();
    const { container, unmount } = render(
      <FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={100000} hours={1} />,
    );
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(container.querySelectorAll("g[aria-hidden] circle").length).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses while the tab is hidden", () => {
    mockReducedMotion(false);
    vi.useFakeTimers();
    const { container } = render(<FlowMap clients={CLIENTS} upstreams={UPSTREAMS} total={100000} hours={1} />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(container.querySelectorAll("g[aria-hidden] circle").length).toBeGreaterThan(0);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(container.querySelectorAll("g[aria-hidden] circle").length).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  });
});

describe("AttentionPanel", () => {
  it("says nothing needs attention for an empty list", () => {
    render(
      <MemoryRouter>
        <AttentionPanel items={[]} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Nothing needs your attention.")).toBeTruthy();
  });

  it("shows each item with a link to the page that fixes it", () => {
    render(
      <MemoryRouter>
        <AttentionPanel
          items={[
            { id: "a", tone: "bad", title: "Anyone can call the proxy without a key", detail: "d", to: "/clients", action: "Review" },
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /Review/ }).getAttribute("href")).toBe("/clients");
  });
});

describe("Ribbon", () => {
  const base = {
    events_window: 100,
    hits_window: 40,
    errors_window: 2,
    rule_errors: 0,
    previous: { events: 50, hits: 40, errors: 0, avg_duration_ms: null },
  } as unknown as OverviewStats;

  it("hides the Added by HysHys cell until the API provides the time", () => {
    const { rerender } = render(<Ribbon stats={base} />);
    expect(screen.queryByText(/Added by HysHys/)).toBeNull();
    expect(screen.getByText("+100%")).toBeTruthy();
    rerender(<Ribbon stats={{ ...base, proxy_ms_p50: 3.1 }} />);
    expect(screen.getByText("3.1 ms")).toBeTruthy();
  });
});

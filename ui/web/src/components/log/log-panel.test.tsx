import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { TrafficEvent } from "@/lib/log";
import { LogPanel } from "./log-panel";

const row = (over: Partial<TrafficEvent>): TrafficEvent => ({
  id: 1,
  session_id: null,
  ts: "2026-01-10 11:58:00",
  client: null,
  model: "orders",
  hits: 2,
  status: 200,
  duration_ms: 12,
  upstream: "erp.example.com",
  error: null,
  error_detail: null,
  hit_rules: [],
  ...over,
});

function show(r: TrafficEvent) {
  render(
    <MemoryRouter>
      <LogPanel row={r} onClose={() => {}} />
    </MemoryRouter>,
  );
}

describe("LogPanel mode", () => {
  it("shows Relay and the route id for a relay event", () => {
    show(row({ mode: "relay", route_id: "orders" }));
    expect(screen.getByText("Relay")).toBeTruthy();
    expect(screen.getByText("Route")).toBeTruthy();
  });

  it("shows AI and no route for a chat event", () => {
    show(row({ mode: "llm" }));
    expect(screen.getByText("AI")).toBeTruthy();
    expect(screen.queryByText("Route")).toBeNull();
  });

  it("explains rejected requests and does not claim they went out unchanged", () => {
    show(row({ mode: "relay", status: 401, error: "rejected", error_detail: "api key required", hit_rules: [] }));
    expect(screen.getByText("What happened & what to check")).toBeTruthy();
    expect(screen.getByText("Refused before forwarding. Nothing was sent upstream.")).toBeTruthy();
    expect(screen.queryByText("Nothing matched. The prompt went out unchanged.")).toBeNull();
  });

  it("explains upstream 400 schema errors with a link to Inspector", () => {
    show(row({ mode: "relay", status: 400, error: "upstream_4xx", error_detail: "target answered 400" }));
    expect(screen.getByText(/rejected its schema or values/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Inspector/ })).toHaveAttribute("href", "/inspector");
  });
});

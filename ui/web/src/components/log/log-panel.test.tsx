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
});

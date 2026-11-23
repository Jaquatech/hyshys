import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HealthIndicator } from "./health-indicator";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HealthIndicator", () => {
  it("shows API online when GET /api/health succeeds", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('{"status":"ok","name":"hyshys-ui"}', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<HealthIndicator />);

    expect(await screen.findByText("API online")).toBeInTheDocument();
    expect((fetchMock.mock.calls[0] as unknown[] | undefined)?.[0]).toBe("/api/health");
  });

  it("shows API offline when the request is rejected", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));

    render(<HealthIndicator />);

    expect(await screen.findByText("API offline")).toBeInTheDocument();
  });
});

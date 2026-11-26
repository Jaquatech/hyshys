import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VersionFooter } from "./version-footer";

const UI = { name: "hyshys-ui", version: "0.0.1", commit: "4162544", built: "2026-11-24T10:00:00Z", builtSource: "commit" };
const MISMATCH = "Admin UI and proxy report different versions";

// Answers GET /api/version with the body (or a failure when body is an Error).
function stubVersion(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => {
    if (body instanceof Error) throw body;
    return Response.json(body, { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Renders the footer and lets the one request settle, so the state after the answer is what the test sees.
async function renderFooter() {
  const view = render(
    <MemoryRouter>
      <VersionFooter />
    </MemoryRouter>,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return view;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VersionFooter", () => {
  it("shows the UI version and commit as a link to the version history", async () => {
    const fetchMock = stubVersion({ ui: UI, proxy: { name: "hyshys", version: "0.0.1", commit: "def5678", built: "x" } });
    await renderFooter();

    const link = screen.getByRole("link", { name: "v0.0.1 · 4162544" });
    expect(link).toHaveAttribute("href", "/docs?tab=history");
    expect(screen.queryByTitle(MISMATCH)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe("/api/version");
  });

  it("shows only the version when the commit is unknown", async () => {
    stubVersion({ ui: { ...UI, commit: "unknown", builtSource: "unknown", built: "unknown" }, proxy: null });
    await renderFooter();

    expect(screen.getByRole("link", { name: "v0.0.1" })).toBeInTheDocument();
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it("renders nothing when the version cannot be loaded", async () => {
    stubVersion({ error: "boom" }, 500);
    const { container } = await renderFooter();

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders nothing when the request fails", async () => {
    stubVersion(new TypeError("fetch failed"));
    const { container } = await renderFooter();

    expect(container).toBeEmptyDOMElement();
  });

  it("shows an amber dot when the proxy reports another version", async () => {
    stubVersion({
      ui: UI,
      proxy: { name: "hyshys", version: "0.3.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    await renderFooter();

    expect(screen.getByTitle(MISMATCH)).toHaveClass("bg-warning");
  });

  it("shows no dot when the proxy is down or reports the same version", async () => {
    stubVersion({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    await renderFooter();

    expect(screen.queryByTitle(MISMATCH)).toBeNull();
  });
});

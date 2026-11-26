import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VersionFooter } from "./version-footer";

const UI = { name: "hyshys-ui", version: "0.0.1", commit: "4162544", built: "2026-11-24T10:00:00Z", builtSource: "commit" };
const MISMATCH = "Admin UI and proxy report different versions";

// Answers GET /api/version with the body (or a failure when body is an Error).
function stubVersion(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_input: string) => {
    if (body instanceof Error) throw body;
    return Response.json(body, { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Renders the footer, waits for its one request and lets the answer be handled.
async function renderFooter(fetchMock: ReturnType<typeof stubVersion>) {
  const view = render(
    <MemoryRouter>
      <VersionFooter />
    </MemoryRouter>,
  );
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return view;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VersionFooter", () => {
  it("shows the UI version and commit as a link to the version history", async () => {
    const fetchMock = stubVersion({ ui: UI, proxy: { name: "hyshys", version: "0.0.1", commit: "def5678", built: "x" } });
    await renderFooter(fetchMock);

    expect(await screen.findByRole("link", { name: "v0.0.1 · 4162544" })).toHaveAttribute("href", "/docs?tab=history");
    expect(screen.queryByRole("img", { name: MISMATCH })).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/version");
  });

  it("shows only the version when the commit is unknown", async () => {
    const fetchMock = stubVersion({ ui: { ...UI, commit: "unknown", builtSource: "unknown", built: "unknown" }, proxy: null });
    await renderFooter(fetchMock);

    expect(await screen.findByRole("link", { name: "v0.0.1" })).toBeInTheDocument();
  });

  it("renders nothing when the version cannot be loaded", async () => {
    const { container } = await renderFooter(stubVersion({ error: "boom" }, 500));

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders nothing when the request fails", async () => {
    const { container } = await renderFooter(stubVersion(new TypeError("fetch failed")));

    expect(container).toBeEmptyDOMElement();
  });

  it("warns when the proxy reports another version", async () => {
    const fetchMock = stubVersion({
      ui: UI,
      proxy: { name: "hyshys", version: "0.3.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    await renderFooter(fetchMock);

    expect(await screen.findByRole("img", { name: MISMATCH })).toBeInTheDocument();
  });

  it("shows no warning when the proxy is down", async () => {
    const fetchMock = stubVersion({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    await renderFooter(fetchMock);

    await screen.findByRole("link", { name: /^v0\.0\.1/ });
    expect(screen.queryByRole("img", { name: MISMATCH })).toBeNull();
  });
});

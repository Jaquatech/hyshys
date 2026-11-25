import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

const DOCS = [
  { name: "readme", title: "HysHys" },
  { name: "performance", title: "Performance notes" },
];

const DOC_BODIES: Record<string, { name: string; title: string; markdown: string }> = {
  readme: {
    name: "readme",
    title: "HysHys",
    markdown: "# HysHys\n\nRead [the performance notes](./docs/PERFORMANCE.md) and [the site](https://example.com).\n",
  },
  performance: {
    name: "performance",
    title: "Performance notes",
    markdown: "# Performance notes\n\nNumbers only. Back to [the readme](../README.md).\n",
  },
};

// Answers the calls the docs page and the shell make; anything else is a 404 so a missing stub shows up.
function answer(input: string): Response {
  const path = new URL(input, "http://local").pathname;
  if (path === "/api/health") return Response.json({ status: "ok", name: "hyshys-ui" });
  if (path === "/api/docs") return Response.json(DOCS);
  const match = /^\/api\/docs\/([^/]+)$/.exec(path);
  if (match && DOC_BODIES[match[1]]) return Response.json(DOC_BODIES[match[1]]);
  return Response.json({ error: "not found" }, { status: 404 });
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => answer(input)),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("Documentation page", () => {
  it("lists the documents with README first", async () => {
    renderAt("/docs");

    const list = await screen.findByRole("navigation", { name: "Documents" });
    const links = await within(list).findAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["HysHys", "Performance notes"]);
    expect(links[0]).toHaveAttribute("href", "/docs/readme");
    expect(links[1]).toHaveAttribute("href", "/docs/performance");
  });

  it("loads README by default and marks it as selected", async () => {
    renderAt("/docs");

    expect(await screen.findByRole("heading", { name: "HysHys", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "HysHys" })).toHaveAttribute("aria-current", "page");
  });

  it("selects the document named in the URL", async () => {
    renderAt("/docs/performance");

    expect(await screen.findByRole("heading", { name: "Performance notes", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Performance notes" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("aria-current", "page");
  });

  it("maps a relative doc link to /docs/<name> and opens it inside the page", async () => {
    renderAt("/docs");

    const link = await screen.findByRole("link", { name: "the performance notes" });
    expect(link).toHaveAttribute("href", "/docs/performance");

    fireEvent.click(link);

    expect(await screen.findByRole("heading", { name: "Performance notes", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Performance notes" })).toHaveAttribute("aria-current", "page");
  });

  it("opens external links in a new tab", async () => {
    renderAt("/docs");

    const link = await screen.findByRole("link", { name: "the site" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("shows an error for a document that does not exist", async () => {
    renderAt("/docs/nope");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this document: not found");
  });
});

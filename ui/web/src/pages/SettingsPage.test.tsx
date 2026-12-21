import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";
import type { ImportResult } from "@/lib/api-config";

const TIMEOUT = 5000;

const PREVIEW: ImportResult = {
  applied: false,
  summary: {
    rules: { added: 1, changed: 2, removed: 0, unchanged: 5, skipped: 0 },
    relay_routes: { added: 0, changed: 1, removed: 1, unchanged: 0, skipped: 0 },
  },
  changes: [
    { section: "rules", kind: "added", item: "my-rule", detail: "New rule" },
    { section: "relay_routes", kind: "changed", item: "sales-api", detail: "Target URL: a -> b" },
    { section: "relay_routes", kind: "removed", item: "old", detail: "" },
  ],
  warnings: ["Unknown rule key x"],
};

interface Call {
  method: string;
  url: string;
}

function stub(preview: () => Response = () => json(200, PREVIEW)) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      if (url === "/api/config/export") {
        return new Response('{"format":"hyshys-config"}', {
          status: 200,
          headers: { "content-disposition": 'attachment; filename="hyshys-config-2026-12-08.json"' },
        });
      }
      if (url === "/api/config/import/preview") return preview();
      if (url === "/api/config/import/apply") return json(200, { ...PREVIEW, applied: true });
      return json(404, { error: "not found" });
    }),
  );
  return calls;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  );
}

function choose(content: string) {
  const file = new File([content], "cfg.json", { type: "application/json" });
  fireEvent.change(screen.getByLabelText("Configuration file"), { target: { files: [file] } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Settings page", () => {
  it("says keys and users are not exported", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText(/API keys, client keys, users, passwords, tokens and traffic are never exported/)).toBeInTheDocument();
  });

  it("export calls the export endpoint", async () => {
    const calls = stub();
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Export configuration" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/config/export")).toBe(true), { timeout: TIMEOUT });
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled(), { timeout: TIMEOUT });
  });

  it("keeps Apply disabled until a preview exists, then shows the preview and applies", async () => {
    const calls = stub();
    renderPage();
    expect(screen.getByRole("button", { name: "Apply import" })).toBeDisabled();

    choose('{"format":"hyshys-config","version":1}');
    fireEvent.click(screen.getByRole("button", { name: "Upload and preview" }));

    const table = await screen.findByRole("table", { name: "Import preview" }, { timeout: TIMEOUT });
    expect(within(table).getByText("relay_routes")).toBeInTheDocument();
    expect(screen.getByText(/Show changes \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/Show changes \(2\)/)).toBeInTheDocument();
    expect(screen.getByText("Target URL: a -> b")).toBeInTheDocument();
    expect(screen.getByText("Unknown rule key x")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply import" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Apply import" }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace now" }));

    expect(await screen.findByText(/Import applied: 1 added, 3 changed, 1 removed/, {}, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/config/import/apply")).toBe(true);
    expect(screen.getByRole("button", { name: "Apply import" })).toBeDisabled();
  });

  it("shows the reason of a 400", async () => {
    stub(() => json(400, { error: "unsupported file" }));
    renderPage();
    choose('{"format":"other"}');
    fireEvent.click(screen.getByRole("button", { name: "Upload and preview" }));
    expect(await screen.findByText("unsupported file", {}, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply import" })).toBeDisabled();
  });

  it("rejects a file that is not JSON without calling the API", async () => {
    const calls = stub();
    renderPage();
    choose("not json");
    fireEvent.click(screen.getByRole("button", { name: "Upload and preview" }));
    expect(await screen.findByText("This is not a JSON file.", {}, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-context";
import type { ModelRoute, Upstream } from "@/lib/api-model-routing";
import { ModelRoutingPage } from "./ModelRoutingPage";

const UPSTREAMS: Upstream[] = [
  {
    id: "ollama-local",
    name: "Local Ollama",
    base_url: "http://127.0.0.1:11434",
    has_key: false,
    max_concurrent: 1,
    max_queue: 8,
    queue_timeout_s: 30,
    enabled: true,
    requests_24h: 12,
    created_at: "2026-12-21 10:00:00",
    updated_at: "2026-12-21 10:00:00",
  },
];

const ROUTES: ModelRoute[] = [
  {
    id: 1,
    pattern: "llama3.2",
    upstream_id: "ollama-local",
    upstream_name: "Local Ollama",
    upstream_enabled: true,
    rule_set_id: null,
    rule_set_name: null,
    enabled: true,
    created_at: "2026-12-21 10:00:00",
    updated_at: "2026-12-21 10:00:00",
  },
];

function renderPage() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/model-routing"]}>
        <ModelRoutingPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

describe("ModelRoutingPage", () => {
  it("shows empty states and master key notice when unset", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const path = new URL(input, "http://local").pathname;
        if (path === "/api/auth/status") {
          return new Response(JSON.stringify({ setup_required: false, user: { id: 1, username: "admin", role: "admin" } }));
        }
        if (path === "/api/upstreams") return new Response(JSON.stringify({ master_key_configured: false, upstreams: [] }));
        if (path === "/api/model-routes") return new Response(JSON.stringify([]));
        if (path === "/api/rule-sets") return new Response(JSON.stringify([]));
        return new Response("{}", { status: 404 });
      }),
    );

    renderPage();

    expect(await screen.findByText("No upstreams yet.")).toBeInTheDocument();
    expect(screen.getByText(/HYSHYS_MASTER_KEY/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New upstream" })).toBeInTheDocument();
  });

  it("renders upstreams and routes and hides write controls for viewers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const path = new URL(input, "http://local").pathname;
        if (path === "/api/auth/status") {
          return new Response(JSON.stringify({ setup_required: false, user: { id: 2, username: "viewer", role: "viewer" } }));
        }
        if (path === "/api/upstreams") {
          return new Response(JSON.stringify({ master_key_configured: true, upstreams: UPSTREAMS }));
        }
        if (path === "/api/model-routes") return new Response(JSON.stringify(ROUTES));
        if (path === "/api/rule-sets") return new Response(JSON.stringify([]));
        return new Response("{}", { status: 404 });
      }),
    );

    renderPage();

    expect(await screen.findByText("Local Ollama", { selector: "h3" })).toBeInTheDocument();
    expect(screen.getByText("llama3.2")).toBeInTheDocument();
    expect(screen.getByText("Max 1 concurrent · queue 8 · 30s wait")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "New upstream" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "New model route" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Local Ollama" })).not.toBeInTheDocument();
  });

  it("lets an admin create an upstream", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/auth/status") {
        return new Response(JSON.stringify({ setup_required: false, user: { id: 1, username: "admin", role: "admin" } }));
      }
      if (path === "/api/upstreams" && (init?.method ?? "GET") === "POST") {
        return new Response(JSON.stringify(UPSTREAMS[0]), { status: 201 });
      }
      if (path === "/api/upstreams") {
        return new Response(JSON.stringify({ master_key_configured: true, upstreams: [] }));
      }
      if (path === "/api/model-routes") return new Response(JSON.stringify([]));
      if (path === "/api/rule-sets") return new Response(JSON.stringify([]));
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "New upstream" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Local Ollama" } });
    fireEvent.change(screen.getByLabelText("Base URL"), { target: { value: "http://127.0.0.1:11434" } });
    fireEvent.click(screen.getByRole("button", { name: "Create upstream" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/upstreams",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("fills preset URLs and tests connection in New upstream dialog", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/auth/status") {
        return new Response(JSON.stringify({ setup_required: false, user: { id: 1, username: "admin", role: "admin" } }));
      }
      if (path === "/api/upstreams/test" && init?.method === "POST") {
        return new Response(
          JSON.stringify({ ok: true, status: 200, latency_ms: 14, models: ["llama3.2", "qwen2.5:7b"], message: "Connected in 14 ms · 2 models found." }),
        );
      }
      if (path === "/api/upstreams") {
        return new Response(JSON.stringify({ master_key_configured: true, upstreams: [] }));
      }
      if (path === "/api/model-routes") return new Response(JSON.stringify([]));
      if (path === "/api/rule-sets") return new Response(JSON.stringify([]));
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "New upstream" }));
    fireEvent.change(screen.getByLabelText("Provider type"), { target: { value: "openai" } });
    expect((screen.getByLabelText("Base URL") as HTMLInputElement).value).toBe("https://api.openai.com");
    fireEvent.change(screen.getByLabelText("Provider type"), { target: { value: "ollama" } });
    expect((screen.getByLabelText("Base URL") as HTMLInputElement).value).toBe("http://127.0.0.1:11434");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/Connected in 14 ms · 2 models found/)).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a discovered model for the initial route:")).toBeInTheDocument();
  });
});

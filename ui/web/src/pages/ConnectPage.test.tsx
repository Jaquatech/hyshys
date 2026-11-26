import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectPage } from "./ConnectPage";
import { AuthProvider } from "@/components/auth/auth-context";
import { type Call, type Reply, stubApi } from "@/components/rules/test-helpers";
import type { CreatedKey } from "@/lib/api-client-keys";

const TIMEOUT = 5000;
const EVENTS = "GET /api/events?limit=1&client=agentdesk";

const CREATED: CreatedKey = {
  id: 3,
  client: "agentdesk",
  label: "",
  prefix: "hh_Qx7Zr",
  created_at: "2026-11-25 10:00:00",
  key: "hh_Qx7Zr2bM9kLw4TnP8vYc1dFgHjKsUoEaIxWzNqR5tLbV",
};

const VERSION = {
  ui: { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "unknown", builtSource: "unknown" },
  proxy: null,
  proxyError: "proxy not reachable",
  system: {
    live_addr: "127.0.0.1:9001",
    debug_addr: "127.0.0.1:9002",
    ui_addr: "127.0.0.1:8788",
    upstream_host: "api.openai.com",
    db_bytes: 0,
    retention_hours: 24,
    retention_days: 1,
  },
};

type Routes = Record<string, (body: unknown) => Reply>;

function routes(events: () => Reply, extra: Routes = {}): Routes {
  return {
    "GET /api/version": () => ({ status: 200, body: VERSION }),
    "POST /api/clients/agentdesk/keys": () => ({ status: 201, body: CREATED }),
    [EVENTS]: events,
    ...extra,
  };
}

const none = (): Reply => ({ status: 200, body: { items: [], next_before: null } });

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{pathname + search}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/connect"]}>
      <AuthProvider>
        <ConnectPage />
      </AuthProvider>
      <Where />
    </MemoryRouter>,
  );
}

async function createKey() {
  fireEvent.change(await screen.findByLabelText("Client name", undefined, { timeout: TIMEOUT }), {
    target: { value: "agentdesk" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create key" }));
  return screen.findByLabelText("New API key", undefined, { timeout: TIMEOUT });
}

const eventCalls = (calls: Call[]) => calls.filter((c) => c.path.startsWith("/api/events")).length;

describe("ConnectPage", () => {
  beforeEach(() => {
    // Only the polling interval is fake; promises and Testing Library's own waiting stay real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("checks the name before it calls the API", async () => {
    const calls = stubApi(routes(none));
    renderPage();

    fireEvent.change(await screen.findByLabelText("Client name", undefined, { timeout: TIMEOUT }), {
      target: { value: "bad name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "Use 1 to 64 letters, digits, . _ or -.",
    );
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    expect(screen.queryByLabelText("New API key")).not.toBeInTheDocument();
  });

  it("creates the key, shows it once and writes it, with the live URL from the system info, into each snippet", async () => {
    const calls = stubApi(routes(none));
    renderPage();
    const shown = await createKey();

    expect(shown.textContent).toBe(CREATED.key);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({});

    const python = screen.getByLabelText("Python snippet");
    expect(python.textContent).toContain("http://127.0.0.1:9001/v1");
    expect(python.textContent?.split(CREATED.key)).toHaveLength(2);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Env vars" }), { button: 0, ctrlKey: false });
    const env = await screen.findByLabelText("Env vars snippet");
    expect(env.textContent).toBe(`OPENAI_BASE_URL=http://127.0.0.1:9001/v1\nOPENAI_API_KEY=${CREATED.key}`);
  });

  it("keeps the key in component state only: not in the URL, local storage or session storage", async () => {
    stubApi(routes(none));
    renderPage();
    await createKey();

    expect(screen.getByTestId("where").textContent).toBe("/connect");
    expect(JSON.stringify({ ...localStorage })).not.toContain(CREATED.key);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(CREATED.key);

    fireEvent.click(screen.getByRole("button", { name: "Connect another client" }));
    expect(screen.queryByLabelText("New API key")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(CREATED.key);
  });

  it("offers the debug URL as a first try and swaps it into the snippets", async () => {
    stubApi(routes(none));
    renderPage();
    await createKey();

    fireEvent.click(screen.getByRole("checkbox", { name: /Try the debug listener first/ }));
    expect(screen.getByLabelText("Python snippet").textContent).toContain("http://127.0.0.1:9002/v1");
    expect(screen.getByLabelText("Python snippet").textContent).not.toContain("9001");
  });

  it("polls for the client's events every 2 s, then shows Connected with a link to Traffic and stops", async () => {
    let answers = 0;
    const calls = stubApi(
      routes(() => {
        answers += 1;
        // The first answer is the baseline (nothing yet); the third has the first event.
        return answers < 3
          ? none()
          : { status: 200, body: { items: [{ id: 41, client: "agentdesk" }], next_before: null } };
      }),
    );
    renderPage();
    await createKey();

    await waitFor(() => expect(eventCalls(calls)).toBe(1), { timeout: TIMEOUT });
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for the first request from agentdesk");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await waitFor(() => expect(eventCalls(calls)).toBe(2), { timeout: TIMEOUT });
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    const status = await screen.findByRole("status", undefined, { timeout: TIMEOUT });
    await waitFor(() => expect(within(status).getByText("Connected")).toBeInTheDocument(), { timeout: TIMEOUT });
    expect(within(status).getByRole("link", { name: /Traffic/ })).toHaveAttribute("href", "/traffic?client=agentdesk");

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(eventCalls(calls)).toBe(3);
  });

  it("does not count an event that was there before the key was made", async () => {
    const calls = stubApi(
      routes(() => ({ status: 200, body: { items: [{ id: 7, client: "agentdesk" }], next_before: null } })),
    );
    renderPage();
    await createKey();

    await waitFor(() => expect(eventCalls(calls)).toBe(1), { timeout: TIMEOUT });
    for (const expected of [2, 3]) {
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      await waitFor(() => expect(eventCalls(calls)).toBe(expected), { timeout: TIMEOUT });
    }
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });

  it("stops polling when the page is closed", async () => {
    const calls = stubApi(routes(none));
    const view = renderPage();
    await createKey();
    await waitFor(() => expect(eventCalls(calls)).toBe(1), { timeout: TIMEOUT });

    view.unmount();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(eventCalls(calls)).toBe(1);
  });

  it("does not poll before a key exists", async () => {
    const calls = stubApi(routes(none));
    renderPage();
    await screen.findByLabelText("Client name", undefined, { timeout: TIMEOUT });

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(eventCalls(calls)).toBe(0);
  });

  it("gives a viewer a notice instead of the steps", async () => {
    stubApi({
      "GET /api/auth/status": () => ({
        status: 200,
        body: { setup_required: false, user: { id: 2, username: "bob", role: "viewer" } },
      }),
      "GET /api/version": () => ({ status: 200, body: VERSION }),
    });
    renderPage();

    expect(await screen.findByText("An admin is needed", undefined, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.queryByLabelText("Client name")).not.toBeInTheDocument();
  });
});

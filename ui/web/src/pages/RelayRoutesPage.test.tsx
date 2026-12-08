import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayRoutesPage } from "./RelayRoutesPage";
import { AuthProvider } from "@/components/auth/auth-context";
import { stubApi, stubResizeObserver, type Call, type Reply } from "@/components/rules/test-helpers";
import type { RelayRoute } from "@/lib/api-relay";
import type { RuleSet } from "@/lib/api-rule-sets";

const TIMEOUT = 5000;

const BASE: RelayRoute = {
  id: "desk",
  name: "Service desk",
  target_url: "https://api.example.com/v1",
  methods: ["POST", "PUT", "PATCH"],
  rule_set_id: 4,
  rule_set_name: "Ops",
  require_key: true,
  dry_run: false,
  enabled: true,
  max_body_kb: 1024,
  timeout_s: 30,
  use_client_set: true,
  requests_24h: 7,
  created_at: "2026-12-01 10:00:00",
  updated_at: "2026-12-01 10:00:00",
};

const OPEN_ROUTE: RelayRoute = {
  ...BASE,
  id: "hooks",
  name: "Webhooks",
  rule_set_id: null,
  rule_set_name: null,
  require_key: false,
  dry_run: true,
  use_client_set: false,
  requests_24h: 0,
};

const SETS: RuleSet[] = [
  { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
  { id: 4, name: "Ops", all_rules: false, rule_ids: [1], clients: [], created_at: null },
];

type Routes = Record<string, (body: unknown) => Reply>;

function routes(list: RelayRoute[], extra: Routes = {}): Routes {
  return {
    "GET /api/relay-routes": () => ({ status: 200, body: list }),
    "GET /api/rule-sets": () => ({ status: 200, body: SETS }),
    ...extra,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/routes"]}>
      <AuthProvider>
        <RelayRoutesPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

const card = (name: string) => screen.findByRole("article", { name: `Route ${name}` }, { timeout: TIMEOUT });

describe("RelayRoutesPage", () => {
  let calls: Call[];

  beforeEach(() => {
    stubResizeObserver();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists a card per route with status, target, rule set, key chip, requests and URL", async () => {
    calls = stubApi(routes([BASE, OPEN_ROUTE]));
    renderPage();

    const desk = await card("Service desk");
    expect(within(desk).getByText("On")).toBeInTheDocument();
    expect(within(desk).getByText("Key required")).toBeInTheDocument();
    expect(within(desk).getByText("https://api.example.com/v1")).toBeInTheDocument();
    expect(within(desk).getByText("Ops")).toBeInTheDocument();
    expect(within(desk).getByText("7")).toBeInTheDocument();
    expect(within(desk).getByText("http://127.0.0.1:8792/r/desk/")).toBeInTheDocument();

    const hooks = await card("Webhooks");
    expect(within(hooks).getByText("Dry run")).toBeInTheDocument();
    expect(within(hooks).getByText("No key")).toBeInTheDocument();
    expect(within(hooks).getByText("default")).toBeInTheDocument();

    expect(within(desk).getByText("Follows caller's set")).toBeInTheDocument();
    expect(within(hooks).queryByText("Follows caller's set")).not.toBeInTheDocument();
  });

  it("shows the empty state with a New route button", async () => {
    calls = stubApi(routes([]));
    renderPage();

    expect(await screen.findByText("No relay routes yet.", {}, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New route" })).toHaveLength(2);
  });

  it("shows API unreachable on a 502", async () => {
    calls = stubApi({ "GET /api/relay-routes": () => ({ status: 502, body: { error: "bad gateway" } }) });
    renderPage();

    expect(await screen.findByText(/API unreachable/, {}, { timeout: TIMEOUT })).toBeInTheDocument();
  });

  it("creates a route: slug id from the name, methods, null rule set, switches", async () => {
    calls = stubApi(routes([], { "POST /api/relay-routes": () => ({ status: 201, body: BASE }) }));
    renderPage();
    await screen.findByText("No relay routes yet.", {}, { timeout: TIMEOUT });

    fireEvent.click(screen.getAllByRole("button", { name: "New route" })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Service Desk 2" } });
    expect(within(dialog).getByLabelText("Route id")).toHaveValue("service-desk-2");
    fireEvent.change(within(dialog).getByLabelText("Target URL"), { target: { value: "https://api.example.com/v1" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "GET" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "PATCH" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Require HysHys key" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Dry run" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Use the caller's rule set" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create route" }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      id: "service-desk-2",
      name: "Service Desk 2",
      target_url: "https://api.example.com/v1",
      methods: ["GET", "POST", "PUT"],
      rule_set_id: null,
      use_client_set: true,
      require_key: true,
      dry_run: true,
      enabled: true,
      max_body_kb: 1024,
      timeout_s: 30,
    });
  });

  it("edit sends only changed fields and the id is read-only", async () => {
    calls = stubApi(routes([BASE], { "PUT /api/relay-routes/desk": () => ({ status: 200, body: BASE }) }));
    renderPage();
    const desk = await card("Service desk");

    fireEvent.click(within(desk).getByRole("button", { name: "Edit Service desk" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Route id")).toHaveAttribute("readonly");
    fireEvent.change(within(dialog).getByLabelText("Target URL"), { target: { value: "https://other.example.com" } });
    fireEvent.change(within(dialog).getByLabelText("Rule set"), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      target_url: "https://other.example.com",
      rule_set_id: null,
    });
  });

  it("shows a server validation message in the dialog", async () => {
    calls = stubApi(
      routes([], {
        "POST /api/relay-routes": () => ({ status: 400, body: { error: "target_url must be an http or https URL" } }),
      }),
    );
    renderPage();
    await screen.findByText("No relay routes yet.", {}, { timeout: TIMEOUT });

    fireEvent.click(screen.getAllByRole("button", { name: "New route" })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.change(within(dialog).getByLabelText("Target URL"), { target: { value: "ftp://nope" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create route" }));

    expect(await within(dialog).findByRole("alert", {}, { timeout: TIMEOUT })).toHaveTextContent(
      "target_url must be an http or https URL",
    );
  });

  it("asks before deleting, then calls DELETE", async () => {
    calls = stubApi(routes([BASE], { "DELETE /api/relay-routes/desk": () => ({ status: 204 }) }));
    renderPage();
    const desk = await card("Service desk");

    fireEvent.click(within(desk).getByRole("button", { name: "Delete Service desk" }));
    const dialog = await screen.findByRole("dialog");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete route" }));

    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true), { timeout: TIMEOUT });
  });

  it("shows the X-HysHys-Key header in the example only for a route that requires a key", async () => {
    calls = stubApi(routes([BASE, OPEN_ROUTE]));
    renderPage();

    for (const [name, withKey] of [
      ["Service desk", true],
      ["Webhooks", false],
    ] as const) {
      const c = await card(name);
      fireEvent.click(within(c).getByRole("button", { name: "PowerShell example" }));
      const example = within(c).getByLabelText(`Example for ${name}`);
      expect(example.textContent).toContain("Invoke-RestMethod -Uri http://127.0.0.1:8792/r/");
      expect(example.textContent?.includes("'X-HysHys-Key' = 'hh_...'")).toBe(withKey);
    }
  });

  it("gives a viewer the cards but no create, edit or delete buttons", async () => {
    calls = stubApi(
      routes([BASE], {
        "GET /api/auth/status": () => ({
          status: 200,
          body: { setup_required: false, user: { id: 2, username: "bob", role: "viewer" } },
        }),
      }),
    );
    renderPage();

    await card("Service desk");
    expect(screen.queryByRole("button", { name: /New route/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });
});

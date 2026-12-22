import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestLabPage } from "./TestLabPage";
import { AuthProvider } from "@/components/auth/auth-context";
import { stubApi, stubResizeObserver, type Call, type Reply } from "@/components/rules/test-helpers";
import { clearSecrets, TEMPLATES } from "@/components/testlab/testlab-model";
import type { RelayRoute } from "@/lib/api-relay";
import type { TestlabCase, TestlabStatus } from "@/lib/api-testlab";

const TIMEOUT = 5000;

const route = (over: Partial<RelayRoute>): RelayRoute => ({
  id: "orders",
  name: "Orders",
  target_url: "https://api.example.com/v1",
  methods: ["POST"],
  rule_set_id: null,
  rule_set_name: null,
  require_key: false,
  dry_run: false,
  enabled: true,
  max_body_kb: 1024,
  timeout_s: 30,
  use_client_set: false,
  requests_24h: 0,
  created_at: "",
  updated_at: "",
  ...over,
});

const ROUTES = [route({}), route({ id: "tickets", name: "Tickets", require_key: true, dry_run: true })];

const CASE: TestlabCase = {
  id: 3,
  name: "Nightly orders",
  route_id: "orders",
  message: { order_id: "SO-1", customer_email: "a@example.com" },
  fields: [
    { path: "order_id", type: "sequence", prefix: "SO-" },
    { path: "customer_email", type: "email" },
  ],
  id_field: "",
  per_minute: 60,
  total: 10,
  seed: 1,
  created_at: "",
  updated_at: "",
};

const TICKET_CASE: TestlabCase = { ...CASE, id: 4, name: "Desk", route_id: "tickets" };

const IDLE: TestlabStatus = { state: "idle", total: 0, sent: 0, ok: 0, failed: 0, last_status: 0 };

type Routes = Record<string, (body: unknown) => Reply>;

function api(status: () => TestlabStatus, extra: Routes = {}): Routes {
  return {
    "GET /api/testlab/cases": () => ({ status: 200, body: [CASE, TICKET_CASE] }),
    "GET /api/relay-routes": () => ({ status: 200, body: ROUTES }),
    "GET /api/testlab/generators": () => ({ status: 200, body: { generators: [{ name: "email", description: "" }] } }),
    "GET /api/testlab/status": () => ({ status: 200, body: status() }),
    ...extra,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/test-lab"]}>
      <AuthProvider>
        <TestLabPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

// Template and case buttons; cases load first, so wait for them.
const pick = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }, { timeout: TIMEOUT }));

describe("TestLabPage", () => {
  let calls: Call[];

  beforeEach(() => {
    stubResizeObserver();
    clearSecrets();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("starts a new case from the Sales template and saves it", async () => {
    calls = stubApi(
      api(() => IDLE, {
        "POST /api/testlab/cases": (body) => ({ status: 201, body: { ...CASE, ...(body as object), id: 9 } }),
      }),
    );
    renderPage();
    await screen.findByText("Nightly orders", {}, { timeout: TIMEOUT });

    fireEvent.click(screen.getByRole("button", { name: "New case" }));
    expect(screen.getAllByRole("button", { name: /^(Sales|Ticket|Mobile connection|Blank)/ })).toHaveLength(4);
    await pick("Sales");

    expect(((await screen.findByLabelText("Name")) as HTMLInputElement).value).toBe("Sales");
    expect((screen.getByLabelText("Relay route") as HTMLSelectElement).value).toBe("orders");
    expect((screen.getByLabelText("Generator for order_id") as HTMLSelectElement).value).toBe("sequence");
    expect((screen.getByLabelText("Generator for office") as HTMLSelectElement).value).toBe("list");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/testlab/cases")).toBe(true), {
      timeout: TIMEOUT,
    });
    const post = calls.find((c) => c.method === "POST" && c.path === "/api/testlab/cases")!.body as {
      name: string;
      fields: { path: string; type: string }[];
    };
    expect(post.name).toBe("Sales");
    expect(post.fields).toHaveLength(TEMPLATES[0]!.fields.length);
  });

  it("previews one message", async () => {
    calls = stubApi(
      api(() => IDLE, {
        "POST /api/testlab/preview": () => ({
          status: 200,
          body: { msg_id: "p", message: { customer_email: "zed@example.com" }, values: [{ field: "customer_email", generator: "email", value: "zed@example.com" }] },
        }),
      }),
    );
    renderPage();
    await pick("Nightly orders");
    fireEvent.click(await screen.findByRole("button", { name: "Preview one message" }));
    expect(await screen.findAllByText(/zed@example\.com/, {}, { timeout: TIMEOUT })).not.toHaveLength(0);
  });

  it("sends the token as a Bearer header, never stores it, and remembers it for the route", async () => {
    calls = stubApi(
      api(() => IDLE, {
        "POST /api/testlab/cases/3/start": () => ({
          status: 202,
          body: { ...IDLE, state: "running", job_id: "j1", route: "orders", total: 10 },
        }),
      }),
    );
    renderPage();
    await pick("Nightly orders");

    const token = (await screen.findByLabelText("Target token")) as HTMLInputElement;
    expect(token.type).toBe("password");
    expect(screen.queryByLabelText("HysHys key")).toBeNull();
    fireEvent.change(token, { target: { value: "tok-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => expect(calls.some((c) => c.path === "/api/testlab/cases/3/start")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.path === "/api/testlab/cases/3/start")!.body).toEqual({ authorization: "Bearer tok-123" });
    expect(await screen.findByText(/0 of 10 sent/, {}, { timeout: TIMEOUT })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);

    // Storage never holds the token.
    expect(JSON.stringify({ ...localStorage })).not.toContain("tok-123");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("tok-123");
    // No save call carried it either.
    expect(calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/start")).length).toBe(0);
  });

  it("keeps a Bearer prefix that is already there", async () => {
    calls = stubApi(
      api(() => IDLE, {
        "POST /api/testlab/cases/3/start": () => ({ status: 202, body: { ...IDLE, state: "running", job_id: "j2", route: "orders" } }),
      }),
    );
    renderPage();
    await pick("Nightly orders");
    fireEvent.change(await screen.findByLabelText("Target token"), { target: { value: "Bearer abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/testlab/cases/3/start")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.path === "/api/testlab/cases/3/start")!.body).toEqual({ authorization: "Bearer abc" });
  });

  it("shows the key field and the dry run warning for a route that needs them", async () => {
    calls = stubApi(api(() => IDLE));
    renderPage();
    await pick("Desk");
    expect(await screen.findByLabelText("HysHys key", {}, { timeout: TIMEOUT })).toBeTruthy();
    expect(screen.getByText(/Dry run is on for this route/)).toBeTruthy();
  });

  it("disables Start while another case runs and names it", async () => {
    let status: TestlabStatus = IDLE;
    calls = stubApi(
      api(() => status, {
        "POST /api/testlab/cases/3/start": () => {
          status = { ...IDLE, state: "running", job_id: "j9", route: "orders", total: 10 };
          return { status: 202, body: status };
        },
      }),
    );
    renderPage();
    await pick("Nightly orders");
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await screen.findByText(/0 of 10 sent/, {}, { timeout: TIMEOUT });

    await pick("Desk");
    expect(await screen.findByText(/"Nightly orders" is running/, {}, { timeout: TIMEOUT })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("deletes a case after confirmation", async () => {
    calls = stubApi(api(() => IDLE, { "DELETE /api/testlab/cases/3": () => ({ status: 204 }) }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Nightly orders" }, { timeout: TIMEOUT }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "Delete case" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/testlab/cases/3")).toBe(true), {
      timeout: TIMEOUT,
    });
  });

  it("shows green confirmation directly on the Suggest button without shifting the row", async () => {
    calls = stubApi(api(() => IDLE));
    renderPage();
    await pick("Nightly orders");
    const suggestBtn = await screen.findByRole("button", { name: "Suggest a generator for customer_email" });
    expect(suggestBtn).toHaveTextContent("Suggest");
    fireEvent.click(suggestBtn);
    expect(suggestBtn).toHaveTextContent("Matched");
    expect(suggestBtn.className).toContain("bg-safe/15");
  });

  it("lets a viewer look but not edit or run", async () => {
    const VIEWER = { id: 2, username: "bob", role: "viewer" };
    stubApi(
      api(() => IDLE, {
        "GET /api/auth/status": () => ({ status: 200, body: { setup_required: false, user: VIEWER } }),
      }),
    );
    renderPage();
    await screen.findByText("Nightly orders", {}, { timeout: TIMEOUT });
    await waitFor(() => expect(screen.queryByRole("button", { name: "New case" })).toBeNull(), { timeout: TIMEOUT });
    await pick("Nightly orders");
    expect(await screen.findByText("Viewers cannot run a case.", {}, { timeout: TIMEOUT })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Nightly orders" })).toBeNull();
    expect(screen.getByRole("button", { name: "Preview one message" })).toBeTruthy();
  });
});

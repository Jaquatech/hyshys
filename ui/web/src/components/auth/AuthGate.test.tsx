import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { AuthGate } from "@/components/auth/AuthGate";
import { AuthProvider } from "@/components/auth/auth-context";
import { stubApi, type Call, type Reply } from "@/components/rules/test-helpers";
import type { AuthUser } from "@/lib/api-auth";

const TIMEOUT = 5000;

const ADMIN: AuthUser = { id: 1, username: "alice", role: "admin" };

type Routes = Record<string, (body: unknown) => Reply>;

// The shell polls health and the pages load their lists; answer the ones these tests reach.
function baseRoutes(status: { setup_required: boolean; user: AuthUser | null }, extra: Routes = {}): Routes {
  return {
    "GET /api/auth/status": () => ({ status: 200, body: status }),
    "GET /api/health": () => ({ status: 200, body: { status: "ok", name: "hyshys-ui" } }),
    "GET /api/events": () => ({ status: 200, body: { items: [], next_before: null } }),
    "GET /api/events/histogram": () => ({ status: 200, body: { bucket: "hour", buckets: [] } }),
    "GET /api/filters": () => ({ status: 200, body: { clients: [], models: [], upstreams: [] } }),
    ...extra,
  };
}

function renderApp(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AuthGate>
          <App />
        </AuthGate>
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sign-in gate", () => {
  it("shows the app with a banner while no users exist", async () => {
    stubApi(baseRoutes({ setup_required: true, user: null }));
    renderApp("/");

    expect(await screen.findByText("Sign-in is off. Create the first admin account to turn it on.", undefined, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Monitor" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("the banner button opens the Users page with the first-admin form", async () => {
    stubApi(baseRoutes({ setup_required: true, user: null }));
    renderApp("/");

    fireEvent.click(await screen.findByRole("button", { name: "Go to Users" }, { timeout: TIMEOUT }));

    expect(await screen.findByRole("heading", { name: "Create first admin" }, { timeout: TIMEOUT })).toBeInTheDocument();
  });

  it("shows only the sign-in page, with no sidebar, while users exist and nobody is signed in", async () => {
    stubApi(baseRoutes({ setup_required: false, user: null }));
    renderApp("/rules");

    expect(await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Monitor" })).not.toBeInTheDocument();
    expect(screen.queryByText("Sign-in is off. Create the first admin account to turn it on.")).not.toBeInTheDocument();
  });

  it("enters the app after a successful sign-in, at the same page", async () => {
    let signedIn = false;
    const calls: Call[] = [];
    stubApi(
      baseRoutes(
        { setup_required: false, user: null },
        {
          "POST /api/auth/login": (body) => {
            calls.push({ method: "POST", path: "/api/auth/login", body });
            signedIn = true;
            return { status: 200, body: { user: ADMIN } };
          },
        },
      ),
    );
    renderApp("/rules");

    await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-horse-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("navigation", { name: "Protect" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(signedIn).toBe(true);
    expect(await screen.findByRole("heading", { level: 1, name: "Rules" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account of alice" })).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ username: "alice", password: "correct-horse-1" });
  });

  it("submits the form with Enter", async () => {
    const calls: Call[] = [];
    stubApi(
      baseRoutes(
        { setup_required: false, user: null },
        {
          "POST /api/auth/login": (body) => {
            calls.push({ method: "POST", path: "/api/auth/login", body });
            return { status: 401, body: { error: "invalid username or password" } };
          },
        },
      ),
    );
    renderApp("/");

    await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password-1" } });
    fireEvent.submit(screen.getByLabelText("Password").closest("form") as HTMLFormElement);

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "invalid username or password",
    );
    expect(calls).toHaveLength(1);
  });

  it("shows the API message for a wrong login (401)", async () => {
    stubApi(
      baseRoutes(
        { setup_required: false, user: null },
        {
          "POST /api/auth/login": () => ({ status: 401, body: { error: "invalid username or password" } }),
        },
      ),
    );
    renderApp("/");

    await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "invalid username or password",
    );
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("shows the API message when the login is locked out (429)", async () => {
    stubApi(
      baseRoutes(
        { setup_required: false, user: null },
        {
          "POST /api/auth/login": () => ({ status: 429, body: { error: "too many attempts, try again later" } }),
        },
      ),
    );
    renderApp("/");

    await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "too many attempts, try again later",
    );
  });

  it("returns to the sign-in page when a later call answers 401", async () => {
    stubApi(
      baseRoutes(
        { setup_required: false, user: ADMIN },
        {
          "GET /api/client-keys": () => ({ status: 401, body: { error: "sign in required" } }),
        },
      ),
    );
    renderApp("/clients");

    expect(await screen.findByRole("heading", { name: "Sign in" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Monitor" })).not.toBeInTheDocument();
  });

  it("offers a retry when the admin API can not be reached", async () => {
    stubApi(baseRoutes({ setup_required: false, user: null }));
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    renderApp("/");

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "Could not reach the admin API: Failed to fetch",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

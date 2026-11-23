import { vi } from "vitest";

// Test-only helpers: a fetch stub that answers by "METHOD /api/path" and records every call.

export interface Reply {
  status: number;
  body?: unknown;
}

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

export function stubApi(routes: Record<string, (body: unknown) => Reply>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      calls.push({ method, path: url, body });
      const handler = routes[`${method} ${url}`];
      const reply: Reply = handler ? handler(body) : { status: 404, body: { error: "not found" } };
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

// Radix's Switch measures itself with ResizeObserver, which jsdom does not provide.
export function stubResizeObserver(): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

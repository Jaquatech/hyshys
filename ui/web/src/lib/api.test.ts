import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, createRule } from "./api";

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("sends JSON bodies with the right method, path and content type", async () => {
    const created = { id: 7, name: "Ticket", kind: "keyword", pattern: "INC-", label: "TICKET", enabled: true };
    const fetchMock = stubFetch(
      new Response(JSON.stringify(created), { status: 201, headers: { "content-type": "application/json" } }),
    );

    const rule = await createRule({ name: "Ticket", kind: "keyword", pattern: "INC-", label: "TICKET" });

    expect(rule).toEqual(created);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/rules");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({
      name: "Ticket",
      kind: "keyword",
      pattern: "INC-",
      label: "TICKET",
    });
  });

  it("throws ApiError with the server's message on a 400 {\"error\": ...} body", async () => {
    stubFetch(new Response('{"error":"x"}', { status: 400, headers: { "content-type": "application/json" } }));

    const err = await api("GET", "/rules").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, message: "x" });
  });

  it("throws ApiError with a status-based message when the error body is not JSON", async () => {
    stubFetch(new Response("<html>bad gateway</html>", { status: 502 }));

    const err = await api("GET", "/stats").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 502, message: "HTTP 502" });
  });

  it("returns undefined for an empty 204 answer", async () => {
    stubFetch(new Response(null, { status: 204 }));

    await expect(api("DELETE", "/rules/3")).resolves.toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import type { LogEvent } from "@/lib/api-log";
import {
  appendOlder,
  DEFAULT_LOG_FILTERS,
  errorLabel,
  failureFilters,
  failureStatusClass,
  logFiltersKey,
  logFiltersToParams,
  logQuery,
  mergeNewest,
  parseLogFilters,
  startsOver,
  statusLabel,
  statusTone,
  truncate,
} from "./log";

const event = (id: number, over: Partial<LogEvent> = {}): LogEvent => ({
  id,
  session_id: null,
  ts: "2026-01-10 11:00:00",
  client: "cli",
  model: "claude-sonnet",
  hits: 0,
  status: 200,
  duration_ms: 10,
  upstream: "api.anthropic.com",
  error: null,
  error_detail: null,
  hit_rules: [],
  ...over,
});

describe("filters in the URL", () => {
  it("reads every filter and ignores an unknown status", () => {
    expect(parseLogFilters(new URLSearchParams("client=cli&model=gpt&upstream=api.openai.com&status=4xx&errors=1"))).toEqual({
      client: "cli",
      model: "gpt",
      upstream: "api.openai.com",
      status: "4xx",
      errors: true,
    });
    expect(parseLogFilters(new URLSearchParams("status=200&errors=0"))).toEqual(DEFAULT_LOG_FILTERS);
  });

  it("writes only the filters that are set, so the default view has an empty query", () => {
    expect(logFiltersToParams(DEFAULT_LOG_FILTERS).toString()).toBe("");
    expect(logFiltersToParams({ ...DEFAULT_LOG_FILTERS, client: "cli", status: "5xx" }).toString()).toBe(
      "client=cli&status=5xx",
    );
    expect(logFiltersKey({ ...DEFAULT_LOG_FILTERS, errors: true })).toBe("errors=1");
  });

  it("turns filters into the API query without empty values", () => {
    expect(logQuery(DEFAULT_LOG_FILTERS)).toEqual({
      client: undefined,
      model: undefined,
      upstream: undefined,
      status: undefined,
      errors: undefined,
    });
    expect(logQuery({ ...DEFAULT_LOG_FILTERS, model: "gpt", errors: true })).toMatchObject({ model: "gpt", errors: true });
  });
});

describe("labels and colours", () => {
  it.each([
    [{ error: "upstream_unreachable", status: null }, "Unreachable"],
    [{ error: "upstream_timeout", status: null }, "Timeout"],
    [{ error: "upstream_4xx", status: 404 }, "Upstream 4xx"],
    [{ error: "upstream_5xx", status: 502 }, "Upstream 5xx"],
    [{ error: "rejected", status: null }, "Rejected"],
    [{ error: "not_implemented", status: 501 }, "Not implemented"],
    [{ error: null, status: 404 }, "Status 404"],
    [{ error: "something_new", status: null }, "Failed"],
  ])("labels %j as %s", (e, label) => {
    expect(errorLabel(e)).toBe(label);
  });

  it("shows the HTTP status, or the failure in words when there is none", () => {
    expect(statusLabel({ error: "upstream_5xx", status: 502 })).toBe("502");
    expect(statusLabel({ error: "upstream_unreachable", status: null })).toBe("Unreachable");
  });

  it.each([
    [{ error: null, status: 200 }, "ok"],
    [{ error: null, status: 404 }, "warn"],
    [{ error: "upstream_5xx", status: 502 }, "down"],
    [{ error: "upstream_unreachable", status: null }, "down"],
    [{ error: "rejected", status: null }, "rejected"],
    [{ error: "not_implemented", status: 501 }, "rejected"],
    [{ error: null, status: null }, "neutral"],
  ])("gives %j the tone %s", (e, tone) => {
    expect(statusTone(e)).toBe(tone);
  });

  it("truncates long text with an ellipsis and keeps short text", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
  });
});

describe("failed requests link to the log", () => {
  it.each([
    [{ error: "upstream_5xx", status: 502 }, "5xx"],
    [{ error: "upstream_4xx", status: 404 }, "4xx"],
    [{ error: "rejected", status: null }, "rejected"],
    [{ error: "upstream_timeout", status: null }, ""],
  ])("maps %j to status class %s", (e, cls) => {
    expect(failureStatusClass(e)).toBe(cls);
  });

  it("keeps the client and model and asks for errors only when there is no status class", () => {
    expect(
      logFiltersToParams(failureFilters({ client: "cli", model: "gpt", error: "upstream_5xx", status: 503 })).toString(),
    ).toBe("client=cli&model=gpt&status=5xx");
    expect(
      logFiltersToParams(failureFilters({ client: null, model: null, error: "upstream_timeout", status: null })).toString(),
    ).toBe("errors=1");
  });
});

describe("live rows", () => {
  it("puts rows newer than the loaded ones on top and skips ids already listed", () => {
    const loaded = [event(3), event(2)];
    const page = { items: [event(5), event(4), event(3)], next_before: null };
    expect(mergeNewest(loaded, page).map((e) => e.id)).toEqual([5, 4, 3, 2]);
  });

  it("starts over from the page when more rows arrived than one page holds", () => {
    const loaded = [event(3), event(2), event(1)];
    const page = { items: [event(60), event(59)], next_before: 58 };
    expect(startsOver(loaded, page)).toBe(true);
    expect(mergeNewest(loaded, page).map((e) => e.id)).toEqual([60, 59]);
  });

  it("does not start over when the page still reaches the loaded rows", () => {
    const loaded = [event(3), event(2)];
    const page = { items: [event(6), event(5), event(3)], next_before: 2 };
    expect(startsOver(loaded, page)).toBe(false);
    expect(mergeNewest(loaded, page).map((e) => e.id)).toEqual([6, 5, 3, 2]);
  });

  it("adds older rows after the loaded ones without duplicates", () => {
    expect(appendOlder([event(3), event(2)], [event(2), event(1)]).map((e) => e.id)).toEqual([3, 2, 1]);
  });
});

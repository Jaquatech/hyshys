import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  debugFiltersKey,
  debugFiltersToParams,
  debugRunQuery,
  filtersActive,
  localInputToUtc,
  parseDebugFilters,
  sqliteUtc,
} from "./filters";

const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);

describe("parseDebugFilters", () => {
  it("uses the defaults for an empty query", () => {
    expect(parseDebugFilters(new URLSearchParams())).toEqual(DEFAULT_FILTERS);
  });

  it("reads every filter", () => {
    const params = new URLSearchParams("client=codex&model=gpt-4o&range=custom&from=2026-11-23T10:00&to=2026-11-23T11:00&matches=1&q=anna");
    expect(parseDebugFilters(params)).toEqual({
      client: "codex",
      model: "gpt-4o",
      range: "custom",
      from: "2026-11-23T10:00",
      to: "2026-11-23T11:00",
      onlyMatches: true,
      q: "anna",
    });
  });

  it("falls back to the default range for an unknown value, and cuts the search text to 100 characters", () => {
    const filters = parseDebugFilters(new URLSearchParams(`range=year&q=${"x".repeat(150)}`));
    expect(filters.range).toBe("day");
    expect(filters.q).toHaveLength(100);
  });

  it("only matches=1 turns the matches switch on", () => {
    expect(parseDebugFilters(new URLSearchParams("matches=0")).onlyMatches).toBe(false);
  });
});

describe("debugFiltersToParams", () => {
  it("leaves out the default values, so the default view has no query", () => {
    expect(debugFiltersToParams(DEFAULT_FILTERS).toString()).toBe("");
    expect(filtersActive(DEFAULT_FILTERS)).toBe(false);
  });

  it("writes only the filters that are set, and from/to only for a custom range", () => {
    const filters = { ...DEFAULT_FILTERS, client: "codex", from: "2026-11-23T10:00", to: "2026-11-23T11:00" };
    expect(debugFiltersToParams(filters).toString()).toBe("client=codex");
    expect(debugFiltersToParams({ ...filters, range: "custom" }).toString()).toBe(
      "client=codex&range=custom&from=2026-11-23T10%3A00&to=2026-11-23T11%3A00",
    );
  });

  it("round-trips through the URL", () => {
    const filters = { ...DEFAULT_FILTERS, model: "gpt-4o", range: "week" as const, onlyMatches: true, q: "a b" };
    expect(parseDebugFilters(debugFiltersToParams(filters))).toEqual(filters);
    expect(debugFiltersKey(filters)).toBe(debugFiltersToParams(filters).toString());
  });
});

describe("sqliteUtc and localInputToUtc", () => {
  it("formats UTC as the SQLite text form", () => {
    expect(sqliteUtc(Date.UTC(2026, 10, 23, 17, 45, 56))).toBe("2026-11-23 17:45:56");
  });

  it("reads a datetime-local value as local time and gives UTC text", () => {
    expect(localInputToUtc("2026-11-23T10:00")).toBe(sqliteUtc(new Date(2026, 10, 23, 10, 0).getTime()));
  });

  it("gives nothing for an empty or invalid value", () => {
    expect(localInputToUtc("")).toBeUndefined();
    expect(localInputToUtc("not a date")).toBeUndefined();
  });
});

describe("debugRunQuery", () => {
  it("the default range is the last 24 hours, measured from now", () => {
    expect(debugRunQuery(DEFAULT_FILTERS, NOW)).toEqual({ since: sqliteUtc(NOW - 24 * 60 * 60 * 1000) });
  });

  it("adds the client, model, matches and search", () => {
    const filters = { ...DEFAULT_FILTERS, client: "codex", model: "gpt-4o", onlyMatches: true, q: "anna" };
    expect(debugRunQuery(filters, NOW)).toEqual({
      client: "codex",
      model: "gpt-4o",
      since: sqliteUtc(NOW - 24 * 60 * 60 * 1000),
      matches: true,
      q: "anna",
    });
  });

  it("a custom range sends since and until, and nothing for empty bounds", () => {
    const custom = { ...DEFAULT_FILTERS, range: "custom" as const, from: "2026-11-23T10:00", to: "" };
    expect(debugRunQuery(custom, NOW)).toEqual({ since: sqliteUtc(new Date(2026, 10, 23, 10, 0).getTime()) });
  });
});

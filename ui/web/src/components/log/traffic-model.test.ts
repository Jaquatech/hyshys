import { describe, expect, it } from "vitest";
import {
  debugRetentionHours,
  hushedTokens,
  modeBadge,
  modeText,
  resultText,
  resultWord,
  retentionText,
  RESULT_SERIES,
} from "@/lib/log";

describe("result names", () => {
  it.each([
    [{ status: 200, error: null }, "Answered", "200 Answered"],
    [{ status: 404, error: "upstream_4xx" }, "Provider refused", "404 Provider refused"],
    [{ status: 502, error: "upstream_5xx" }, "Provider failed", "502 Provider failed"],
    [{ status: 401, error: "rejected" }, "Refused by HysHys", "401 Refused by HysHys"],
    [{ status: null, error: "rejected" }, "Refused by HysHys", "Refused by HysHys"],
    [{ status: null, error: "upstream_unreachable" }, "Upstream unreachable", "Upstream unreachable"],
    [{ status: null, error: "upstream_timeout" }, "Upstream unreachable", "Upstream unreachable"],
  ])("%j is %s", (row, word, text) => {
    expect(resultWord(row)).toBe(word);
    expect(resultText(row)).toBe(text);
  });
});

describe("histogram series", () => {
  it("lists the five results in stacking order with the spec's colours", () => {
    expect(RESULT_SERIES.map((s) => s.key)).toEqual(["ok", "client_error", "server_error", "rejected", "unreachable"]);
    expect(RESULT_SERIES.map((s) => s.label)).toEqual([
      "Answered",
      "Provider refused (4xx)",
      "Provider failed (5xx)",
      "Refused by HysHys",
      "Upstream unreachable",
    ]);
    expect(RESULT_SERIES[0].fill).toBe("fill-safe");
    expect(RESULT_SERIES[1].fill).toBe("fill-warning");
    expect(RESULT_SERIES[2].fill).toBe("fill-raw");
    expect(RESULT_SERIES[3].fill).toContain("#8E88B5");
    expect(RESULT_SERIES[4].fill).toContain("var(--raw)");
  });
});

describe("mode", () => {
  it("is AI for llm and for a row without a mode, Relay for relay", () => {
    expect(modeBadge({ mode: "llm" })).toBe("AI");
    expect(modeBadge({ mode: null })).toBe("AI");
    expect(modeBadge({})).toBe("AI");
    expect(modeBadge({ mode: "relay" })).toBe("Relay");
    expect(modeText({ mode: "relay" })).toContain("Relay");
    expect(modeText({})).toContain("AI model");
  });
});

describe("hushedTokens", () => {
  it("numbers the placeholders per label", () => {
    expect(
      hushedTokens([
        { label: "EMAIL", hits: 2 },
        { label: "IBAN", hits: 1 },
      ]),
    ).toEqual(["<EMAIL_1>", "<EMAIL_2>", "<IBAN_1>"]);
  });

  it("adds up two rules that share a label", () => {
    expect(
      hushedTokens([
        { label: "SECRET", hits: 1 },
        { label: "EMAIL", hits: 1 },
        { label: "SECRET", hits: 1 },
      ]),
    ).toEqual(["<SECRET_1>", "<SECRET_2>", "<EMAIL_1>"]);
  });

  it("is empty when nothing was hushed", () => {
    expect(hushedTokens([])).toEqual([]);
  });
});

describe("Inspector retention", () => {
  it("uses 24 hours until /api/version has a system block", () => {
    expect(debugRetentionHours(null)).toBe(24);
    expect(debugRetentionHours({ ui: {}, proxy: null })).toBe(24);
    expect(debugRetentionHours({ system: {} })).toBe(24);
  });

  it("reads the hours from the system block and ignores values that are not a positive number", () => {
    expect(debugRetentionHours({ system: { debug_retention_hours: 72 } })).toBe(72);
    expect(debugRetentionHours({ system: { debug_retention_hours: 0 } })).toBe(24);
    expect(debugRetentionHours({ system: { debug_retention_hours: "72" } })).toBe(24);
  });

  it.each([
    [1, "1 hour"],
    [24, "24 hours"],
    [36, "36 hours"],
    [48, "2 days"],
    [72, "3 days"],
  ])("writes %d hours as %s", (hours, text) => {
    expect(retentionText(hours)).toBe(text);
  });
});

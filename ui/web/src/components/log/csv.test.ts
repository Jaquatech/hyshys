import { describe, expect, it } from "vitest";
import { csvField, eventsToCsv, toCsv } from "@/lib/csv";
import type { TrafficEvent } from "@/lib/log";

describe("csvField (RFC 4180)", () => {
  it.each([
    ["plain", "plain"],
    ["a,b", '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ["line one\nline two", '"line one\nline two"'],
    ["line one\r\nline two", '"line one\r\nline two"'],
    ['all, "three"\nat once', '"all, ""three""\nat once"'],
    ["", ""],
  ])("quotes %j as %j", (input, expected) => {
    expect(csvField(input)).toBe(expected);
  });

  it("writes null and undefined as an empty field and numbers as they are", () => {
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
    expect(csvField(0)).toBe("0");
    expect(csvField(-3)).toBe("-3");
  });

  it("keeps a spreadsheet from running text as a formula", () => {
    expect(csvField("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvField("@cmd")).toBe("'@cmd");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("-x")).toBe("'-x");
    expect(csvField("=1,2")).toBe("\"'=1,2\"");
  });
});

describe("toCsv", () => {
  it("joins fields with commas and rows with CRLF, and ends with a CRLF", () => {
    expect(
      toCsv([
        ["a", "b,c"],
        [1, null],
      ]),
    ).toBe('a,"b,c"\r\n1,\r\n');
  });
});

const event = (over: Partial<TrafficEvent>): TrafficEvent => ({
  id: 1,
  session_id: "s-secret",
  ts: "2026-01-10 11:58:00",
  client: "cli",
  model: "m",
  hits: 2,
  status: 200,
  duration_ms: 10,
  upstream: "api.example.com",
  error: null,
  error_detail: null,
  hit_rules: [{ rule_name: "email", label: "EMAIL", hits: 2 }],
  ...over,
});

describe("eventsToCsv", () => {
  it("has the metadata columns only: no session id and no rule hits", () => {
    const text = eventsToCsv([event({})]);
    const [header, row] = text.trim().split("\r\n");
    expect(header).toBe("id,time,client,model,upstream,status,result,error,error_detail,duration_ms,hits,mode");
    expect(row).toBe("1,2026-01-10 11:58:00,cli,m,api.example.com,200,Answered,,,10,2,llm");
    expect(text).not.toContain("s-secret");
    expect(text).not.toContain("EMAIL");
  });

  it("quotes a client name or error detail that holds a comma, a quote or a newline", () => {
    const text = eventsToCsv([
      event({ client: 'a,"b"', status: 502, error: "upstream_5xx", error_detail: "overloaded,\nretry later" }),
    ]);
    expect(text).toContain('"a,""b"""');
    expect(text).toContain('"overloaded,\nretry later"');
  });

  it("writes relay for a relay row and llm for the rest", () => {
    const rows = eventsToCsv([event({ mode: "relay" }), event({ mode: "llm" }), event({})]).trim().split("\r\n");
    expect(rows.slice(1).map((r) => r.split(",").at(-1))).toEqual(["relay", "llm", "llm"]);
  });

  it("is just the header for no rows", () => {
    expect(eventsToCsv([]).trim().split("\r\n")).toHaveLength(1);
  });
});

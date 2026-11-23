import { describe, expect, it } from "vitest";
import { formatBytes, matchViews, payloadBytes, ruleLabels } from "./run-view";

describe("matchViews", () => {
  it("reads the original value of each match, null when the row has none", () => {
    const stored = [
      { message: 0, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 5, end: 21, part: null, value: "anna@example.com" },
      { message: 1, rule_name: "phone", label: "PHONE", placeholder: "<PHONE_1>", start: 0, end: 8, part: null },
    ];
    const views = matchViews(stored);
    expect(views).toHaveLength(2);
    expect(views[0].value).toBe("anna@example.com");
    expect(views[0].label).toBe("EMAIL");
    expect(views[1].value).toBeNull();
    expect(views[1].placeholder).toBe("<PHONE_1>");
  });

  it("parses a matches column stored as a raw string, and gives nothing for junk", () => {
    expect(matchViews('[{"rule_name":"email","label":"EMAIL","value":"a@b.co"}]')[0].value).toBe("a@b.co");
    expect(matchViews("not json")).toEqual([]);
    expect(matchViews(null)).toEqual([]);
  });

  it("keeps the value aligned with its match when the list holds non-object items", () => {
    const views = matchViews([42, { label: "EMAIL", value: "x@y.z" }]);
    expect(views).toHaveLength(1);
    expect(views[0].value).toBe("x@y.z");
  });
});

describe("ruleLabels", () => {
  it("lists the distinct labels in order of first appearance", () => {
    const views = matchViews([{ label: "EMAIL" }, { label: "PHONE" }, { label: "EMAIL" }, { label: "" }]);
    expect(ruleLabels(views)).toEqual(["EMAIL", "PHONE"]);
  });
});

describe("payloadBytes and formatBytes", () => {
  it("counts UTF-8 bytes of a string and of an object's JSON", () => {
    expect(payloadBytes("é")).toBe(2);
    expect(payloadBytes({ a: 1 })).toBe(JSON.stringify({ a: 1 }).length);
    expect(payloadBytes(null)).toBe(0);
  });

  it("shows bytes below 1 KB and KB above", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });
});

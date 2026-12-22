import { describe, expect, it } from "vitest";
import {
  authorizationValue,
  buildInput,
  draftFromCase,
  draftFromTemplate,
  freeName,
  getSecrets,
  isDirty,
  leafPaths,
  setSecrets,
  suggestGenerator,
  TEMPLATES,
} from "./testlab-model";
import type { TestlabCase } from "@/lib/api-testlab";

describe("leafPaths", () => {
  it("lists nested and array leaves, one path per array", () => {
    const leaves = leafPaths({ a: { b: "x" }, items: [{ n: 1 }, { n: 2 }], tags: ["p", "q"], ok: true, none: null });
    expect(leaves.map((l) => l.path)).toEqual(["a.b", "items[*].n", "tags[*]", "ok"]);
  });
});

describe("suggestGenerator", () => {
  it.each([
    ["customer_email", "string", "email"],
    ["msisdn", "string", "msisdn"],
    ["iban", "string", "iban"],
    ["ip_address", "string", "ipv4"],
    ["created_at", "string", "timestamp"],
    ["order_id", "string", "sequence"],
    ["requester_name", "string", "name"],
    ["description", "string", "text"],
    ["office", "string", "keep"],
    ["quantity", "number", "int"],
    ["amount", "number", "decimal"],
    ["sla_met", "boolean", "bool"],
  ] as const)("%s -> %s", (name, kind, want) => {
    const value = kind === "number" ? (name === "amount" ? 1.5 : 3) : kind === "boolean" ? true : "x";
    expect(suggestGenerator(name, kind, value)).toBe(want);
  });
});

describe("authorizationValue", () => {
  it("prefixes a bare token, keeps a Bearer one, drops an empty one", () => {
    expect(authorizationValue("abc")).toBe("Bearer abc");
    expect(authorizationValue("Bearer abc")).toBe("Bearer abc");
    expect(authorizationValue("  ")).toBeUndefined();
  });
});

describe("secrets", () => {
  it("are kept per route", () => {
    setSecrets("r1", { token: "t", key: "k" });
    expect(getSecrets("r1")).toEqual({ token: "t", key: "k" });
    expect(getSecrets("r2")).toEqual({ token: "", key: "" });
  });
});

describe("templates", () => {
  it("offer Sales, Ticket and Mobile connection, and every field path exists in the example", () => {
    expect(TEMPLATES.map((t) => t.label)).toEqual(["Sales", "Ticket", "Mobile connection"]);
    for (const t of TEMPLATES) {
      const paths = leafPaths(t.message).map((l) => l.path);
      for (const f of t.fields) expect(paths).toContain(f.path);
      expect(t.fields.find((f) => /_id$/.test(f.path))?.type).toBe("sequence");
      expect(t.fields.some((f) => f.type === "list")).toBe(true);
      const draft = draftFromTemplate(t, ["sales", "tickets", "mobile"], []);
      expect(buildInput(draft).ok).toBe(true);
    }
  });

  it("takes a free name and falls back to the first route", () => {
    const d = draftFromTemplate(TEMPLATES[0]!, ["only"], ["Sales"]);
    expect(d.name).toBe("Sales 2");
    expect(d.route_id).toBe("only");
    expect(freeName("a", ["A", "a 2"])).toBe("a 3");
  });
});

describe("draft and build", () => {
  const saved = (): TestlabCase => {
    const t = TEMPLATES[1]!;
    return {
      id: 5,
      name: "T",
      route_id: "tickets",
      message: t.message,
      fields: t.fields,
      id_field: "",
      per_minute: 60,
      total: 100,
      seed: 1,
      created_at: "",
      updated_at: "",
    };
  };

  it("round-trips a saved case without being dirty", () => {
    const c = saved();
    const d = draftFromCase(c);
    const built = buildInput(d);
    expect(built.ok && built.input.fields).toEqual(c.fields);
    expect(isDirty(d, c)).toBe(false);
    expect(isDirty({ ...d, total: "7" }, c)).toBe(true);
  });

  it("reports bad numbers, bad JSON and bad parameters", () => {
    const d = draftFromCase(saved());
    expect(buildInput({ ...d, per_minute: "0" })).toMatchObject({ ok: false });
    expect(buildInput({ ...d, total: "10001" })).toMatchObject({ ok: false });
    expect(buildInput({ ...d, messageText: "{" })).toMatchObject({ ok: false });
    expect(buildInput({ ...d, rows: { ...d.rows, team: { type: "list", params: "[1]" } } })).toMatchObject({ ok: false });
    expect(buildInput({ ...d, name: "" })).toMatchObject({ ok: false });
    expect(buildInput({ ...d, name: "" }, true).ok).toBe(true);
  });

  it("leaves out fields that are kept", () => {
    const d = draftFromCase(saved());
    const built = buildInput({ ...d, rows: { ...d.rows, team: { type: "keep", params: "" } } });
    expect(built.ok && built.input.fields.some((f) => f.path === "team")).toBe(false);
  });
});

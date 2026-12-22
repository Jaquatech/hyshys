import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExplainPanel } from "@/components/tester/ExplainPanel";
import { buildNameResolver } from "@/components/tester/rule-names";
import { stubApi } from "@/components/rules/test-helpers";
import type { Rule, TestMatch, TestNeedContext } from "@/lib/types";

const RULES: Rule[] = [
  { id: 1, name: "es.dni", kind: "builtin", pattern: "es.dni", label: "NATIONAL_ID", enabled: true, display_name: "Spanish DNI" },
  { id: 2, name: "email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true, display_name: "Email" },
];

const TEXT = "DNI 12345678Z mail anna@example.com ref 99999999";
const MATCHES: TestMatch[] = [
  {
    rule_name: "es.dni",
    label: "NATIONAL_ID",
    placeholder: "<NATIONAL_ID_1>",
    start: 4,
    end: 13,
    value: "12345678Z",
    why: { tier: "T1", keyword: "dni", distance: 12 },
  },
  {
    rule_name: "email",
    label: "EMAIL",
    placeholder: "<EMAIL_1>",
    start: 19,
    end: 35,
    value: "anna@example.com",
    why: { tier: "T0" },
  },
];
const NEEDS: TestNeedContext[] = [
  {
    rule_name: "es.dni",
    start: 40,
    end: 48,
    keywords: ["dni", "documento"],
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ExplainPanel", () => {
  it("shows match acceptance reasons (T0/T1/T2) and skipped candidates in plain words", () => {
    render(
      <ExplainPanel
        text={TEXT}
        matches={MATCHES}
        needsContext={NEEDS}
        rules={RULES}
        resolveName={buildNameResolver(RULES, [])}
      />,
    );

    expect(screen.getByText(/Accepted because "dni" is 12 characters nearby/)).toBeInTheDocument();
    expect(screen.getByText(/Accepted by format or checksum/)).toBeInTheDocument();
    expect(screen.getByText("Skipped: needs a keyword nearby")).toBeInTheDocument();
    expect(screen.getByText("99999999")).toBeInTheDocument();
    expect(screen.getByText(/dni, documento/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("supports 1-click adding a keyword to a custom rule and adding a span to the allow list", async () => {
    const calls = stubApi({
      "POST /api/rules": () => ({ status: 201, body: { id: 9, name: "Keyword dni", kind: "keyword", pattern: "dni", label: "NATIONAL_ID", enabled: true } }),
      "GET /api/settings/allowlist": () => ({ status: 200, body: { entries: ["existing"] } }),
      "PUT /api/settings/allowlist": () => ({ status: 200, body: { entries: ["existing", "99999999"] } }),
    });

    render(
      <ExplainPanel
        text={TEXT}
        matches={MATCHES}
        needsContext={NEEDS}
        rules={RULES}
        resolveName={buildNameResolver(RULES, [])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: 'Add "dni" to custom rule' }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/rules")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/rules")!.body).toEqual({
      name: "Keyword dni",
      kind: "keyword",
      pattern: "dni",
      label: "NATIONAL_ID",
      enabled: true,
    });
    expect(await screen.findByText(/Created custom keyword rule "Keyword dni"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add 99999999 to allow list" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path === "/api/settings/allowlist")).toBe(true));
    expect(calls.find((c) => c.method === "PUT" && c.path === "/api/settings/allowlist")!.body).toEqual({
      entries: ["existing", "99999999"],
    });
    expect(await screen.findByText(/Added "99999999" to the allow list/)).toBeInTheDocument();
  });
});

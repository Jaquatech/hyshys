import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubApi, stubResizeObserver, type Call } from "@/components/rules/test-helpers";
import { RuleSetsPage } from "@/pages/RuleSetsPage";
import type { CoverageResponse, PackDetail, PackSummary, ResolutionView } from "@/lib/api-profiles";

const PACKS: PackSummary[] = [
  {
    pack: "eu-core",
    version: "0.1.0",
    kind: "core",
    title: "EU core",
    reviewed: true,
    countries: ["EU", "ES", "PT"],
    languages: ["en"],
    installed_at: "2026-12-01 10:00:00",
    rule_count: 2,
    by_category: { VAT: 2 },
    by_country: { ES: 1, PT: 1 },
  },
  {
    pack: "country-es",
    version: "0.1.0",
    kind: "country",
    title: "Spain",
    reviewed: false,
    countries: ["ES"],
    languages: ["es"],
    installed_at: "2026-12-01 10:00:00",
    rule_count: 3,
    by_category: { NATIONAL_ID: 2, TAX_ID: 1 },
    by_country: { ES: 3 },
  },
];

const ES_DETAIL: PackDetail = {
  ...PACKS[1],
  sources: [],
  sample_texts: ["Mi DNI es 12345678Z y 99999999."],
  rules: [],
};

const RESOLUTION: ResolutionView = {
  name: "es-health",
  countries: ["ES"],
  domains: ["health"],
  sensitivity: "strict",
  label_mode: "category",
  allowlist: [],
  packs: ["country-es", "eu-core"],
  rules: [
    {
      rule_id: 10,
      key: "es.dni",
      kind: "pack",
      pack: "country-es",
      country: "ES",
      category: "NATIONAL_ID",
      confidence: "high",
      label: "DNI",
      enabled: true,
    },
  ],
  by_category: { NATIONAL_ID: 1 },
  notices: [
    {
      code: "unreviewed_pack",
      pack: "country-es",
      message: "Pack country-es is unreviewed; verify in shadow mode before enforcing.",
    },
  ],
};

const COVERAGE: CoverageResponse = {
  countries: ["ES"],
  categories: ["NATIONAL_ID"],
  cells: [
    {
      country: "ES",
      category: "NATIONAL_ID",
      total: 1,
      active: 1,
      reviewed: false,
      status: "experimental",
      rules: [{ id: 10, spec_id: "es.dni", display_name: "DNI", confidence: "high", active: true }],
    },
  ],
};

function stubWizardApi() {
  return stubApi({
    "GET /api/rule-sets": () => ({
      status: 200,
      body: [{ id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], mode: "enforce", created_at: null }],
    }),
    "GET /api/rules": () => ({ status: 200, body: [] }),
    "GET /api/clients": () => ({
      status: 200,
      body: [{ name: "office-es", rule_set_id: null, last_seen: "2026-12-01 10:00:00" }],
    }),
    "GET /api/packs": () => ({ status: 200, body: PACKS }),
    "GET /api/packs/country-es": () => ({ status: 200, body: ES_DETAIL }),
    "POST /api/profiles/resolve": () => ({ status: 200, body: RESOLUTION }),
    "GET /api/coverage": () => ({ status: 200, body: COVERAGE }),
    "POST /api/test": () => ({
      status: 200,
      body: {
        cleaned: "Mi DNI es <NATIONAL_ID_1> y 99999999.",
        matches: [
          {
            rule_name: "es.dni",
            label: "NATIONAL_ID",
            placeholder: "<NATIONAL_ID_1>",
            start: 10,
            end: 19,
            value: "12345678Z",
          },
        ],
        needs_context: [{ rule_name: "es.nuss", start: 22, end: 30, keywords: ["nuss", "seguridad social"] }],
        rules: [],
        errors: [],
        total_micros: 120,
      },
    }),
    "POST /api/profiles": () => ({
      status: 201,
      body: {
        id: 1,
        name: "es-health",
        profile: { schema: 1, name: "es-health" },
        applied_rule_set_id: 2,
        applied_rule_set_name: "es-health",
        modified: false,
        created_at: "2026-12-01 10:00:00",
        updated_at: "2026-12-01 10:00:00",
      },
    }),
  });
}

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProfileWizardDialog on RuleSetsPage", () => {
  it("walks through all 4 steps, previews with needs_context, defaults to Shadow, and submits POST /api/profiles", async () => {
    const calls: Call[] = stubWizardApi();
    render(
      <MemoryRouter>
        <RuleSetsPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /New from profile/i }));
    const dialog = await screen.findByRole("dialog");

    // Step 1: Countries (search & EU grouping + rule count)
    expect(within(dialog).getByText("Step 1 of 4: Countries")).toBeInTheDocument();
    expect(within(dialog).getByText("4 rules")).toBeInTheDocument(); // ES: 1 eu-core + 3 country-es
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search countries" }), { target: { value: "Spain" } });
    fireEvent.click(within(dialog).getByLabelText(/Spain/i));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    // Step 2: Data (Health warning + Use strict)
    expect(within(dialog).getByText("Step 2 of 4: Data")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText(/Health/i));
    expect(within(dialog).getByText(/special-category data: strict profile/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use strict" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    // Step 3: Sensitivity (strict selected, plain-words table, label mode)
    expect(within(dialog).getByText("Step 3 of 4: Sensitivity")).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "Strict" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: /Category/i })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    // Step 4: Review (notices, preview, skipped candidate, shadow default, client assign)
    expect(await within(dialog).findByText(/Pack country-es is unreviewed/i)).toBeInTheDocument();
    expect(await within(dialog).findByText("Skipped: needs a keyword nearby")).toBeInTheDocument();
    expect(within(dialog).getByText(/99999999 \(es\.nuss\)/)).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "Shadow: reports only" })).toBeChecked();
    fireEvent.click(within(dialog).getByLabelText("office-es"));

    fireEvent.click(within(dialog).getByRole("button", { name: "Create rule set" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/profiles")).toBe(true));
    const post = calls.find((c) => c.method === "POST" && c.path === "/api/profiles")!;
    expect(post.body).toEqual({
      schema: 1,
      name: "es-health",
      countries: ["ES"],
      domains: ["health"],
      include: ["eu-core"],
      sensitivity: "strict",
      label_mode: "category",
      mode: "shadow",
      clients: ["office-es"],
    });
    expect(await screen.findByText(/Created profile rule set "es-health" in shadow mode/i)).toBeInTheDocument();
  });

  it("renders the Coverage tab on RuleSetsPage", async () => {
    stubWizardApi();
    render(
      <MemoryRouter>
        <RuleSetsPage />
      </MemoryRouter>,
    );

    const covTab = await screen.findByRole("tab", { name: "Coverage" });
    fireEvent.mouseDown(covTab, { button: 0 });
    fireEvent.click(covTab);

    expect(
      await screen.findByRole("button", { name: /Spain, National ID: 1 of 1 rules active \(experimental\)/i }),
    ).toBeInTheDocument();
  });
});

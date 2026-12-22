import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CoverageMatrix } from "@/components/profiles/CoverageMatrix";
import type { CoverageResponse } from "@/lib/api-profiles";

const sampleCoverage: CoverageResponse = {
  countries: ["EU", "ES", "FI"],
  categories: ["NATIONAL_ID", "VAT"],
  cells: [
    {
      country: "EU",
      category: "VAT",
      total: 1,
      active: 1,
      reviewed: true,
      status: "covered",
      rules: [{ id: 1, spec_id: "eu.vat.es", display_name: "Spanish VAT", confidence: "high", active: true }],
    },
    {
      country: "ES",
      category: "NATIONAL_ID",
      total: 2,
      active: 1,
      reviewed: false,
      status: "experimental",
      rules: [
        { id: 2, spec_id: "es.dni", display_name: "DNI", confidence: "high", active: true },
        { id: 3, spec_id: "es.nie", display_name: "NIE", confidence: "high", active: false },
      ],
    },
    {
      country: "FI",
      category: "NATIONAL_ID",
      total: 1,
      active: 0,
      reviewed: false,
      status: "none",
      rules: [{ id: 4, spec_id: "fi.hetu", display_name: "HETU", confidence: "high", active: false }],
    },
  ],
};

describe("CoverageMatrix", () => {
  it("renders accessible button cells with covered, experimental, and none statuses", () => {
    render(<CoverageMatrix data={sampleCoverage} />);

    expect(
      screen.getByRole("button", { name: /EU core, VAT: 1 of 1 rules active \(covered\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Spain, National ID: 1 of 2 rules active \(experimental\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Finland, National ID: 0 of 1 rules active \(not included\)/i }),
    ).toBeInTheDocument();
  });

  it("opens the rule list when a cell is clicked and toggles off on second click", () => {
    render(<CoverageMatrix data={sampleCoverage} />);

    const cell = screen.getByRole("button", { name: /Spain, National ID/i });
    fireEvent.click(cell);
    const panel = screen.getByRole("region", { name: /Rules for Spain, National ID/i });
    expect(within(panel).getByText("DNI")).toBeInTheDocument();
    expect(within(panel).getByText("es.nie · high")).toBeInTheDocument();
    expect(within(panel).getByText("Experimental")).toBeInTheDocument();

    fireEvent.click(cell);
    expect(screen.queryByRole("region", { name: /Rules for Spain, National ID/i })).not.toBeInTheDocument();
  });
});

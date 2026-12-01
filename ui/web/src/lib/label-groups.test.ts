import { describe, expect, it } from "vitest";
import { HIGHLIGHT_COLORS } from "@/lib/highlight-colors";
import { BUILTIN_LABEL_GROUPS, groupHits, groupOf, groupOfRule, LABEL_GROUPS } from "@/lib/label-groups";

// The labels of the 12 built-in detectors in internal/rules/detectors.go.
const BUILTIN_LABELS = [
  "EMAIL",
  "IPV4",
  "PRIVATE_KEY",
  "JWT",
  "API_KEY",
  "AWS_KEY",
  "SECRET",
  "IBAN",
  "CARD",
  "HETU",
  "BUSINESS_ID",
  "PHONE",
];

describe("label groups", () => {
  it("maps every built-in label to a group other than Your rules", () => {
    for (const label of BUILTIN_LABELS) {
      expect(BUILTIN_LABEL_GROUPS[label], label).toBeDefined();
      expect(groupOf(label), label).not.toBe("custom");
    }
  });

  it("sends unknown labels to Your rules", () => {
    expect(groupOf("CUSTOMER")).toBe("custom");
  });

  it("maps every label of the ui14 groups, in the order People, Network, Secrets, Money, Company, Your rules", () => {
    expect(LABEL_GROUPS.map((g) => g.id)).toEqual(["people", "network", "secrets", "money", "company", "custom"]);
    const expected: Record<string, string[]> = {
      people: ["EMAIL", "PHONE", "HETU", "NAME", "NATIONAL_ID", "TAX_ID_PERSON", "SOCIAL_SECURITY", "DOCUMENT", "POSTAL"],
      network: ["IPV4"],
      secrets: ["PRIVATE_KEY", "JWT", "API_KEY", "AWS_KEY", "SECRET"],
      money: ["IBAN", "CARD", "BANK", "BIC", "SEPA_CREDITOR_ID", "PAYMENT_REF", "RF_REFERENCE"],
      company: ["ORG", "BUSINESS_ID", "VAT", "COMPANY_ID", "TAX_ID_COMPANY", "EORI", "LEI", "LEITWEG_ID"],
    };
    for (const [group, labels] of Object.entries(expected)) {
      for (const label of labels) expect(groupOf(label), label).toBe(group);
    }
    // BUSINESS_ID moved from Money to Company.
    expect(groupOf("business_id")).toBe("company");
  });

  it("Company is pink and Your rules coral", () => {
    const color = (id: string) => LABEL_GROUPS.find((g) => g.id === id)!.color;
    expect(color("company")).toBe(HIGHLIGHT_COLORS[4].underline);
    expect(color("custom")).toBe(HIGHLIGHT_COLORS[5].underline);
  });

  it("groups a pack rule with an unlisted label by its category", () => {
    expect(groupOf("MY_VAT_LABEL", "VAT")).toBe("company");
    expect(groupOf("MY_ID", "NATIONAL_ID")).toBe("people");
    expect(groupOf("MY_ID", "NOPE")).toBe("custom");
    // A listed label wins over the category.
    expect(groupOf("IBAN", "VAT")).toBe("money");
    const pack = { label: "X_ID", pack: "country-nl", category: "BANK" };
    expect(groupOfRule(pack)).toBe("money");
    // A custom rule has no category: unlisted label stays in Your rules.
    expect(groupOfRule({ label: "X_ID", pack: null, category: "BANK" })).toBe("custom");
  });

  it("sums hits per group, orders labels by hits and leaves empty groups out", () => {
    const grouped = groupHits([
      { label: "PHONE", hits: 2 },
      { label: "EMAIL", hits: 5 },
      { label: "CUSTOMER", hits: 1 },
      { label: "IPV4", hits: 0 },
    ]);
    expect(grouped.map((g) => [g.group.id, g.hits])).toEqual([
      ["people", 7],
      ["custom", 1],
    ]);
    expect(grouped[0].labels.map((l) => l.label)).toEqual(["EMAIL", "PHONE"]);
  });
});

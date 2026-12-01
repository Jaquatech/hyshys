import { HIGHLIGHT_COLORS } from "@/lib/highlight-colors";
import type { Rule } from "@/lib/types";

// The fixed map from a placeholder label to the group the Rules page, the Rule sets page and "What was hushed" show
// (spec section 4, ui14). Labels that are not listed here (custom rules) go to "Your rules". A pack rule whose label
// is not listed is grouped by its category (the category names are label names too).

export type LabelGroupId = "people" | "network" | "secrets" | "money" | "company" | "custom";

export interface LabelGroup {
  id: LabelGroupId;
  name: string;
  // What the rules of the group cover, as one short phrase. Empty for custom rules.
  note: string;
  // Colour of the swatch and the bar segment. Taken from the highlight palette, the single source of these colours.
  color: string;
}

export const LABEL_GROUPS: readonly LabelGroup[] = [
  { id: "people", name: "People and contact", note: "email, phone, names, personal and social IDs, documents", color: HIGHLIGHT_COLORS[0].underline },
  { id: "network", name: "Network", note: "IPv4", color: HIGHLIGHT_COLORS[1].underline },
  { id: "secrets", name: "Secrets", note: "API keys, tokens, passwords", color: HIGHLIGHT_COLORS[2].underline },
  { id: "money", name: "Money", note: "IBAN, cards, bank accounts, payment references", color: HIGHLIGHT_COLORS[3].underline },
  { id: "company", name: "Company", note: "organizations, business IDs, VAT, EORI, LEI", color: HIGHLIGHT_COLORS[4].underline },
  { id: "custom", name: "Your rules", note: "", color: HIGHLIGHT_COLORS[5].underline },
];

// Labels (placeholder labels of the built-in detectors and the pack rules, and pack categories) and the group of each.
export const BUILTIN_LABEL_GROUPS: Readonly<Record<string, LabelGroupId>> = {
  EMAIL: "people",
  PHONE: "people",
  HETU: "people",
  NAME: "people",
  NATIONAL_ID: "people",
  TAX_ID_PERSON: "people",
  SOCIAL_SECURITY: "people",
  DOCUMENT: "people",
  POSTAL: "people",
  IPV4: "network",
  PRIVATE_KEY: "secrets",
  JWT: "secrets",
  API_KEY: "secrets",
  AWS_KEY: "secrets",
  SECRET: "secrets",
  IBAN: "money",
  CARD: "money",
  BANK: "money",
  BIC: "money",
  SEPA_CREDITOR_ID: "money",
  PAYMENT_REF: "money",
  RF_REFERENCE: "money",
  ORG: "company",
  BUSINESS_ID: "company",
  VAT: "company",
  COMPANY_ID: "company",
  TAX_ID_COMPANY: "company",
  EORI: "company",
  LEI: "company",
  LEITWEG_ID: "company",
};

// The group of a label; a pack rule passes its category, which decides when the label is not listed.
export function groupOf(label: string, category?: string | null): LabelGroupId {
  return (
    BUILTIN_LABEL_GROUPS[label.toUpperCase()] ??
    (category ? BUILTIN_LABEL_GROUPS[category.toUpperCase()] : undefined) ??
    "custom"
  );
}

// The group of a rule: by its label, for a pack rule with an unlisted label by its category.
export function groupOfRule(rule: Pick<Rule, "label" | "pack" | "category">): LabelGroupId {
  return groupOf(rule.label, rule.pack ? rule.category : null);
}

export interface LabelHits {
  label: string;
  hits: number;
}

export interface GroupedHits {
  group: LabelGroup;
  hits: number;
  // Labels of the group, most hits first.
  labels: LabelHits[];
}

// Groups the per-label hits. Groups without hits are left out; the order is the order of LABEL_GROUPS.
export function groupHits(byLabel: readonly LabelHits[]): GroupedHits[] {
  const out: GroupedHits[] = LABEL_GROUPS.map((group) => ({ group, hits: 0, labels: [] }));
  for (const row of byLabel) {
    if (row.hits <= 0) continue;
    const target = out.find((g) => g.group.id === groupOf(row.label));
    if (!target) continue;
    target.hits += row.hits;
    target.labels.push(row);
  }
  for (const g of out) g.labels.sort((a, b) => b.hits - a.hits || a.label.localeCompare(b.label));
  return out.filter((g) => g.hits > 0);
}

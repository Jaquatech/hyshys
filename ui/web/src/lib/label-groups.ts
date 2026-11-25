import { HIGHLIGHT_COLORS } from "@/lib/highlight-colors";

// The fixed map from a placeholder label to the group "What was hushed" shows (spec section 4). Labels that are not
// listed here (custom rules) go to "Your rules".

export type LabelGroupId = "people" | "network" | "secrets" | "money" | "custom";

export interface LabelGroup {
  id: LabelGroupId;
  name: string;
  // What the built-ins of the group cover, as one short phrase. Empty for custom rules.
  note: string;
  // Colour of the swatch and the bar segment. Taken from the highlight palette, the single source of these colours.
  color: string;
}

export const LABEL_GROUPS: readonly LabelGroup[] = [
  { id: "people", name: "People and contact", note: "email, phone, HETU", color: HIGHLIGHT_COLORS[0].underline },
  { id: "network", name: "Network", note: "IPv4", color: HIGHLIGHT_COLORS[1].underline },
  { id: "secrets", name: "Secrets", note: "API keys, tokens, passwords", color: HIGHLIGHT_COLORS[2].underline },
  { id: "money", name: "Money", note: "IBAN, cards, business IDs", color: HIGHLIGHT_COLORS[3].underline },
  { id: "custom", name: "Your rules", note: "", color: HIGHLIGHT_COLORS[4].underline },
];

// Labels of the built-in detectors (internal/rules/detectors.go) and the group of each.
export const BUILTIN_LABEL_GROUPS: Readonly<Record<string, LabelGroupId>> = {
  EMAIL: "people",
  PHONE: "people",
  HETU: "people",
  IPV4: "network",
  PRIVATE_KEY: "secrets",
  JWT: "secrets",
  API_KEY: "secrets",
  AWS_KEY: "secrets",
  SECRET: "secrets",
  IBAN: "money",
  CARD: "money",
  BUSINESS_ID: "money",
};

export function groupOf(label: string): LabelGroupId {
  return BUILTIN_LABEL_GROUPS[label.toUpperCase()] ?? "custom";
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

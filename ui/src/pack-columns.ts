import type { DatabaseSync } from "node:sqlite";

// The proxy adds the pack columns to `rules` when it opens the database (internal/store/migrate.go). The admin API
// may start first, against a file the new proxy has not migrated yet, so it asks before it reads them.
export function hasPackColumns(db: DatabaseSync): boolean {
  const cols = db.prepare("PRAGMA table_info(rules)").all() as unknown as { name: string }[];
  return cols.some((c) => c.name === "pack_id");
}

// The SELECT list and FROM clause for a rule row: pack id, country and retired flag come from the pack columns
// when they exist, else they are NULL, NULL and 0.
export function ruleColumns(db: DatabaseSync): { select: string; from: string } {
  if (hasPackColumns(db)) {
    return {
      select:
        "r.id AS id, r.name AS name, r.kind AS kind, r.pattern AS pattern, r.label AS label, r.enabled AS enabled, " +
        "p.pack AS pack, r.country AS country, r.retired AS retired",
      from: "rules r LEFT JOIN rule_packs p ON p.id = r.pack_id",
    };
  }
  return {
    select:
      "r.id AS id, r.name AS name, r.kind AS kind, r.pattern AS pattern, r.label AS label, r.enabled AS enabled, " +
      "NULL AS pack, NULL AS country, 0 AS retired",
    from: "rules r",
  };
}

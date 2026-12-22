import type { DatabaseSync } from "node:sqlite";

// The proxy adds the pack columns to `rules` when it opens the database (internal/store/migrate.go). The admin API
// may start first, against a file the new proxy has not migrated yet, so it asks before it reads them.
function ruleTableColumns(db: DatabaseSync): Set<string> {
  const cols = db.prepare("PRAGMA table_info(rules)").all() as unknown as { name: string }[];
  return new Set(cols.map((c) => c.name));
}

// The stage column (st02a) may be missing too: rules then report "pre" and "post" cannot be stored.
export function hasStageColumn(db: DatabaseSync): boolean {
  return ruleTableColumns(db).has("stage");
}

export function hasPackColumns(db: DatabaseSync): boolean {
  return ruleTableColumns(db).has("pack_id");
}

// The SELECT list and FROM clause for a rule row: pack id, country and retired flag come from the pack columns
// when they exist, else they are NULL, NULL and 0. display_name, title and category (ui14) are separate columns
// that an older proxy has not added yet: NULL when missing, and the API turns '' into null.
export function ruleColumns(db: DatabaseSync): { select: string; from: string } {
  const have = ruleTableColumns(db);
  const extra = (col: string) => (have.has(col) ? `r.${col} AS ${col}` : `NULL AS ${col}`);
  const stage = have.has("stage") ? "r.stage AS stage" : "'pre' AS stage";
  const tail = `, ${extra("display_name")}, ${extra("title")}, ${extra("category")}, ${extra("confidence")}, ${stage}`;
  if (have.has("pack_id")) {
    return {
      select:
        "r.id AS id, r.name AS name, r.kind AS kind, r.pattern AS pattern, r.label AS label, r.enabled AS enabled, " +
        "p.pack AS pack, r.country AS country, r.retired AS retired" +
        tail,
      from: "rules r LEFT JOIN rule_packs p ON p.id = r.pack_id",
    };
  }
  return {
    select:
      "r.id AS id, r.name AS name, r.kind AS kind, r.pattern AS pattern, r.label AS label, r.enabled AS enabled, " +
      "NULL AS pack, NULL AS country, 0 AS retired" +
      tail,
    from: "rules r",
  };
}

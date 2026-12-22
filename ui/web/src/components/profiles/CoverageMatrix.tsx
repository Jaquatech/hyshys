import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { CoverageCell, CoverageResponse, CoverageStatus } from "@/lib/api-profiles";
import { categoryLabel, countryName } from "@/components/profiles/profile-model";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<CoverageStatus, string> = {
  covered: "border-safe/40 bg-safe/15 text-safe hover:bg-safe/25",
  experimental: "border-warning/40 bg-warning/15 text-warning hover:bg-warning/25",
  none: "border-line bg-glass text-text-3 hover:bg-glass-2",
};

const STATUS_LABEL: Record<CoverageStatus, string> = {
  covered: "covered",
  experimental: "experimental",
  none: "not included",
};

interface CoverageMatrixProps {
  data: CoverageResponse;
  /** Optional override for unsaved profile drafts: spec ids active in the draft. */
  activeSpecIds?: ReadonlySet<string>;
  /** Optional list of countries to focus on (always includes EU). */
  focusCountries?: readonly string[];
}

export function CoverageMatrix({ data, activeSpecIds, focusCountries }: CoverageMatrixProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedInherited, setSelectedInherited] = useState<{ country: string; category: string; label: string; rules: string[] } | null>(null);
  const [showAll, setShowAll] = useState(false);

  const cellMap = useMemo(() => {
    const map = new Map<string, CoverageCell>();
    for (const raw of data.cells) {
      let cell = raw;
      if (activeSpecIds !== undefined) {
        const rules = raw.rules.map((r) => ({ ...r, active: activeSpecIds.has(r.spec_id) }));
        const active = rules.filter((r) => r.active).length;
        const status: CoverageStatus = active === 0 ? "none" : raw.reviewed ? "covered" : "experimental";
        cell = { ...raw, rules, active, status };
      }
      map.set(`${cell.country}\0${cell.category}`, cell);
    }
    return map;
  }, [data.cells, activeSpecIds]);

  const packCountries = data.pack_countries;
  const hasPackSubset = Boolean(packCountries && packCountries.length > 0 && data.countries.length > packCountries.length);

  const countries = useMemo(() => {
    if (showAll) return data.countries;
    if (focusCountries && focusCountries.length > 0) {
      const focus = new Set(["EU", ...focusCountries]);
      const filtered = data.countries.filter((cc) => focus.has(cc));
      return filtered.length > 0 ? filtered : data.countries;
    }
    if (hasPackSubset && packCountries) {
      const set = new Set(packCountries);
      const filtered = data.countries.filter((cc) => set.has(cc));
      return filtered.length > 0 ? filtered : data.countries;
    }
    return data.countries;
  }, [data.countries, focusCountries, hasPackSubset, packCountries, showAll]);

  const hasToggle = Boolean(
    (focusCountries && focusCountries.length > 0 && data.countries.length > countries.length) ||
      hasPackSubset ||
      showAll,
  );
  const selectedCell = selectedKey ? cellMap.get(selectedKey) ?? null : null;
  const inheritedMap = data.inherited_by_category ?? {};

  return (
    <div className="grid min-w-0 gap-3">
      {data.universal && data.universal.length > 0 && (
        <section aria-label="Universal and EU-wide baseline" className="grid gap-2">
          <p className="text-xs font-medium text-text-2">Universal &amp; EU-wide baseline</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {data.universal.map((group) => {
              const activeCount = group.items.filter((i) => i.active).length;
              return (
                <div key={group.id} className="grid content-start gap-1.5 rounded-lg border border-line bg-glass p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">{group.title}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-3">
                      {activeCount}/{group.items.length}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {group.items.map((item) => (
                      <Badge
                        key={item.key}
                        variant="outline"
                        className={cn(
                          "px-1.5 py-0 text-[10px]",
                          item.active ? "border-safe/40 bg-safe/10 text-safe" : "text-text-3",
                        )}
                      >
                        {item.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm border border-safe/50 bg-safe/25" />
            Covered (reviewed)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm border border-warning/50 bg-warning/25" />
            Experimental (unreviewed)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm border border-hush/40 bg-hush/10" />
            EU / Built-in
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm border border-line bg-glass" />
            Not included
          </span>
        </div>
        {hasToggle && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-medium text-hush underline-offset-2 hover:underline"
          >
            {showAll
              ? focusCountries && focusCountries.length > 0
                ? "Show selected countries only"
                : `Full country packs (${packCountries?.length ?? countries.length})`
              : `All EU VAT countries (${data.countries.length})`}
          </button>
        )}
      </div>

      {countries.length === 0 || data.categories.length === 0 ? (
        <p className="text-sm text-text-2">No pack rules are installed yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-glass">
          <table className="w-full border-collapse text-xs">
            <caption className="sr-only">Rule coverage by country and data category</caption>
            <thead>
              <tr className="border-b border-line text-left text-text-2">
                <th scope="col" className="sticky left-0 z-10 bg-ink-2 px-3 py-2 font-medium">
                  Country
                </th>
                {data.categories.map((cat) => (
                  <th key={cat} scope="col" className="whitespace-nowrap px-2 py-2 text-center font-medium">
                    {categoryLabel(cat)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {countries.map((cc) => (
                <tr key={cc} className="border-b border-line last:border-0">
                  <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-ink-2 px-3 py-2 text-left font-medium text-foreground">
                    {countryName(cc)} <span className="font-mono text-[11px] text-text-3">{cc}</span>
                  </th>
                  {data.categories.map((cat) => {
                    const key = `${cc}\0${cat}`;
                    const cell = cellMap.get(key);
                    if (!cell) {
                      const inherited = inheritedMap[cat];
                      if (inherited) {
                        const isPicked = selectedInherited?.country === cc && selectedInherited.category === cat;
                        return (
                          <td key={key} className="px-1.5 py-1.5 text-center">
                            <button
                              type="button"
                              aria-label={`${countryName(cc)}, ${categoryLabel(cat)}: covered by ${inherited.label}`}
                              aria-pressed={isPicked}
                              onClick={() => {
                                setSelectedKey(null);
                                setSelectedInherited(isPicked ? null : { country: cc, category: cat, ...inherited });
                              }}
                              className={cn(
                                "inline-flex min-w-[3.25rem] items-center justify-center rounded-md border border-hush/30 bg-hush/10 px-1.5 py-1 text-[10px] font-medium text-hush transition-colors hover:bg-hush/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hush",
                                isPicked && "ring-2 ring-hush ring-offset-1 ring-offset-ink",
                              )}
                            >
                              EU / Built-in
                            </button>
                          </td>
                        );
                      }
                      return (
                        <td key={key} className="px-2 py-1.5 text-center text-text-3">
                          <span aria-hidden>—</span>
                          <span className="sr-only">{`${countryName(cc)}, ${categoryLabel(cat)}: no rules`}</span>
                        </td>
                      );
                    }
                    const selected = selectedKey === key;
                    const label = `${countryName(cc)}, ${categoryLabel(cat)}: ${cell.active} of ${cell.total} rules active (${STATUS_LABEL[cell.status]})`;
                    return (
                      <td key={key} className="px-1.5 py-1.5 text-center">
                        <button
                          type="button"
                          aria-label={label}
                          aria-pressed={selected}
                          onClick={() => {
                            setSelectedInherited(null);
                            setSelectedKey(selected ? null : key);
                          }}
                          className={cn(
                            "inline-flex min-w-[3.25rem] items-center justify-center rounded-md border px-2 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hush",
                            STATUS_STYLE[cell.status],
                            selected && "ring-2 ring-hush ring-offset-1 ring-offset-ink",
                          )}
                        >
                          {cell.active}/{cell.total}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedInherited && (
        <section
          aria-label={`Inherited rules for ${countryName(selectedInherited.country)}, ${categoryLabel(selectedInherited.category)}`}
          className="grid gap-2 rounded-lg border border-line-2 bg-ink-2 p-3 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">
              {countryName(selectedInherited.country)} · {categoryLabel(selectedInherited.category)}
            </h4>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="border-hush/40 bg-hush/10 text-hush">
                EU / Built-in
              </Badge>
              <button
                type="button"
                onClick={() => setSelectedInherited(null)}
                className="text-xs text-text-2 hover:text-foreground"
              >
                Close
              </button>
            </div>
          </div>
          <p className="text-xs text-text-2">
            No separate national spec is needed. Covered by: {selectedInherited.label}.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {selectedInherited.rules.map((r) => (
              <Badge key={r} variant="outline" className="font-mono text-[11px]">
                {r}
              </Badge>
            ))}
          </div>
        </section>
      )}

      {selectedCell && (
        <section
          aria-label={`Rules for ${countryName(selectedCell.country)}, ${categoryLabel(selectedCell.category)}`}
          className="grid gap-2 rounded-lg border border-line-2 bg-ink-2 p-3 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">
              {countryName(selectedCell.country)} · {categoryLabel(selectedCell.category)}
            </h4>
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className={cn(
                  selectedCell.status === "covered" && "border-safe/40 bg-safe/15 text-safe",
                  selectedCell.status === "experimental" && "border-warning/40 bg-warning/15 text-warning",
                )}
              >
                {selectedCell.reviewed ? "Reviewed" : "Experimental"}
              </Badge>
              <button
                type="button"
                onClick={() => setSelectedKey(null)}
                className="text-xs text-text-2 hover:text-foreground"
              >
                Close
              </button>
            </div>
          </div>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {selectedCell.rules.map((r) => (
              <li
                key={r.spec_id}
                className="flex items-center justify-between gap-2 rounded-md border border-line bg-glass px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{r.display_name || r.spec_id}</p>
                  <p className="truncate font-mono text-[11px] text-text-3">
                    {r.spec_id}
                    {r.confidence ? ` · ${r.confidence}` : ""}
                  </p>
                </div>
                <Badge variant="outline" className={r.active ? "border-safe/40 bg-safe/10 text-safe" : "text-text-3"}>
                  {r.active ? "Included" : "Off"}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

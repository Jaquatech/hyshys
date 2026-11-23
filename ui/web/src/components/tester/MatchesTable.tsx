import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNanos, sortByHits, type TesterRuleStat } from "@/lib/api-tester";
import { cn } from "@/lib/utils";
import { highlightStyle } from "@/lib/highlight-colors";
import { labelColors, toCharMatches, type CharMatch } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";

interface MatchesTableProps {
  text: string;
  rules: readonly TesterRuleStat[];
  matches: readonly TestMatch[];
  errors: readonly string[];
  activeIndex: number | null;
  onHover: (index: number | null) => void;
}

// The Candidates column is hidden when its panel is narrower than 380px. The class is a container query on
// the Matches panel (see TesterPage), so no JavaScript measures the width.
export const CANDIDATES_CELL = "hidden @min-[380px]:table-cell";

// One row per rule that ran: name, candidates, matches and time. Rules with matches open with their matches
// listed underneath; rules without hits are hidden unless the toggle is on.
// The table is table-fixed and never scrolls sideways: the rule name truncates (full name in its title).
export function MatchesTable({ text, rules, matches, errors, activeIndex, onHover }: MatchesTableProps) {
  const [showHidden, setShowHidden] = useState(false);
  // Rule names the user has collapsed. Rules with hits start expanded.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const charMatches = useMemo(() => toCharMatches(text, matches), [text, matches]);
  const colors = useMemo(() => labelColors(matches), [matches]);
  const byRule = useMemo(() => {
    const grouped = new Map<string, CharMatch[]>();
    for (const m of charMatches) {
      const list = grouped.get(m.rule_name);
      if (list) list.push(m);
      else grouped.set(m.rule_name, [m]);
    }
    return grouped;
  }, [charMatches]);

  const sorted = useMemo(() => [...rules].sort(sortByHits), [rules]);
  const visible = showHidden ? sorted : sorted.filter((r) => r.matches > 0);

  const toggle = (name: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {errors.length > 0 && (
        <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">
          <ul className="list-disc pl-5">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Switch id="show-hidden-rules" checked={showHidden} onCheckedChange={setShowHidden} />
        <Label htmlFor="show-hidden-rules" className="text-xs text-muted-foreground">
          Show rules without hits
        </Label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">{rules.length === 0 ? "No rules ran." : "No matches."}</p>
        ) : (
          <table className="w-full table-fixed caption-bottom text-sm">
            <colgroup>
              <col />
              <col className="w-16" />
              <col className="w-14" />
              <col className="w-20" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="px-2">Rule</TableHead>
                <TableHead className={cn("px-2 text-right", CANDIDATES_CELL)}>Cand.</TableHead>
                <TableHead className="px-2 text-right">Hits</TableHead>
                <TableHead className="px-2 text-right">Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((rule, i) => {
                const hits = rule.matches > 0;
                const expanded = hits && !collapsed.has(rule.name);
                const own = byRule.get(rule.name) ?? [];
                return (
                  <Fragment key={`${i}:${rule.name}`}>
                    <TableRow className={cn(!hits && "text-muted-foreground")}>
                      <TableCell className="px-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {hits ? (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={`${expanded ? "Collapse" : "Expand"} ${rule.name}`}
                              className="shrink-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() => toggle(rule.name)}
                            >
                              {expanded ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
                            </button>
                          ) : (
                            <span className="size-4 shrink-0" aria-hidden />
                          )}
                          <span className="min-w-0 truncate" title={rule.name}>
                            {rule.name}
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "shrink-0 border-transparent px-2 py-0 text-[11px]",
                            )}
                            style={highlightStyle(colors.get(rule.label) ?? 0)}
                          >
                            {rule.label}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className={cn("px-2 text-right tabular-nums", CANDIDATES_CELL)}>{rule.candidates}</TableCell>
                      <TableCell className="px-2 text-right tabular-nums">{rule.matches}</TableCell>
                      <TableCell className="px-2 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatNanos(rule.nanos)}
                      </TableCell>
                    </TableRow>
                    {expanded &&
                      own.map((m) => (
                        <TableRow
                          key={m.index}
                          data-active={activeIndex === m.index ? "true" : undefined}
                          className={cn("text-xs", activeIndex === m.index && "bg-accent")}
                          onMouseEnter={() => onHover(m.index)}
                          onMouseLeave={() => onHover(null)}
                        >
                          <TableCell colSpan={4} className="py-1.5 pl-9 pr-2">
                            <div className="flex min-w-0 items-center gap-3">
                              <span className="shrink-0 font-mono">{m.placeholder}</span>
                              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={m.value}>
                                {m.value}
                              </span>
                              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                                {`${m.charStart}–${m.charEnd}`}
                              </span>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                  </Fragment>
                );
              })}
            </TableBody>
          </table>
        )}
      </div>
    </div>
  );
}

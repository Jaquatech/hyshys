import { useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { TestRuleStat } from "@/lib/types";

interface RuleStatsTableProps {
  rules: readonly TestRuleStat[];
}

// Per-rule numbers from one run. Rules that had no candidates are muted. Sorted by time, slowest first by default.
export function RuleStatsTable({ rules }: RuleStatsTableProps) {
  const [slowestFirst, setSlowestFirst] = useState(true);
  const sorted = useMemo(
    () => [...rules].sort((a, b) => (slowestFirst ? b.micros - a.micros : a.micros - b.micros)),
    [rules, slowestFirst],
  );

  if (rules.length === 0) {
    return <p className="text-sm text-muted-foreground">No rules ran.</p>;
  }

  const SortIcon = slowestFirst ? ArrowDownWideNarrow : ArrowUpNarrowWide;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setSlowestFirst((v) => !v)}>
          <SortIcon aria-hidden />
          {slowestFirst ? "Time: slowest first" : "Time: fastest first"}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Rule</TableHead>
            <TableHead className="text-right">Candidates</TableHead>
            <TableHead className="text-right">Matches</TableHead>
            <TableHead className="text-right">Time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r, i) => {
            const muted = r.candidates === 0;
            return (
              <TableRow key={`${r.name}-${i}`} className={cn(muted && "text-muted-foreground opacity-60")}>
                <TableCell>{r.name}</TableCell>
                <TableCell className="text-right tabular-nums">{r.candidates}</TableCell>
                <TableCell className="text-right tabular-nums">{r.matches}</TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{`${r.micros} µs`}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

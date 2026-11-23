import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { highlightClass, labelColors, toCharMatches } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";

interface MatchTableProps {
  text: string;
  matches: readonly TestMatch[];
  activeIndex?: number | null;
  onHover?: (index: number | null) => void;
}

// One row per usable match. Positions are character offsets, the same ones the highlighted view uses.
export function MatchTable({ text, matches, activeIndex = null, onHover }: MatchTableProps) {
  const rows = useMemo(() => toCharMatches(text, matches), [text, matches]);
  const colors = useMemo(() => labelColors(matches), [matches]);

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No matches.</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Rule</TableHead>
          <TableHead>Label</TableHead>
          <TableHead>Placeholder</TableHead>
          <TableHead>Value</TableHead>
          <TableHead>Position</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((m) => (
          <TableRow
            key={m.index}
            data-active={activeIndex === m.index ? "true" : undefined}
            className={cn(activeIndex === m.index && "bg-accent")}
            onMouseEnter={onHover ? () => onHover(m.index) : undefined}
            onMouseLeave={onHover ? () => onHover(null) : undefined}
          >
            <TableCell>{m.rule_name}</TableCell>
            <TableCell>
              <Badge variant="outline" className={cn("border-transparent", highlightClass(colors.get(m.label) ?? 0))}>
                {m.label}
              </Badge>
            </TableCell>
            <TableCell className="font-mono text-xs">{m.placeholder}</TableCell>
            <TableCell className="max-w-xs truncate font-mono text-xs" title={m.value}>
              {m.value}
            </TableCell>
            <TableCell className="font-mono text-xs tabular-nums">{`${m.charStart}-${m.charEnd}`}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

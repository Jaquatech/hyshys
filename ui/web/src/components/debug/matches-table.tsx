import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { RawValue } from "@/components/ui/raw-value";
import { Token } from "@/components/ui/token";
import type { MatchView } from "./run-view";

// Where a match sits: message number (1-based), part for array content, and the UTF-8 byte range.
function positionOf(m: MatchView): string {
  const where = [m.message === null ? null : `message ${m.message + 1}`, m.part === null ? null : `part ${m.part + 1}`];
  return [...where.filter(Boolean), `bytes ${m.start}–${m.end}`].join(", ");
}

// The matches of one run. Columns have fixed widths; long text is cut with "…" and the full text is in the title.
// Rows stored before values were recorded show "-" for the original value.
export function MatchesTable({ matches }: { matches: MatchView[] }) {
  if (matches.length === 0) {
    return <p className="text-sm text-text-3">No matches</p>;
  }
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[18%]">Rule</TableHead>
          <TableHead className="w-[12%]">Label</TableHead>
          <TableHead className="w-[16%]">Placeholder</TableHead>
          <TableHead className="w-[32%]">Original value</TableHead>
          <TableHead className="w-[22%]">Position</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {matches.map((m, i) => {
          const rule = m.rule_name || "-";
          const placeholder = m.placeholder || "-";
          const value = m.value ?? "-";
          const position = positionOf(m);
          return (
            <TableRow key={i}>
              <TableCell className="truncate" title={rule}>
                {rule}
              </TableCell>
              <TableCell>
                <Badge variant="violet" className="max-w-full truncate" title={m.label || "-"}>
                  {m.label || "-"}
                </Badge>
              </TableCell>
              <TableCell className="truncate" title={placeholder}>
                {m.placeholder ? <Token>{placeholder}</Token> : placeholder}
              </TableCell>
              <TableCell className="truncate" title={value}>
                {m.value === null ? (
                  value
                ) : (
                  <RawValue className="block truncate font-mono text-xs">{value}</RawValue>
                )}
              </TableCell>
              <TableCell className="truncate text-xs text-muted-foreground" title={position}>
                {position}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

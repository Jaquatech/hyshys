import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { MatchView } from "./run-view";

// Where a match sits: message number (1-based), part for array content, and the UTF-8 byte range.
function positionOf(m: MatchView): string {
  const where = [m.message === null ? null : `message ${m.message + 1}`, m.part === null ? null : `part ${m.part + 1}`];
  return [...where.filter(Boolean), `bytes ${m.start}–${m.end}`].join(", ");
}

// The matches of one run. Rows stored before values were recorded show "-" for the original value.
export function MatchesTable({ matches }: { matches: MatchView[] }) {
  if (matches.length === 0) {
    return <p className="text-sm text-muted-foreground">No matches</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Rule</TableHead>
          <TableHead>Label</TableHead>
          <TableHead>Placeholder</TableHead>
          <TableHead>Original value</TableHead>
          <TableHead>Position</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {matches.map((m, i) => (
          <TableRow key={i}>
            <TableCell>{m.rule_name || "-"}</TableCell>
            <TableCell>
              <Badge variant="violet">{m.label || "-"}</Badge>
            </TableCell>
            <TableCell>
              <code className="font-mono text-xs">{m.placeholder || "-"}</code>
            </TableCell>
            <TableCell>
              <code className="font-mono text-xs break-all">{m.value ?? "-"}</code>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">{positionOf(m)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

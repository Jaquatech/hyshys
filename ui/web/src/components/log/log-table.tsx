import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LogEvent } from "@/lib/api-log";
import { errorLabel, statusLabel, statusTone, TONE_CLASS, truncate } from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";

const DETAIL_CHARS = 80;

interface LogTableProps {
  rows: LogEvent[];
  selectedId: number | null;
  onOpen: (id: number) => void;
}

// The events, newest first. A row opens its detail dialog (Enter or Space on a focused row too).
export function LogTable({ rows, selectedId, onOpen }: LogTableProps) {
  const now = useNow(15_000);

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <Table aria-label="Proxy events">
        <TableHeader>
          <TableRow>
            <TableHead>Time</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Model</TableHead>
            <TableHead>Upstream</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Duration</TableHead>
            <TableHead className="text-right">Hits</TableHead>
            <TableHead>Error</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const selected = row.id === selectedId;
            return (
              <TableRow
                key={row.id}
                tabIndex={0}
                aria-selected={selected}
                data-state={selected ? "selected" : undefined}
                onClick={() => onOpen(row.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpen(row.id);
                  }
                }}
                className={cn("cursor-pointer", selected ? "bg-accent" : "hover:bg-accent/50")}
              >
                <TableCell>
                  <time dateTime={row.ts} title={relativeTime(row.ts, now)} className="whitespace-nowrap">
                    {localTime(row.ts)}
                  </time>
                </TableCell>
                <TableCell className="max-w-[10rem] truncate">{row.client ?? "—"}</TableCell>
                <TableCell className="max-w-[12rem] truncate">{row.model ?? "—"}</TableCell>
                <TableCell className="max-w-[12rem] truncate text-muted-foreground">{row.upstream ?? "—"}</TableCell>
                <TableCell>
                  <span className={cn("font-medium tabular-nums", TONE_CLASS[statusTone(row)])}>{statusLabel(row)}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.duration_ms === null ? "—" : `${row.duration_ms} ms`}
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.hits}</TableCell>
                <TableCell className="max-w-[22rem]">
                  {row.error === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <span
                      className="block truncate"
                      title={row.error_detail ?? errorLabel(row)}
                    >
                      <span className="font-medium">{errorLabel(row)}</span>
                      {row.error_detail && (
                        <span className="text-muted-foreground"> · {truncate(row.error_detail, DETAIL_CHARS)}</span>
                      )}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

import { useEffect } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LogEvent } from "@/lib/api-log";
import { errorLabel, GROUP_LABEL, groupRows, statusLabel, statusTone, TONE_CLASS, truncate } from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";

const DETAIL_CHARS = 80;
const COLUMNS = 8;

interface LogTableProps {
  rows: LogEvent[];
  selectedId: number | null;
  onOpen: (id: number) => void;
  // Puts the rows under status headers with their counts.
  grouped: boolean;
}

// The events, newest first. A row opens the detail panel (Enter or Space on a focused row too).
export function LogTable({ rows, selectedId, onOpen, grouped }: LogTableProps) {
  const now = useNow(15_000);

  // Arrow keys move the selection: keep the selected row in view.
  useEffect(() => {
    if (selectedId === null) return;
    document.querySelector<HTMLElement>(`[data-row-id="${selectedId}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId]);

  const sections = grouped ? groupRows(rows) : [{ group: null, rows }];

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
        {sections.map((section) => (
          <TableBody key={section.group ?? "all"}>
            {section.group !== null && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={COLUMNS} className="bg-muted/40 text-xs font-medium text-muted-foreground">
                  {GROUP_LABEL[section.group]} · {section.rows.length}
                </TableCell>
              </TableRow>
            )}
            {section.rows.map((row) => {
              const selected = row.id === selectedId;
              return (
                <TableRow
                  key={row.id}
                  data-row-id={row.id}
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
                  <TableCell className="min-w-[10rem] max-w-[18rem]">
                    {row.error === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className="block max-w-[18rem] truncate" title={row.error_detail ?? errorLabel(row)}>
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
        ))}
      </Table>
    </div>
  );
}

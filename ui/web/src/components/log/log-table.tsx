import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  errorLabel,
  GROUP_LABEL,
  groupRows,
  modeBadge,
  resultText,
  statusTone,
  TONE_CLASS,
  TONE_DOT_CLASS,
  truncate,
  type TrafficEvent,
} from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";

const DETAIL_CHARS = 80;
const COLUMNS = 8;

interface LogTableProps {
  rows: TrafficEvent[];
  selectedId: number | null;
  onOpen: (id: number) => void;
  // Puts the rows under result headers with their counts.
  grouped: boolean;
}

// The requests, newest first. A row opens the detail panel (Enter or Space on a focused row too).
export function LogTable({ rows, selectedId, onOpen, grouped }: LogTableProps) {
  const now = useNow(15_000);

  // Arrow keys move the selection: keep the selected row in view.
  useEffect(() => {
    if (selectedId === null) return;
    document.querySelector<HTMLElement>(`[data-row-id="${selectedId}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId]);

  const sections = grouped ? groupRows(rows) : [{ group: null, rows }];

  return (
    <div className="overflow-x-auto">
      <Table aria-label="Proxy events">
        <TableHeader>
          <TableRow>
            <TableHead>Time</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Model</TableHead>
            <TableHead>Result</TableHead>
            <TableHead className="text-right">Hushed</TableHead>
            <TableHead className="text-right">Duration</TableHead>
            <TableHead>Mode</TableHead>
            <TableHead>Error</TableHead>
          </TableRow>
        </TableHeader>
        {sections.map((section) => (
          <TableBody key={section.group ?? "all"}>
            {section.group !== null && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={COLUMNS} className="bg-glass text-[12.5px] font-medium text-text-2">
                  {GROUP_LABEL[section.group]} · {section.rows.length}
                </TableCell>
              </TableRow>
            )}
            {section.rows.map((row) => {
              const selected = row.id === selectedId;
              const tone = statusTone(row);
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
                  className={cn("cursor-pointer", selected ? "bg-hush/12" : "hover:bg-glass-2")}
                >
                  <TableCell>
                    <time dateTime={row.ts} title={relativeTime(row.ts, now)} className="whitespace-nowrap text-text-3">
                      {localTime(row.ts)}
                    </time>
                  </TableCell>
                  <TableCell className="max-w-[10rem] truncate font-medium">{row.client ?? "—"}</TableCell>
                  <TableCell className="max-w-[12rem] truncate">{row.model ?? "—"}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-2 whitespace-nowrap tabular-nums">
                      <span aria-hidden="true" className={cn("size-2 rounded-full", TONE_DOT_CLASS[tone])} />
                      <span className={cn("font-medium", TONE_CLASS[tone])}>{resultText(row)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.hits}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.duration_ms === null ? "—" : `${row.duration_ms} ms`}
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      <Badge variant="outline">{modeBadge(row)}</Badge>
                      {row.shadow && (
                        <Badge
                          variant="outline"
                          className="border-warning/40 bg-warning/10 text-warning"
                          title="Shadow mode: rules evaluated, original request forwarded unchanged"
                        >
                          Shadow
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="min-w-[10rem] max-w-[18rem]">
                    {row.error === null ? (
                      <span className="text-text-3">—</span>
                    ) : (
                      <span className="block max-w-[18rem] truncate" title={row.error_detail ?? errorLabel(row)}>
                        <span className="font-medium">{errorLabel(row)}</span>
                        {row.error_detail && (
                          <span className="text-text-3"> · {truncate(row.error_detail, DETAIL_CHARS)}</span>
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

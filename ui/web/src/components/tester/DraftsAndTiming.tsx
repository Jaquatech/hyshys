import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { DraftRules } from "@/components/tester/DraftRules";
import type { NameResolver } from "@/components/tester/rule-names";
import { Panel } from "@/components/ui/panel";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNanos, type TesterResponse } from "@/lib/api-tester";
import type { DraftRule } from "@/lib/tester";

interface DraftsAndTimingProps {
  drafts: DraftRule[];
  onDraftsChange: (drafts: DraftRule[]) => void;
  data: TesterResponse | null;
  resolveName: NameResolver;
}

// Collapsed by default: the draft rules (never saved, they run first) and the time every rule took.
export function DraftsAndTiming({ drafts, onDraftsChange, data, resolveName }: DraftsAndTimingProps) {
  const [open, setOpen] = useState(false);
  // By hits, equal hits by the shown name.
  const stats = useMemo(() => {
    if (data === null) return [];
    return data.rules
      .map((r) => ({ r, shown: resolveName(r.name) }))
      .sort((a, b) => b.r.matches - a.r.matches || a.shown.text.localeCompare(b.shown.text));
  }, [data, resolveName]);

  return (
    <Panel>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
        Draft rules and timing
        <span className="ml-auto text-[12.5px] font-normal text-text-3">
          {`${drafts.length} draft${drafts.length === 1 ? "" : "s"} · engine ${formatNanos(data?.total_nanos)}`}
        </span>
      </button>

      {open && (
        <div className="mt-4 flex flex-col gap-5">
          <DraftRules drafts={drafts} onChange={onDraftsChange} />

          <div>
            <h3 className="mb-2 text-sm font-medium">Time per rule</h3>
            {stats.length === 0 ? (
              <p className="text-sm text-text-3">No run yet.</p>
            ) : (
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col />
                  <col className="w-24" />
                  <col className="w-16" />
                  <col className="w-24" />
                </colgroup>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-2">Rule</TableHead>
                    <TableHead className="px-2 text-right">Candidates</TableHead>
                    <TableHead className="px-2 text-right">Hits</TableHead>
                    <TableHead className="px-2 text-right">Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stats.map(({ r, shown }, i) => (
                    <TableRow key={`${i}:${r.name}`}>
                      <TableCell className="truncate px-2" title={shown.title}>
                        {shown.text}
                      </TableCell>
                      <TableCell className="px-2 text-right tabular-nums">{r.candidates}</TableCell>
                      <TableCell className="px-2 text-right tabular-nums">{r.matches}</TableCell>
                      <TableCell className="px-2 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatNanos(r.nanos)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </table>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

import { cn } from "@/lib/utils";
import type { OverviewStats } from "@/lib/api-overview";
import { type Delta, failureRate, formatRate, percentDelta, pointDelta } from "@/lib/overview";

const TONE: Record<Delta["tone"], string> = { up: "text-safe", down: "text-raw", flat: "text-text-3" };

interface Cell {
  id: string;
  value: string;
  label: string;
  delta: Delta | null;
  alert?: boolean;
}

// The numbers under the flow, with the change against the window before. "Added by HysHys" appears only when the API
// provides the time (proxy_ms_p50); until then the cell is not shown.
export function Ribbon({ stats }: { stats: OverviewStats }) {
  const rate = failureRate(stats.errors_window, stats.events_window);
  const prevRate = failureRate(stats.previous.errors, stats.previous.events);
  const cells: Cell[] = [
    {
      id: "requests",
      value: stats.events_window.toLocaleString("en-US"),
      label: "Requests",
      delta: percentDelta(stats.events_window, stats.previous.events),
    },
    {
      id: "hushed",
      value: stats.hits_window.toLocaleString("en-US"),
      label: "Values hushed",
      delta: percentDelta(stats.hits_window, stats.previous.hits),
    },
    {
      id: "unredacted",
      value: stats.rule_errors.toLocaleString("en-US"),
      label: "Sent unredacted (rule errors)",
      delta: null,
      alert: stats.rule_errors > 0,
    },
    {
      id: "failed",
      value: formatRate(rate),
      label: "Failed requests",
      delta: pointDelta(rate, prevRate, stats.previous.events > 0),
    },
  ];
  if (typeof stats.proxy_ms_p50 === "number") {
    cells.push({
      id: "added",
      value: `${stats.proxy_ms_p50.toFixed(1)} ms`,
      label: "Added by HysHys (p50)",
      delta: null,
    });
  }

  return (
    <dl className="flex flex-wrap border-t border-line">
      {cells.map((c) => (
        <div key={c.id} className="flex min-w-[150px] flex-1 flex-col-reverse border-r border-line px-5 py-3.5 last:border-r-0">
          <dt className="text-[12.5px] text-text-3">
            {c.label}
            {c.delta && <em className={cn("ml-1.5 text-xs not-italic", TONE[c.delta.tone])}>{c.delta.text}</em>}
          </dt>
          <dd className={cn("text-[22px] font-semibold tracking-[-0.02em]", c.alert && "text-raw")}>{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

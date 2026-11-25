import { useMemo } from "react";
import { Panel } from "@/components/ui/panel";
import type { OverviewStats } from "@/lib/api-overview";
import { clientNodes, upstreamNodes } from "@/lib/overview";
import { FlowMap } from "./flow-map";
import { Ribbon } from "./ribbon";

const LEGEND = [
  { label: "Contains real values", className: "bg-raw" },
  { label: "Hushed", className: "bg-hush" },
  { label: "Restored reply", className: "bg-safe" },
];

interface FlowPanelProps {
  stats: OverviewStats;
  hours: number;
  ruleCount?: number;
}

// The signature element: the live flow with the ribbon of totals under it.
export function FlowPanel({ stats, hours, ruleCount }: FlowPanelProps) {
  // Stable arrays: the map restarts its dot timer when they change.
  const clients = useMemo(() => clientNodes(stats.by_client), [stats.by_client]);
  const upstreams = useMemo(() => upstreamNodes(stats.by_upstream), [stats.by_upstream]);
  return (
    <Panel
      title="Live flow"
      subtitle="Each dot is a request. It turns lilac when HysHys swaps real values for placeholders."
      actions={
        <ul className="flex gap-3.5 text-[12.5px] text-text-2">
          {LEGEND.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <i aria-hidden="true" className={`inline-block h-[3px] w-[18px] rounded-sm ${l.className}`} />
              {l.label}
            </li>
          ))}
        </ul>
      }
    >
      <FlowMap
        clients={clients}
        upstreams={upstreams}
        total={stats.events_window}
        hours={hours}
        ruleCount={ruleCount}
        proxyMs={stats.proxy_ms_p50}
      />
      <div className="-mx-4 -mb-4 mt-2">
        <Ribbon stats={stats} />
      </div>
    </Panel>
  );
}

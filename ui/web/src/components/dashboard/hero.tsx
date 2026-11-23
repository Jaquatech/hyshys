import type { DashboardStats } from "@/lib/api-dashboard";
import { cn } from "@/lib/utils";
import { ActivityChart } from "./activity-chart";
import { Body, formatCount, Panel } from "./panel";
import type { Refreshing } from "./use-refresh";

// Left: sessions active now, the total, and the activity chart for the window.
export function SessionsHero({ stats, className }: { stats: Refreshing<DashboardStats>; className?: string }) {
  return (
    <Panel title="AI sessions" className={className}>
      <Body state={stats} isEmpty={() => false} emptyText="">
        {(d) => (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-1">
              <div className="flex flex-col">
                <span className="text-4xl font-semibold tabular-nums text-primary">
                  {formatCount(d.sessions_active)}
                </span>
                <span className="text-sm text-muted-foreground">active now</span>
              </div>
              <span className="pb-1 text-sm text-muted-foreground">
                {formatCount(d.sessions_total)} sessions in total
              </span>
            </div>
            <ActivityChart series={d.series} />
          </div>
        )}
      </Body>
    </Panel>
  );
}

function Kpi({ label, value, unit, danger = false }: { label: string; value: string; unit?: string; danger?: boolean }) {
  return (
    <div
      data-danger={danger ? "true" : undefined}
      className="flex flex-col gap-1 rounded-md border border-border p-3"
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex items-baseline gap-1">
        <span className={cn("text-2xl font-semibold tabular-nums", danger && "text-destructive")}>{value}</span>
        {unit !== undefined && <span className="text-sm text-muted-foreground">{unit}</span>}
      </div>
    </div>
  );
}

// Right: four compact tiles for the window (requests, rule hits, errors, average upstream time).
export function KpiStrip({ stats, title, className }: { stats: Refreshing<DashboardStats>; title: string; className?: string }) {
  return (
    <Panel title={title} className={className}>
      <Body state={stats} isEmpty={() => false} emptyText="">
        {(d) => (
          <div className="grid grid-cols-2 gap-3">
            <Kpi label="Requests" value={formatCount(d.events_window)} />
            <Kpi label="Rule hits" value={formatCount(d.hits_window)} />
            <Kpi label="Errors" value={formatCount(d.errors_window)} danger={d.errors_window > 0} />
            {d.avg_duration_ms === null ? (
              <Kpi label="Avg upstream time" value="-" />
            ) : (
              <Kpi label="Avg upstream time" value={formatCount(Math.round(d.avg_duration_ms))} unit="ms" />
            )}
          </div>
        )}
      </Body>
    </Panel>
  );
}

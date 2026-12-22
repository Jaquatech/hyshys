import { useMemo } from "react";
import { Link } from "react-router-dom";
import { AttentionPanel } from "@/components/overview/attention-panel";
import { ClientsPanel } from "@/components/overview/clients-panel";
import { ConnectGuide } from "@/components/overview/connect-guide";
import { DpoReportButton } from "@/components/overview/dpo-report-button";
import { FlowPanel } from "@/components/overview/flow-panel";
import { HushedPanel } from "@/components/overview/hushed-panel";
import { RequestsChart } from "@/components/overview/requests-chart";
import { WindowSwitch } from "@/components/layout/window-switch";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { useRefreshing } from "@/components/dashboard/use-refresh";
import { getRuleStatus } from "@/lib/api-dashboard";
import { getVersion } from "@/lib/api-docs";
import { getOverviewStats } from "@/lib/api-overview";
import { getRequireKey } from "@/lib/api-settings";
import { buildAttention, windowPhrase } from "@/lib/overview";
import { useWindow, windowHours } from "@/lib/use-window";
import { cn } from "@/lib/utils";

// Overview: what left this machine and what HysHys kept back (spec section 4). The window is the global ?w= setting.
// Every call refreshes every 10 s while the tab is visible; the three side calls only feed the attention list and the
// shield's rule count, so a failure there hides that item instead of the page.
export function DashboardPage() {
  const [timeWindow] = useWindow();
  const hours = windowHours(timeWindow);
  const stats = useRefreshing(() => getOverviewStats(hours), `stats:${hours}`);
  const requireKey = useRefreshing(getRequireKey, "require-key");
  const version = useRefreshing(getVersion, "version");
  const rules = useRefreshing(getRuleStatus, "rules");

  const data = stats.data;
  const attention = useMemo(
    () =>
      data === undefined
        ? []
        : buildAttention({ stats: data, requireKey: requireKey.data?.enabled, version: version.data, window: timeWindow }),
    [data, requireKey.data, version.data, timeWindow],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        purpose={`What your tools sent to AI providers and Relay targets in the ${windowPhrase(hours)}, and what HysHys kept on this machine.`}
        actions={
          <div className="flex flex-col items-end gap-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <DpoReportButton hours={hours} />
              <Link to="/playground" className={cn(buttonVariants({ variant: "outline" }))}>
                Try a prompt
              </Link>
              <Link to="/connect" className={cn(buttonVariants({ variant: "default" }))}>
                Connect a client
              </Link>
            </div>
            <WindowSwitch />
          </div>
        }
      />

      {data === undefined ? (
        <Panel title="Live flow">
          <p role={stats.error ? "alert" : "status"} className="text-sm text-text-2">
            {stats.error ? "API unreachable. The numbers will appear when the admin API answers." : "Loading…"}
          </p>
        </Panel>
      ) : (
        <>
          {data.events_window === 0 ? (
            <ConnectGuide />
          ) : (
            <FlowPanel stats={data} hours={hours} ruleCount={rules.data?.loaded} />
          )}
          <div className="grid items-stretch gap-4 lg:grid-cols-12">
            <HushedPanel
              byLabel={data.by_label}
              wouldHushByLabel={data.would_hush_by_label}
              shadowEvents={data.shadow_events_window}
            />
            <RequestsChart series={data.series} window={timeWindow} />
            <AttentionPanel items={attention} />
            <ClientsPanel clients={data.by_client} shadowClients={data.would_hush_by_client} />
          </div>
        </>
      )}
    </div>
  );
}

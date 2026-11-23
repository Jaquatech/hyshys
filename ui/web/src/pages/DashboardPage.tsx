import { useState } from "react";
import { ActiveSessionsCard } from "@/components/dashboard/sessions-card";
import { TopRulesCard, UpstreamsCard } from "@/components/dashboard/breakdown";
import { KpiStrip, SessionsHero } from "@/components/dashboard/hero";
import { ProblemsCard } from "@/components/dashboard/problems-card";
import { useRefreshing } from "@/components/dashboard/use-refresh";
import { DEFAULT_HOURS, WindowSelect, windowTitle } from "@/components/dashboard/window-select";
import { getDashboardStats, getRuleStatus, listActiveSessions, listFailedRequests } from "@/lib/api-dashboard";

// Overview: sessions, KPIs for the chosen window, top rules, upstreams, active sessions and problems.
// Every card loads on its own and refreshes every 10 s while the tab is visible.
export function DashboardPage() {
  const [hours, setHours] = useState<number>(DEFAULT_HOURS);
  const stats = useRefreshing(() => getDashboardStats(hours), String(hours));
  const sessions = useRefreshing(() => listActiveSessions(8), "sessions");
  const rules = useRefreshing(getRuleStatus, "rules");
  const failures = useRefreshing(() => listFailedRequests(5), "failures");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <WindowSelect value={hours} onChange={setHours} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SessionsHero stats={stats} className="lg:col-span-2" />
        <KpiStrip stats={stats} title={windowTitle(hours)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <TopRulesCard stats={stats} />
        <UpstreamsCard stats={stats} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ActiveSessionsCard sessions={sessions} />
        <ProblemsCard rules={rules} failures={failures} />
      </div>
    </div>
  );
}

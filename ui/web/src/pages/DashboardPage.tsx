import { RecentRequestsCard, RulesStatusCard, StatCards, TopModelsCard } from "@/components/dashboard/cards";
import { getHealth, getStats, listEvents } from "@/lib/api";
import { usePoll } from "@/lib/use-poll";

const POLL_MS = 10_000;

const loadRecent = () => listEvents({ limit: 10 }).then((page) => page.items);

// Overview: counters, top models, the rules/API status and the latest requests. Refreshes every 10 s.
export function DashboardPage() {
  const stats = usePoll(getStats, POLL_MS);
  const recent = usePoll(loadRecent, POLL_MS);
  const health = usePoll(getHealth, POLL_MS);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Dashboard</h1>
      <StatCards stats={stats} />
      <div className="grid gap-4 lg:grid-cols-3">
        <TopModelsCard stats={stats} className="lg:col-span-2" />
        <RulesStatusCard health={health} />
      </div>
      <RecentRequestsCard events={recent} />
    </div>
  );
}

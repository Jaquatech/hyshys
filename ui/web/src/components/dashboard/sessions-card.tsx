import { Badge } from "@/components/ui/badge";
import type { DashboardSession } from "@/lib/api-dashboard";
import { localTime, relativeTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { Body, formatCount, Panel } from "./panel";
import type { Refreshing } from "./use-refresh";

// Sessions with an event in the last 30 minutes, newest first (the server orders them).
export function ActiveSessionsCard({ sessions }: { sessions: Refreshing<DashboardSession[]> }) {
  const now = useNow(15_000);
  return (
    <Panel title="Active sessions">
      <Body state={sessions} isEmpty={(list) => list.length === 0} emptyText="No active sessions right now.">
        {(list) => (
          <ul className="flex flex-col divide-y divide-border">
            {list.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2 text-sm">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{s.client ?? "—"}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    <span>{s.model ?? "—"}</span>
                    {" · "}
                    <span>{s.upstream ?? "—"}</span>
                  </span>
                </div>
                <span className="shrink-0 tabular-nums text-muted-foreground">{formatCount(s.events)} events</span>
                {s.errors > 0 && <Badge variant="destructive">{formatCount(s.errors)} errors</Badge>}
                <time dateTime={s.last_ts} title={localTime(s.last_ts)} className="shrink-0 text-xs text-muted-foreground">
                  {relativeTime(s.last_ts, now)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Body>
    </Panel>
  );
}

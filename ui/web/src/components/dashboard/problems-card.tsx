import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { ApiError } from "@/lib/api";
import type { DashboardEvent, RuleStatus } from "@/lib/api-dashboard";
import { errorLabel, failureFilters, logFiltersToParams } from "@/lib/log";
import { relativeTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { Body, Panel } from "./panel";
import type { Refreshing } from "./use-refresh";

// Where a failed request leads: the Log page with its status class (or errors) and its client and model.
export function logHref(e: DashboardEvent): string {
  return `/log?${logFiltersToParams(failureFilters(e)).toString()}`;
}

function RuleEngineStatus({ rules }: { rules: Refreshing<RuleStatus> }) {
  if (rules.error instanceof ApiError && rules.error.status === 502) {
    return <p className="text-destructive">Proxy not reachable</p>;
  }
  if (rules.error) return <p className="text-destructive">{rules.error.message}</p>;
  if (rules.data === undefined) return <p className="text-muted-foreground">Checking rules…</p>;
  if (rules.data.errors.length > 0) {
    return (
      <ul className="flex flex-col gap-1">
        {rules.data.errors.map((msg, i) => (
          <li key={i} className="text-destructive">
            {msg}
          </li>
        ))}
      </ul>
    );
  }
  return <p className="text-primary">{rules.data.loaded} rules loaded</p>;
}

// Rule engine status and the latest failed requests. Says "No problems" only when both are clean.
export function ProblemsCard({
  rules,
  failures,
}: {
  rules: Refreshing<RuleStatus>;
  failures: Refreshing<DashboardEvent[]>;
}) {
  const now = useNow(15_000);
  const rulesClean = rules.error === null && rules.data !== undefined && rules.data.errors.length === 0;
  const failuresClean = failures.error === null && failures.data !== undefined && failures.data.length === 0;
  return (
    <Panel title="Problems">
      <div className="flex flex-col gap-5 text-sm">
        {rulesClean && failuresClean && <p className="font-medium text-primary">No problems</p>}
        <section aria-label="Rule engine" className="flex flex-col gap-2">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Rule engine</h3>
          <RuleEngineStatus rules={rules} />
        </section>
        <section aria-label="Failed requests" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Failed requests</h3>
            <Link to="/log?errors=1" className="text-xs text-primary hover:underline">
              All in Log
            </Link>
          </div>
          <Body state={failures} isEmpty={(list) => list.length === 0} emptyText="No failed requests.">
            {(list) => (
              <ul className="flex flex-col divide-y divide-border">
                {list.map((e) => {
                  const detail = e.error_detail ?? errorLabel(e);
                  return (
                    <li key={e.id}>
                      <Link to={logHref(e)} className="flex items-center gap-3 py-2 hover:bg-accent/50">
                        <time dateTime={e.ts} className="shrink-0 text-xs text-muted-foreground">
                          {relativeTime(e.ts, now)}
                        </time>
                        <span className="w-20 shrink-0 truncate">{e.client ?? "—"}</span>
                        <span className="w-28 shrink-0 truncate text-muted-foreground">{e.model ?? "—"}</span>
                        <Badge variant="destructive" className="shrink-0">
                          {e.status ?? "—"}
                        </Badge>
                        <span className="min-w-0 flex-1 truncate" title={detail}>
                          {detail}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Body>
        </section>
      </div>
    </Panel>
  );
}

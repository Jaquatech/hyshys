import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DashboardStats } from "@/lib/api-dashboard";
import { cn } from "@/lib/utils";
import { Body, formatCount, Panel } from "./panel";
import type { Refreshing } from "./use-refresh";

// Rules with the most hits in the window, as bars scaled to the largest hit count.
export function TopRulesCard({ stats, className }: { stats: Refreshing<DashboardStats>; className?: string }) {
  return (
    <Panel title="Top rules" className={className}>
      <Body state={stats} isEmpty={(d) => d.top_rules.length === 0} emptyText="No rule hits in this window yet.">
        {(d) => {
          const max = Math.max(0, ...d.top_rules.map((r) => r.hits));
          return (
            <ul className="flex flex-col gap-3">
              {d.top_rules.map((r) => {
                const pct = max === 0 ? 0 : (r.hits / max) * 100;
                return (
                  <li key={r.rule_name} className="flex flex-col gap-1 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{r.label}</Badge>
                      <span className="min-w-0 flex-1 truncate">{r.rule_name}</span>
                      <span className="tabular-nums">{formatCount(r.hits)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        data-testid="rule-bar"
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground">{formatCount(r.events)} events</span>
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Body>
    </Panel>
  );
}

// Which upstream and model served the requests, with counts, errors and average time.
export function UpstreamsCard({ stats, className }: { stats: Refreshing<DashboardStats>; className?: string }) {
  return (
    <Panel title="Upstreams and models" className={className}>
      <Body state={stats} isEmpty={(d) => d.upstreams.length === 0} emptyText="No upstream traffic in this window yet.">
        {(d) => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Upstream</TableHead>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">Requests</TableHead>
                <TableHead className="text-right">Errors</TableHead>
                <TableHead className="text-right">Avg ms</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.upstreams.map((u) => (
                <TableRow key={`${u.upstream}|${u.model}`}>
                  <TableCell className="max-w-[12rem] truncate">{u.upstream}</TableCell>
                  <TableCell>{u.model}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(u.count)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", u.errors > 0 && "text-destructive")}>
                    {formatCount(u.errors)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {u.avg_ms === null ? "-" : formatCount(Math.round(u.avg_ms))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Body>
    </Panel>
  );
}

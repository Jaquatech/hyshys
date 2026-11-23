import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { EventRecord, Health, Stats } from "@/lib/types";
import type { PollState } from "@/lib/use-poll";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";
import { statusVariant } from "./status";

// Shared body for a card that has loading, error and empty states.
function CardBody({ error, children }: { error: string | null; children: ReactNode }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : (
    <>{children}</>
  );
}

// Counts use an explicit locale so the text is the same on every machine ("1,234").
const count = (n: number | undefined): string => (n === undefined ? "—" : n.toLocaleString("en-US"));

// One number per card. Shows "—" until the first answer and the error text when stats fails.
export function StatCard({ label, value, error }: { label: string; value: number | undefined; error: string | null }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 p-5">
        <span className="text-sm text-muted-foreground">{label}</span>
        {error ? (
          <span role="alert" className="text-sm text-destructive">
            {error}
          </span>
        ) : (
          <span className="text-2xl font-semibold tabular-nums">{count(value)}</span>
        )}
      </CardContent>
    </Card>
  );
}

export function StatCards({ stats }: { stats: PollState<Stats> }) {
  const d = stats.data;
  const error = stats.error;
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-5">
      <StatCard label="Events" value={d?.events_total} error={error} />
      <StatCard label="Last hour" value={d?.events_last_hour} error={error} />
      <StatCard label="Rule hits" value={d?.hits_total} error={error} />
      <StatCard label="Debug rows" value={d?.debug_total} error={error} />
      <StatCard label="Active sessions" value={d?.sessions_total} error={error} />
    </div>
  );
}

// Horizontal bars, each scaled to the largest model count. Pure CSS, no chart library.
export function TopModelsCard({ stats, className }: { stats: PollState<Stats>; className?: string }) {
  const models = stats.data?.top_models ?? [];
  const max = Math.max(0, ...models.map((m) => m.count));
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Top models</CardTitle>
      </CardHeader>
      <CardContent>
        <CardBody error={stats.error}>
          {stats.data === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : models.length === 0 ? (
            <p className="text-sm text-muted-foreground">No models yet.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {models.map((m) => {
                const pct = max === 0 ? 0 : (m.count / max) * 100;
                return (
                  <li key={m.model} className="flex flex-col gap-1 text-sm">
                    <span className="flex justify-between gap-2">
                      <span className="truncate">{m.model}</span>
                      <span className="tabular-nums text-muted-foreground">{m.count.toLocaleString("en-US")}</span>
                    </span>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        data-testid="model-bar"
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </CardContent>
    </Card>
  );
}

// Whether the admin API answers GET /api/health. The page never calls the proxy directly.
export function RulesStatusCard({ health }: { health: PollState<Health> }) {
  const online = health.data !== undefined && health.error === null;
  const offline = health.error !== null;
  const label = health.data === undefined && !offline ? "Checking API" : online ? "API online" : "API offline";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rules status</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <div role="status" className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              online ? "bg-primary" : offline ? "bg-destructive" : "bg-muted-foreground",
            )}
          />
          <span>{label}</span>
        </div>
        {offline && (
          <p role="alert" className="text-destructive">
            {health.error}
          </p>
        )}
        <p className="text-muted-foreground">Rule details are on the Rules page.</p>
      </CardContent>
    </Card>
  );
}

// The latest live requests: time, client, model, hits, status and duration.
export function RecentRequestsCard({ events }: { events: PollState<EventRecord[]> }) {
  const now = useNow(15_000);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent requests</CardTitle>
      </CardHeader>
      <CardContent>
        <CardBody error={events.error}>
          {events.data === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : events.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No requests yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Hits</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.data.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <time dateTime={e.ts} title={localTime(e.ts)}>
                        {relativeTime(e.ts, now)}
                      </time>
                    </TableCell>
                    <TableCell>{e.client ?? "—"}</TableCell>
                    <TableCell>{e.model ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.hits}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(e.status).variant}>{e.status ?? "—"}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {e.duration_ms === null ? "—" : `${e.duration_ms} ms`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardBody>
      </CardContent>
    </Card>
  );
}

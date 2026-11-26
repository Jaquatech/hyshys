import { type ReactNode } from "react";
import { ThirdPartySection } from "@/components/platform/third-party";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { BuildInfo, SystemInfo, VersionInfo } from "@/lib/api-docs";
import { versionsDiffer } from "@/lib/use-version";
import { formatBytes, retentionText } from "./docs-model";

const UNKNOWN = "unknown";

// One setting as label and value. "unknown" (no VCS info or no value) is shown as a muted dash.
function Field({ label, value }: { label: string; value: string }) {
  const missing = value === "" || value === UNKNOWN;
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-border py-2 first:border-t-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-mono text-sm" title={missing ? undefined : value}>
        {missing ? <span className="text-muted-foreground">—</span> : value}
      </dd>
    </div>
  );
}

function BuildCard({
  title,
  info,
  builtLabel = "Built",
  note,
}: {
  title: string;
  info: BuildInfo;
  builtLabel?: string;
  note?: ReactNode;
}) {
  return (
    <Card className="min-w-0 flex-1" role="group" aria-label={`${title} build`}>
      <CardHeader>
        <h2 className="text-base font-semibold">{title}</h2>
      </CardHeader>
      <CardContent>
        <dl>
          <Field label="Version" value={info.version} />
          <Field label="Commit" value={info.commit} />
          <Field label={builtLabel} value={info.built} />
        </dl>
        {note}
      </CardContent>
    </Card>
  );
}

// Listeners, upstream, storage and retention. Addresses and sizes only: the admin API never sends a key here.
function RuntimeCard({ system }: { system: SystemInfo }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <h2 className="text-base font-semibold">Listeners and storage</h2>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-8 md:grid-cols-2">
          <div>
            <Field label="Live listener" value={system.live_addr} />
            <Field label="Debug listener" value={system.debug_addr} />
            <Field label="Admin UI" value={system.ui_addr} />
            <Field label="Upstream" value={system.upstream_host} />
          </div>
          <div>
            <Field label="Database size" value={formatBytes(system.db_bytes)} />
            <Field label="Debug payloads kept" value={retentionText(system.retention_hours, system.retention_days)} />
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

// The admin UI's build and the proxy's build side by side, listeners and storage, the start-up hint and the
// third-party packages.
export function SystemTab({ info }: { info: VersionInfo | undefined }) {
  if (info === undefined) return null;
  const proxy = info.proxy;
  const differs = versionsDiffer(info.ui, proxy);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-4 md:flex-row">
        <BuildCard
          title="Admin UI"
          info={info.ui}
          builtLabel={info.ui.builtSource === "commit" ? "Commit date" : "Built"}
        />
        {proxy !== null ? (
          <BuildCard
            title="Proxy"
            info={proxy}
            note={
              proxy.commit === UNKNOWN ? (
                <p className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">
                  Started with go run? Use <code className="font-mono">go run -buildvcs=true ./cmd/hyshys</code> (or build a
                  binary) to show the commit and build time.
                </p>
              ) : undefined
            }
          />
        ) : (
          <Card className="min-w-0 flex-1">
            <CardHeader>
              <h2 className="text-base font-semibold">Proxy</h2>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">Not reachable.</p>
            </CardContent>
          </Card>
        )}
      </div>

      {proxy === null && (
        <p role="status" data-testid="proxy-status" className="text-sm text-warning">
          The proxy did not answer{info.proxyError ? ` (${info.proxyError})` : ""}. Its version is unknown until it is
          reachable again.
        </p>
      )}
      {differs && (
        <p role="note" className="text-sm text-warning">
          The admin UI ({info.ui.version}) and the proxy ({proxy?.version}) report different versions. Run both from the
          same build.
        </p>
      )}

      {info.system !== undefined && <RuntimeCard system={info.system} />}

      <ThirdPartySection />
    </div>
  );
}

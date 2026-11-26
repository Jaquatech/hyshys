import { CommandMenu } from "@/components/ui/command-menu";
import { StatusPill, type PillTone } from "@/components/ui/status-pill";
import { getDashboardStats, getRuleStatus } from "@/lib/api-dashboard";
import { usePoll } from "@/lib/use-poll";
import { useVersion } from "@/lib/use-version";

const POLL_MS = 10_000;
const LIVE_PORT = ":8787";
const DEBUG_PORT = ":8790";

// Sticky glass bar: listener and upstream status and the command menu, centred.
// The proxy is up when the admin API reaches its /version and /rules/status.
export function TopBar() {
  const version = useVersion();
  const rules = usePoll(getRuleStatus, POLL_MS);
  const stats = usePoll(() => getDashboardStats(24), POLL_MS);

  const proxyUp = version.loading ? null : version.data?.proxy != null && rules.error === null;
  const tone: PillTone = proxyUp === null ? "idle" : proxyUp ? "ok" : "bad";
  const state = proxyUp === null ? "checking" : proxyUp ? "running" : "not reachable";

  const upstreams = stats.data?.upstreams;
  const top = Array.isArray(upstreams) ? upstreams[0] : undefined;
  const failing = Array.isArray(upstreams) && upstreams.some((u) => u.errors > 0);
  const upstreamTone: PillTone = top === undefined ? "idle" : failing ? "warn" : "ok";

  return (
    <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2.5 border-b border-line bg-ink/70 px-4 py-3 backdrop-blur-md md:px-7">
      <StatusPill tone={tone} title={`Live listener: anonymize, forward, restore (${state})`}>
        Live <span className="font-mono">{LIVE_PORT}</span>
      </StatusPill>
      <StatusPill tone={tone} title={`Debug listener: anonymize and record, never forwards (${state})`}>
        Debug <span className="font-mono">{DEBUG_PORT}</span>
      </StatusPill>
      <StatusPill tone={upstreamTone} title="Where cleaned requests go">
        Upstream {top?.upstream ?? "unknown"}
      </StatusPill>
      <div className="mx-auto min-w-[200px] flex-1 basis-64 md:max-w-xl">
        <CommandMenu />
      </div>
    </header>
  );
}

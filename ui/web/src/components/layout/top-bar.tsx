import { CommandMenu } from "@/components/ui/command-menu";
import { StatusPill, type PillTone } from "@/components/ui/status-pill";
import { getDashboardStats, getRuleStatus } from "@/lib/api-dashboard";
import { useWindow, WINDOWS } from "@/lib/use-window";
import { usePoll } from "@/lib/use-poll";
import { useVersion } from "@/lib/use-version";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;
const LIVE_PORT = ":8787";
const DEBUG_PORT = ":8790";

// The 1 h / 24 h / 7 d / 30 d switch. It writes ?w= (see useWindow).
function WindowSwitch() {
  const [current, setWindow] = useWindow();
  return (
    <div role="group" aria-label="Time window" className="inline-flex rounded-[10px] border border-line bg-black/20 p-[3px]">
      {WINDOWS.map((w) => (
        <button
          key={w.value}
          type="button"
          aria-pressed={current === w.value}
          onClick={() => setWindow(w.value)}
          className={cn(
            "rounded-[7px] px-2.5 py-1 text-[13px] text-text-2 hover:text-foreground",
            current === w.value && "bg-hush/20 text-foreground",
          )}
        >
          {w.label}
        </button>
      ))}
    </div>
  );
}

// Sticky glass bar: listener and upstream status, the command menu and the global time window.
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
      <div className="ml-auto flex flex-wrap items-center gap-2.5">
        <CommandMenu />
        <WindowSwitch />
      </div>
    </header>
  );
}

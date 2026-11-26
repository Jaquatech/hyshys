import { useEffect, useState } from "react";
import { listLogEvents } from "@/lib/api-log";

export const POLL_MS = 2000;

export type FirstEvent = "idle" | "waiting" | "connected";

// Polls GET /api/events?client=<name>&limit=1 every 2 s while `client` is set, until an event arrives that was not
// there when polling began (a client name that already has traffic does not count as connected at once). Stops when
// it connects, when `client` goes back to null and on unmount; a failed call is ignored and tried again.
export function useFirstEvent(client: string | null): FirstEvent {
  const [state, setState] = useState<FirstEvent>("idle");

  useEffect(() => {
    if (client === null) {
      setState("idle");
      return;
    }
    setState("waiting");
    let active = true;
    let busy = false;
    let baseline: number | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;

    const stop = () => {
      active = false;
      if (timer !== undefined) clearInterval(timer);
    };

    const tick = async () => {
      if (!active || busy) return;
      busy = true;
      try {
        const page = await listLogEvents({ client, limit: 1 });
        if (!active) return;
        const latest = page.items[0]?.id ?? 0;
        if (baseline === null) baseline = latest;
        else if (latest > baseline) {
          setState("connected");
          stop();
        }
      } catch {
        // Try again on the next tick.
      } finally {
        busy = false;
      }
    };

    void tick();
    timer = setInterval(() => void tick(), POLL_MS);
    return stop;
  }, [client]);

  return state;
}

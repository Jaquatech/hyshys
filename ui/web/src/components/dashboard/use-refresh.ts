import { useEffect, useRef, useState } from "react";

export const REFRESH_MS = 10_000;

export interface Refreshing<T> {
  data: T | undefined;
  error: Error | null;
}

// Loads now, then every REFRESH_MS while the tab is visible, and again when it becomes visible.
// A new `scope` (e.g. the time window) reloads at once. Keeps the last good data when a call fails.
export function useRefreshing<T>(load: () => Promise<T>, scope: string): Refreshing<T> {
  const [state, setState] = useState<Refreshing<T>>({ data: undefined, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let active = true;
    const run = () => {
      if (document.visibilityState === "hidden") return;
      loadRef.current().then(
        (data) => {
          if (active) setState({ data, error: null });
        },
        (err: unknown) => {
          if (active) {
            const error = err instanceof Error ? err : new Error("Request failed");
            setState((prev) => ({ data: prev.data, error }));
          }
        },
      );
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };

    run();
    const timer = setInterval(run, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [scope]);

  return state;
}

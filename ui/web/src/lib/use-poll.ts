import { useEffect, useRef, useState } from "react";

export interface PollState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Request failed";
}

// Calls load now and then every intervalMs. Keeps the last good data when a later call fails.
export function usePoll<T>(load: () => Promise<T>, intervalMs: number): PollState<T> {
  const [state, setState] = useState<PollState<T>>({ data: undefined, error: null, loading: true });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let active = true;
    const run = () => {
      loadRef.current().then(
        (data) => {
          if (active) setState({ data, error: null, loading: false });
        },
        (err: unknown) => {
          if (active) setState((prev) => ({ ...prev, error: messageOf(err), loading: false }));
        },
      );
    };
    run();
    const timer = setInterval(run, intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [intervalMs]);

  return state;
}

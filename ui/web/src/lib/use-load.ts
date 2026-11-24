import { useEffect, useState } from "react";
import { messageOf } from "./use-poll";

export interface LoadState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
}

// Calls load once per key (and again when the key changes). A late answer for an earlier key is ignored.
export function useLoad<T>(load: () => Promise<T>, key: string): LoadState<T> {
  const [state, setState] = useState<LoadState<T>>({ data: undefined, error: null, loading: true });

  useEffect(() => {
    let active = true;
    setState({ data: undefined, error: null, loading: true });
    load().then(
      (data) => {
        if (active) setState({ data, error: null, loading: false });
      },
      (err: unknown) => {
        if (active) setState({ data: undefined, error: messageOf(err), loading: false });
      },
    );
    return () => {
      active = false;
    };
    // The loader is only called again when the key changes.
  }, [key]);

  return state;
}

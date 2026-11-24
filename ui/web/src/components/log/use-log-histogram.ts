import { useEffect, useState } from "react";
import { getLogHistogram, type Histogram } from "@/lib/api-log";
import { logQuery, logViewKey, type LogFilters } from "@/lib/log";
import { bucketFor, type LogRange, rangeWindow } from "@/lib/log-range";

export const HISTOGRAM_POLL_MS = 5_000;

interface ChartState {
  key: string;
  data: Histogram | null;
  error: boolean;
}

// The histogram of the filters and range, reloaded every HISTOGRAM_POLL_MS while the tab is visible.
// An answer for other filters or a range is never shown.
export function useLogHistogram(filters: LogFilters, range: LogRange): { data: Histogram | null; error: boolean } {
  const key = logViewKey(filters, range);
  const [state, setState] = useState<ChartState>({ key, data: null, error: false });

  useEffect(() => {
    let current = true;
    const load = () => {
      const now = Date.now();
      const { since, until } = rangeWindow(range, now);
      getLogHistogram({ ...logQuery(filters), since, until, bucket: bucketFor(range) }).then(
        (data) => {
          if (current) setState({ key, data, error: false });
        },
        () => {
          if (current) setState({ key, data: null, error: true });
        },
      );
    };
    load();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") load();
    }, HISTOGRAM_POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
    // The key stands for the filters and the range, so the chart reloads only when they really change.
  }, [key]);

  return state.key === key ? state : { data: null, error: false };
}

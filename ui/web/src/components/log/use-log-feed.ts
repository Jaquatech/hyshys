import { useCallback, useEffect, useRef, useState } from "react";
import { listLogEvents, type LogEvent } from "@/lib/api-log";
import { appendOlder, logFiltersKey, logQuery, type LogFilters, mergeNewest, startsOver } from "@/lib/log";

export const LOG_PAGE_SIZE = 50;
export const LOG_POLL_MS = 1_000;

interface FeedState {
  key: string; // the filters these rows belong to
  rows: LogEvent[];
  hasMore: boolean; // older rows exist below the last loaded one
  loaded: boolean;
  error: Error | null;
}

const emptyFeed = (key: string): FeedState => ({ key, rows: [], hasMore: false, loaded: false, error: null });

// The events for the given filters, newest first. The newest page is polled every LOG_POLL_MS unless paused or
// the tab is hidden; a change of filters starts the feed again; older rows come from loadMore.
export function useLogFeed(filters: LogFilters, paused: boolean) {
  const key = logFiltersKey(filters);
  const [state, setState] = useState<FeedState>(() => emptyFeed(key));
  const [loadingMore, setLoadingMore] = useState(false);
  // The filters the feed shows now. Answers for other filters are dropped.
  const keyRef = useRef(key);
  keyRef.current = key;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  // The filters of the request in flight, so one poll does not overlap the previous one.
  const inFlight = useRef<string | null>(null);

  const refresh = useCallback((current: LogFilters) => {
    const requestKey = logFiltersKey(current);
    if (inFlight.current === requestKey) return;
    inFlight.current = requestKey;
    listLogEvents({ limit: LOG_PAGE_SIZE, ...logQuery(current) })
      .then(
        (page) => {
          if (keyRef.current !== requestKey) return;
          setState((prev) => {
            const base = prev.key === requestKey ? prev : emptyFeed(requestKey);
            const replaced = base.rows.length === 0 || startsOver(base.rows, page);
            return {
              key: requestKey,
              rows: mergeNewest(base.rows, page),
              hasMore: replaced ? page.next_before !== null : base.hasMore,
              loaded: true,
              error: null,
            };
          });
        },
        (err: unknown) => {
          if (keyRef.current !== requestKey) return;
          const error = err instanceof Error ? err : new Error("Request failed");
          setState((prev) => ({ ...(prev.key === requestKey ? prev : emptyFeed(requestKey)), loaded: true, error }));
        },
      )
      .finally(() => {
        if (inFlight.current === requestKey) inFlight.current = null;
      });
  }, []);

  // New filters: forget the rows of the old ones and load the newest page again.
  useEffect(() => {
    setState(emptyFeed(key));
    setLoadingMore(false);
    refresh(filtersRef.current);
    // The key stands for the filters, so this runs only when they really change.
  }, [key, refresh]);

  // Polling. Resuming polls at once, so the rows that arrived while paused show up.
  useEffect(() => {
    if (paused) return;
    refresh(filtersRef.current);
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") refresh(filtersRef.current);
    }, LOG_POLL_MS);
    return () => clearInterval(timer);
  }, [paused, key, refresh]);

  const { rows, hasMore } = state;
  const bottom = rows[rows.length - 1];
  const loadMore = async () => {
    if (!hasMore || bottom === undefined || loadingMore) return;
    const requestKey = key;
    setLoadingMore(true);
    try {
      const page = await listLogEvents({ limit: LOG_PAGE_SIZE, before: bottom.id, ...logQuery(filtersRef.current) });
      if (keyRef.current !== requestKey) return;
      setState((prev) =>
        prev.key === requestKey ? { ...prev, rows: appendOlder(prev.rows, page.items), hasMore: page.next_before !== null } : prev,
      );
    } catch (err: unknown) {
      if (keyRef.current !== requestKey) return;
      const error = err instanceof Error ? err : new Error("Request failed");
      setState((prev) => (prev.key === requestKey ? { ...prev, error } : prev));
    } finally {
      setLoadingMore(false);
    }
  };

  return { rows, hasMore, loaded: state.loaded, error: state.error, loadingMore, loadMore };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { listLogEvents, type LogEvent, type LogQuery } from "@/lib/api-log";
import { appendOlder, logQuery, logViewKey, type LogFilters, mergeNewest, startsOver } from "@/lib/log";
import { type LogRange, rangeListBounds } from "@/lib/log-range";

export const LOG_PAGE_SIZE = 50;
export const LOG_POLL_MS = 1_000;

interface FeedState {
  key: string; // the filters and range these rows belong to
  rows: LogEvent[];
  hasMore: boolean; // older rows exist below the last loaded one
  loaded: boolean;
  error: Error | null;
}

const emptyFeed = (key: string): FeedState => ({ key, rows: [], hasMore: false, loaded: false, error: null });

// The events for the given filters and range, newest first. The newest page is polled every LOG_POLL_MS unless
// paused or the tab is hidden; a change of filters or range starts the feed again; older rows come from loadMore.
// The time window of a preset is fixed when the feed starts, so polling does not restart the list.
export function useLogFeed(filters: LogFilters, range: LogRange, paused: boolean) {
  const key = logViewKey(filters, range);
  const [state, setState] = useState<FeedState>(() => emptyFeed(key));
  const [loadingMore, setLoadingMore] = useState(false);
  // The key of the rows on screen. Answers for other filters or ranges are dropped.
  const keyRef = useRef(key);
  keyRef.current = key;
  // The query of the rows on screen, set when the feed (re)starts.
  const queryRef = useRef<LogQuery>({});
  // The key of the request in flight, so one poll does not overlap the previous one.
  const inFlight = useRef<string | null>(null);

  const refresh = useCallback((requestKey: string) => {
    if (inFlight.current === requestKey) return;
    inFlight.current = requestKey;
    listLogEvents({ limit: LOG_PAGE_SIZE, ...queryRef.current })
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

  // New filters or range: forget the rows of the old ones and load the newest page again.
  useEffect(() => {
    queryRef.current = { ...logQuery(filters), ...rangeListBounds(range, Date.now()) };
    setState(emptyFeed(key));
    setLoadingMore(false);
    refresh(key);
    // The key stands for the filters and the range, so this runs only when they really change.
  }, [key, refresh]);

  // Polling. Resuming polls at once, so the rows that arrived while paused show up.
  useEffect(() => {
    if (paused) return;
    refresh(keyRef.current);
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") refresh(keyRef.current);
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
      const page = await listLogEvents({ limit: LOG_PAGE_SIZE, before: bottom.id, ...queryRef.current });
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

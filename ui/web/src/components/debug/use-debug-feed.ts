import { useCallback, useEffect, useState } from "react";
import { listDebug } from "@/lib/api";
import type { DebugEvent, Page } from "@/lib/types";
import { messageOf } from "@/lib/use-poll";

export const DEBUG_PAGE_SIZE = 50;
export const DEBUG_POLL_MS = 5_000;

interface FeedState {
  events: DebugEvent[];
  nextBefore: number | null;
  loaded: boolean;
  error: string | null;
}

// Replaces the loaded list with the newest page. Rows older than that page are kept while more pages exist;
// when the page is the last one, the rows it does not contain were deleted, so they are dropped.
export function mergeNewest(existing: DebugEvent[], page: Page<DebugEvent>): DebugEvent[] {
  if (page.next_before === null) return page.items;
  const oldest = page.items[page.items.length - 1]?.id;
  const older = existing.filter((e) => oldest === undefined || e.id < oldest);
  return [...page.items, ...older];
}

// Adds older rows after the loaded ones, skipping any id already listed.
export function appendOlder(existing: DebugEvent[], items: DebugEvent[]): DebugEvent[] {
  const seen = new Set(existing.map((e) => e.id));
  return [...existing, ...items.filter((e) => !seen.has(e.id))];
}

// The debug rows, newest first. The newest page is polled every DEBUG_POLL_MS unless paused or hidden;
// older rows are loaded with loadMore.
export function useDebugFeed(paused: boolean) {
  const [state, setState] = useState<FeedState>({ events: [], nextBefore: null, loaded: false, error: null });
  const [loadingMore, setLoadingMore] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const page = await listDebug({ limit: DEBUG_PAGE_SIZE });
      setState((prev) => ({
        events: mergeNewest(prev.events, page),
        nextBefore: prev.events.length === 0 ? page.next_before : prev.nextBefore,
        loaded: true,
        error: null,
      }));
    } catch (err) {
      setState((prev) => ({ ...prev, loaded: true, error: messageOf(err) }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, DEBUG_POLL_MS);
    return () => clearInterval(timer);
  }, [paused, refresh]);

  const { nextBefore } = state;
  const loadMore = useCallback(async () => {
    if (nextBefore === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listDebug({ limit: DEBUG_PAGE_SIZE, before: nextBefore });
      setState((prev) => ({
        ...prev,
        events: appendOlder(prev.events, page.items),
        nextBefore: page.next_before,
      }));
    } catch (err) {
      setState((prev) => ({ ...prev, error: messageOf(err) }));
    } finally {
      setLoadingMore(false);
    }
  }, [nextBefore, loadingMore]);

  // Called after "clear all": the server no longer has the rows.
  const removeAll = useCallback(() => {
    setState((prev) => ({ ...prev, events: [], nextBefore: null }));
  }, []);

  return {
    events: state.events,
    loaded: state.loaded,
    error: state.error,
    hasMore: state.nextBefore !== null,
    loadingMore,
    loadMore,
    removeAll,
  };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { listDebugRuns, type DebugRun } from "@/lib/api-debug";
import type { Page } from "@/lib/types";
import { messageOf } from "@/lib/use-poll";
import { debugFiltersKey, debugRunQuery, type DebugFilters } from "./filters";

export const DEBUG_PAGE_SIZE = 50;
export const DEBUG_POLL_MS = 5_000;

interface FeedState {
  runs: DebugRun[];
  nextBefore: number | null;
  loaded: boolean;
  error: string | null;
}

const EMPTY_FEED: FeedState = { runs: [], nextBefore: null, loaded: false, error: null };

// Replaces the loaded list with the newest page. Rows older than that page are kept while more pages exist;
// when the page is the last one, the rows it does not contain were deleted, so they are dropped.
export function mergeNewest(existing: DebugRun[], page: Page<DebugRun>): DebugRun[] {
  if (page.next_before === null) return page.items;
  const oldest = page.items[page.items.length - 1]?.id;
  const older = existing.filter((e) => oldest === undefined || e.id < oldest);
  return [...page.items, ...older];
}

// Adds older rows after the loaded ones, skipping any id already listed.
export function appendOlder(existing: DebugRun[], items: DebugRun[]): DebugRun[] {
  const seen = new Set(existing.map((e) => e.id));
  return [...existing, ...items.filter((e) => !seen.has(e.id))];
}

// The debug runs for the given filters, newest first. A change of filters starts the feed again. The newest
// page is polled every DEBUG_POLL_MS unless paused or hidden; older rows are loaded with loadMore.
export function useDebugFeed(filters: DebugFilters, paused: boolean) {
  const key = debugFiltersKey(filters);
  const [state, setState] = useState<FeedState>(EMPTY_FEED);
  const [loadingMore, setLoadingMore] = useState(false);
  // The filters the feed currently shows. Answers for older filters are dropped.
  const activeKey = useRef(key);
  activeKey.current = key;

  const refresh = useCallback(async (current: DebugFilters) => {
    const requestKey = debugFiltersKey(current);
    try {
      const page = await listDebugRuns({ limit: DEBUG_PAGE_SIZE, ...debugRunQuery(current, Date.now()) });
      if (activeKey.current !== requestKey) return;
      setState((prev) => ({
        runs: mergeNewest(prev.runs, page),
        nextBefore: prev.runs.length === 0 ? page.next_before : prev.nextBefore,
        loaded: true,
        error: null,
      }));
    } catch (err) {
      if (activeKey.current !== requestKey) return;
      setState((prev) => ({ ...prev, loaded: true, error: messageOf(err) }));
    }
  }, []);

  // New filters: forget the rows of the old ones and load the newest page again.
  useEffect(() => {
    setState(EMPTY_FEED);
    setLoadingMore(false);
    void refresh(filters);
    // The key stands for the filters, so the effect runs only when they really change.
  }, [key, refresh]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh(filters);
    }, DEBUG_POLL_MS);
    return () => clearInterval(timer);
  }, [paused, key, refresh]);

  const { nextBefore } = state;
  const loadMore = useCallback(async () => {
    if (nextBefore === null || loadingMore) return;
    const requestKey = debugFiltersKey(filters);
    setLoadingMore(true);
    try {
      const page = await listDebugRuns({
        limit: DEBUG_PAGE_SIZE,
        before: nextBefore,
        ...debugRunQuery(filters, Date.now()),
      });
      if (activeKey.current !== requestKey) return;
      setState((prev) => ({
        ...prev,
        runs: appendOlder(prev.runs, page.items),
        nextBefore: page.next_before,
      }));
    } catch (err) {
      if (activeKey.current !== requestKey) return;
      setState((prev) => ({ ...prev, error: messageOf(err) }));
    } finally {
      if (activeKey.current === requestKey) setLoadingMore(false);
    }
  }, [nextBefore, loadingMore, key]);

  // Called after "clear all": the server no longer has the rows.
  const removeAll = useCallback(() => {
    setState((prev) => ({ ...prev, runs: [], nextBefore: null }));
  }, []);

  return {
    runs: state.runs,
    loaded: state.loaded,
    error: state.error,
    hasMore: state.nextBefore !== null,
    loadingMore,
    loadMore,
    removeAll,
  };
}

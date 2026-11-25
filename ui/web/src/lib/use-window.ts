import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

export type TimeWindow = "1h" | "24h" | "7d" | "30d";

export const WINDOWS: readonly { value: TimeWindow; label: string; hours: number }[] = [
  { value: "1h", label: "1 h", hours: 1 },
  { value: "24h", label: "24 h", hours: 24 },
  { value: "7d", label: "7 d", hours: 168 },
  { value: "30d", label: "30 d", hours: 720 },
];

export const DEFAULT_WINDOW: TimeWindow = "24h";

export function parseWindow(value: string | null): TimeWindow {
  return WINDOWS.find((w) => w.value === value)?.value ?? DEFAULT_WINDOW;
}

export function windowHours(w: TimeWindow): number {
  return WINDOWS.find((x) => x.value === w)?.hours ?? 24;
}

// The global time window, kept in the URL as ?w=1h|24h|7d|30d (default 24h). Other query parameters stay.
export function useWindow(): [TimeWindow, (next: TimeWindow) => void] {
  const [params, setParams] = useSearchParams();
  const current = parseWindow(params.get("w"));
  const set = useCallback(
    (next: TimeWindow) => {
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.set("w", next);
          return out;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return [current, set];
}

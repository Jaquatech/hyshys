import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { runTester, type TesterRequest, type TesterResponse } from "@/lib/api-tester";
import { describeTestError, LIVE_DEBOUNCE_MS } from "@/lib/tester";

export interface TesterRunResult {
  // Last answer. Kept while a newer run is loading, so the view does not flash.
  data: TesterResponse | null;
  // The text that `data` was produced from. Offsets only make sense against this text.
  text: string | null;
  error: string | null;
  loading: boolean;
}

const IDLE: TesterRunResult = { data: null, text: null, error: null, loading: false };

// Runs the tester. With `auto` on, a request runs LIVE_DEBOUNCE_MS after it last changed; `run` runs the
// current request at once. Only the newest run may update the result: older answers are ignored, and an
// older request in flight is aborted. Passing null means "nothing to run".
export function useTesterRun(request: TesterRequest | null, auto: boolean) {
  const key = request === null ? null : JSON.stringify(request);
  const [result, setResult] = useState<TesterRunResult>(IDLE);
  const seq = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const latestKey = useRef<string | null>(key);

  // Layout effect: the key must be current as soon as the DOM shows the Run button enabled. A passive
  // effect could still be pending then, and a click in that window would run the previous request.
  useLayoutEffect(() => {
    latestKey.current = key;
  });

  const execute = useCallback((json: string) => {
    const id = ++seq.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const sent = JSON.parse(json) as TesterRequest;
    setResult((prev) => ({ ...prev, loading: true }));

    runTester(sent, current.signal).then(
      (data) => {
        if (id !== seq.current) return;
        setResult({ data, text: sent.text, error: null, loading: false });
      },
      (err: unknown) => {
        if (id !== seq.current || current.signal.aborted) return;
        setResult({ data: null, text: null, error: describeTestError(err), loading: false });
      },
    );
  }, []);

  useEffect(() => {
    if (key === null) {
      seq.current += 1;
      controller.current?.abort();
      setResult(IDLE);
      return;
    }
    if (!auto) return;
    const timer = setTimeout(() => execute(key), LIVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, auto, execute]);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const run = useCallback(() => {
    const json = latestKey.current;
    if (json !== null) execute(json);
  }, [execute]);

  return { result, run };
}

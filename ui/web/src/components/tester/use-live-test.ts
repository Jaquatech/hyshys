import { useEffect, useRef, useState } from "react";
import { testRules } from "@/lib/api";
import { describeTestError, LIVE_DEBOUNCE_MS } from "@/lib/tester";
import type { TestRequest, TestResponse } from "@/lib/types";

export interface LiveTestResult {
  // Last answer. Kept while a newer run is loading, so the view does not flash.
  data: TestResponse | null;
  // The text that `data` was produced from. Offsets only make sense against this text.
  text: string | null;
  error: string | null;
  loading: boolean;
}

const IDLE: LiveTestResult = { data: null, text: null, error: null, loading: false };

// Runs the tester after the request has been stable for LIVE_DEBOUNCE_MS. Passing null means "no request".
// A newer request aborts the older one; an answer that arrives late is ignored by a counter.
export function useLiveTest(request: TestRequest | null): LiveTestResult {
  // The effect depends on the serialised request, so an equal object does not start a new run.
  const key = request === null ? null : JSON.stringify(request);
  const [result, setResult] = useState<LiveTestResult>(IDLE);
  const seq = useRef(0);

  useEffect(() => {
    if (key === null) {
      seq.current += 1;
      setResult(IDLE);
      return;
    }

    const id = ++seq.current;
    const controller = new AbortController();
    setResult((prev) => ({ ...prev, loading: true }));

    const timer = setTimeout(() => {
      const sent = JSON.parse(key) as TestRequest;
      testRules(sent, controller.signal)
        .then((data) => {
          if (id !== seq.current || controller.signal.aborted) return;
          setResult({ data, text: sent.text, error: null, loading: false });
        })
        .catch((err: unknown) => {
          if (id !== seq.current || controller.signal.aborted) return;
          setResult({ data: null, text: null, error: describeTestError(err), loading: false });
        });
    }, LIVE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  return result;
}

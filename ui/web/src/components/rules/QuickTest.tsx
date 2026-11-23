import { useEffect, useState } from "react";
import { Highlighted } from "@/components/rules/RuleBuilder";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { testDraftRules, type DraftRule, type DraftTestResponse } from "@/lib/api-rules";
import { errorMessage } from "@/lib/utils";

const SAMPLE = "Ask Acme about PROJ-1234, or write to jane@example.com.";
const DEBOUNCE_MS = 300;

interface QuickTestProps {
  // The rule as it is in the form right now, saved or not. Only this rule is run.
  draft: DraftRule;
  // False while the form holds a problem: nothing is sent then.
  ready: boolean;
}

// Runs one draft rule on a sample text. Each change restarts the run after a short pause, and a run that
// is overtaken is aborted, so only the latest answer is shown.
export function QuickTest({ draft, ready }: QuickTestProps) {
  const [text, setText] = useState(SAMPLE);
  const [result, setResult] = useState<DraftTestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draftKey = JSON.stringify([draft.name, draft.kind, draft.pattern, draft.label, text, ready]);

  useEffect(() => {
    setResult(null);
    setError(null);
    if (!ready) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      testDraftRules(
        { text, rules: [{ name: draft.name, kind: draft.kind, pattern: draft.pattern, label: draft.label }] },
        controller.signal,
      )
        .then((res) => {
          if (!controller.signal.aborted) setResult(res);
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setError(errorMessage(err));
        });
    }, DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // The key holds every value the request depends on, so the effect only needs to run when it changes.
  }, [draftKey]);

  return (
    <section aria-label="Quick test" className="grid gap-3 rounded-lg border border-border bg-background p-4">
      <h3 className="text-sm font-semibold">Quick test</h3>
      <div className="grid gap-1.5">
        <Label htmlFor="quick-test-text">Sample text</Label>
        <Textarea id="quick-test-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </div>

      {!ready ? (
        <p className="text-sm text-muted-foreground">Fix the fields above to run the test.</p>
      ) : error !== null ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : result === null ? (
        <p className="text-sm text-muted-foreground">Testing…</p>
      ) : (
        <div className="grid gap-3">
          {result.errors.length > 0 && (
            <div role="alert" className="grid gap-1 text-sm text-destructive">
              {result.errors.map((message, i) => (
                <p key={i}>{message}</p>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {result.matches.length === 1 ? "1 match" : `${result.matches.length} matches`}
          </p>
          <Highlighted text={text} matches={result.matches} />
        </div>
      )}
    </section>
  );
}

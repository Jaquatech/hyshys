import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { HighlightedText } from "@/components/highlight/HighlightedText";
import { CleanedOutput } from "@/components/tester/CleanedOutput";
import { DraftRules } from "@/components/tester/DraftRules";
import { MatchTable } from "@/components/tester/MatchTable";
import { RuleStatsTable } from "@/components/tester/RuleStatsTable";
import { SavedRules } from "@/components/tester/SavedRules";
import { useLiveTest } from "@/components/tester/use-live-test";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  byteLength,
  draftsToRules,
  formatDuration,
  MAX_TEXT_BYTES,
  newDraftRule,
  SAMPLE_TEXT,
  type DraftRule,
} from "@/lib/tester";
import type { TestRequest } from "@/lib/types";
import { cn } from "@/lib/utils";

type Mode = "saved" | "try";

// Live rule tester. Nothing typed here is saved: the request only asks the engine to run rules on the text.
export function TesterPage() {
  const [mode, setMode] = useState<Mode>("saved");
  const [text, setText] = useState(SAMPLE_TEXT);
  const [drafts, setDrafts] = useState<DraftRule[]>(() => [newDraftRule()]);
  const [includeSaved, setIncludeSaved] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const bytes = byteLength(text);
  const tooLong = bytes > MAX_TEXT_BYTES;
  const request: TestRequest | null =
    text.trim() === "" || tooLong
      ? null
      : mode === "saved"
        ? { text }
        : { text, rules: draftsToRules(drafts), include_saved: includeSaved };

  const live = useLiveTest(request);
  const data = live.data;
  const shownText = live.text ?? "";
  const messages = [...(live.error !== null ? [live.error] : []), ...(data?.errors ?? [])];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Tester</h1>
        <Tabs value={mode} onValueChange={(v) => setMode(v === "try" ? "try" : "saved")}>
          <TabsList>
            <TabsTrigger value="saved">Run saved rules</TabsTrigger>
            <TabsTrigger value="try">Try a rule</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Rules</CardTitle>
            <CardDescription>
              {mode === "saved"
                ? "The engine runs the saved rules as they are now."
                : "Draft rules are sent with this text only. Nothing is saved."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {mode === "saved" ? (
              <SavedRules />
            ) : (
              <DraftRules
                drafts={drafts}
                onChange={setDrafts}
                includeSaved={includeSaved}
                onIncludeSavedChange={setIncludeSaved}
              />
            )}
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Test text</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Textarea
                aria-label="Test text"
                rows={8}
                className="font-mono"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className={cn("text-xs", tooLong ? "text-destructive" : "text-muted-foreground")}>
                  {`${bytes} / ${MAX_TEXT_BYTES} bytes`}
                </span>
                <Button variant="outline" size="sm" onClick={() => setText(SAMPLE_TEXT)}>
                  Load sample
                </Button>
              </div>
              {tooLong && (
                <p className="text-sm text-destructive" role="alert">
                  The text is over {MAX_TEXT_BYTES} bytes, so the rules are not run. Shorten it.
                </p>
              )}
              {text.trim() === "" && (
                <p className="text-sm text-muted-foreground">Type or paste some text to see what the rules match.</p>
              )}
            </CardContent>
          </Card>

          <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            {live.loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {live.loading && <span>Running…</span>}
            {!live.loading && data !== null && (
              <>
                <span>Engine time</span>
                <span className="font-mono tabular-nums">{formatDuration(data.total_micros)}</span>
              </>
            )}
          </div>

          {messages.length > 0 && (
            <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <ul className="list-disc pl-5">
                {messages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}

          {data !== null && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Highlighted</CardTitle>
                </CardHeader>
                <CardContent>
                  <HighlightedText
                    text={shownText}
                    matches={data.matches}
                    activeIndex={activeIndex}
                    onHover={setActiveIndex}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Cleaned output</CardTitle>
                </CardHeader>
                <CardContent>
                  <CleanedOutput cleaned={data.cleaned} matches={data.matches} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Matches</CardTitle>
                </CardHeader>
                <CardContent>
                  <MatchTable
                    text={shownText}
                    matches={data.matches}
                    activeIndex={activeIndex}
                    onHover={setActiveIndex}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Per-rule stats</CardTitle>
                </CardHeader>
                <CardContent>
                  <RuleStatsTable rules={data.rules} />
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatPayload } from "@/lib/payload";
import { localTime, relativeTime } from "@/lib/time";
import type { DebugEvent } from "@/lib/types";
import { CopyButton } from "./copy-button";
import { MatchesTable } from "./matches-table";
import { SideBySide } from "./side-by-side";

function Payload({ text }: { text: string }) {
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs whitespace-pre">
      {text}
    </pre>
  );
}

// The right column: one debug row with its original and cleaned payload, the matches and copy buttons.
export function DebugDetail({ event }: { event: DebugEvent }) {
  const original = formatPayload(event.original);
  const cleaned = formatPayload(event.cleaned);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {event.client ?? "unknown client"} · {event.model ?? "no model"}
          </CardTitle>
          <div className="flex gap-2">
            <CopyButton text={original} label="Copy original" />
            <CopyButton text={cleaned} label="Copy cleaned" />
          </div>
        </div>
        <time dateTime={event.ts} title={localTime(event.ts)} className="text-sm text-muted-foreground">
          {relativeTime(event.ts)}
        </time>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Tabs defaultValue="side">
          <TabsList>
            <TabsTrigger value="original">Original</TabsTrigger>
            <TabsTrigger value="cleaned">Cleaned</TabsTrigger>
            <TabsTrigger value="side">Side by side</TabsTrigger>
          </TabsList>
          <TabsContent value="original">
            <Payload text={original} />
          </TabsContent>
          <TabsContent value="cleaned">
            <Payload text={cleaned} />
          </TabsContent>
          <TabsContent value="side">
            <SideBySide original={original} cleaned={cleaned} />
          </TabsContent>
        </Tabs>
        <section aria-label="Matches" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Matches</h3>
          <MatchesTable matches={event.matches} original={event.original} />
        </section>
      </CardContent>
    </Card>
  );
}

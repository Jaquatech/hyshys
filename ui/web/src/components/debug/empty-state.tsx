import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "./copy-button";

export const DEBUG_URL = "http://127.0.0.1:8790/v1/chat/completions";

// No header, no key: the debug listener never forwards, so a plain POST is enough.
export const DEBUG_CURL = `curl -s ${DEBUG_URL} -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"Mail anna@example.com about the invoice"}]}'`;

// Shown when no debug rows exist: how to send one test request to the debug listener.
export function EmptyState() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>No debug rows yet</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">
          Send a chat request to the debug listener. It cleans the payload and stores it here, and it never
          forwards the request upstream.
        </p>
        <pre className="overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs whitespace-pre-wrap break-all">
          {DEBUG_CURL}
        </pre>
        <div>
          <CopyButton text={DEBUG_CURL} label="Copy curl" />
        </div>
      </CardContent>
    </Card>
  );
}

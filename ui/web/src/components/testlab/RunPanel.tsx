import { useState } from "react";
import { AlertTriangle, Download, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RelayRoute } from "@/lib/api-relay";
import { downloadCsv } from "@/lib/csv";
import {
  fetchTestlabTruth,
  startTestlabCase,
  stopTestlab,
  type TestlabStatus,
} from "@/lib/api-testlab";
import { errorMessage } from "@/lib/utils";
import { authorizationValue, getSecrets, jobCase, rememberJob, setSecrets } from "./testlab-model";

interface RunPanelProps {
  caseId: number | null; // null: not saved yet
  caseName: string;
  routeId: string;
  route: RelayRoute | undefined;
  dirty: boolean;
  canWrite: boolean;
  status: TestlabStatus | undefined;
  onStatus: (status: TestlabStatus) => void;
}

// Run a saved case. The token and key live in this component's state and in the in-memory per-route store of
// testlab-model.ts; nothing here touches localStorage or sessionStorage.
export function RunPanel({ caseId, caseName, routeId, route, dirty, canWrite, status, onStatus }: RunPanelProps) {
  const [token, setToken] = useState(() => getSecrets(routeId).token);
  const [key, setKey] = useState(() => getSecrets(routeId).key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remember = (next: { token?: string; key?: string }) => {
    const value = { token: next.token ?? token, key: next.key ?? key };
    setSecrets(routeId, value);
  };

  const running = status?.state === "running";
  const job = jobCase(status?.job_id);
  const mine = caseId !== null && job?.caseId === caseId;
  const runningLabel = job !== undefined ? `"${job.name}"` : `a job on route ${status?.route ?? "?"}`;

  const needsKey = route?.require_key === true;
  let blocked: string | null = null;
  if (running) blocked = `Start is off while ${runningLabel} is running. Stop it first.`;
  else if (caseId === null) blocked = "Save the case to run it.";
  else if (dirty) blocked = "Save your changes to run the saved case.";
  else if (route === undefined) blocked = "The relay route of this case does not exist.";

  const start = async () => {
    if (caseId === null) return;
    setBusy(true);
    setError(null);
    try {
      const secrets: { authorization?: string; hyshys_key?: string } = {};
      const auth = authorizationValue(token);
      if (auth !== undefined) secrets.authorization = auth;
      if (needsKey && key.trim() !== "") secrets.hyshys_key = key.trim();
      const res = await startTestlabCase(caseId, secrets);
      rememberJob(res.job_id, caseId, caseName);
      onStatus(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      onStatus(await stopTestlab());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setError(null);
    try {
      downloadCsv("testlab-truth.csv", await fetchTestlabTruth());
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Run</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {route?.dry_run === true && (
          <p role="status" className="flex items-start gap-2 text-sm text-[var(--warn)]">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            Dry run is on for this route: messages are cleaned and stored for inspection, but nothing reaches the target.
          </p>
        )}
        {route?.enabled === false && (
          <p role="status" className="text-sm text-[var(--warn)]">
            This route is switched off, so every message will fail with 404.
          </p>
        )}

        {canWrite ? (
          <>
            <div className="rounded-lg border border-hush/30 bg-hush/10 px-3.5 py-2.5 text-sm text-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <strong>Tokens stay in memory only</strong> — kept separately per Relay API route while this tab is
                  open. Switching between routes keeps each route&apos;s token so you do not have to paste it again.
                </p>
                {(token !== "" || key !== "") && (
                  <div className="flex items-center gap-2">
                    <span className="rounded-md border border-hush/40 bg-background/60 px-2 py-0.5 text-xs text-text-2">
                      Held in memory for <code className="font-mono">{routeId}</code>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setToken("");
                        setKey("");
                        setSecrets(routeId, { token: "", key: "" });
                      }}
                    >
                      Clear
                    </Button>
                  </div>
                )}
              </div>
              <p className="mt-1 text-xs text-text-2">
                Never saved to the database, the saved case, or browser storage (reloading the page clears them).
              </p>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="tl-token">Target token</Label>
              <Input
                id="tl-token"
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  remember({ token: e.target.value });
                }}
              />
              <p className="text-sm text-text-2">
                Sent as <code className="font-mono text-xs">Authorization: Bearer …</code> to the target. Kept in memory
                separately for each API route — never saved.
              </p>
            </div>
            {needsKey && (
              <div className="grid gap-1.5">
                <Label htmlFor="tl-key">HysHys key</Label>
                <Input
                  id="tl-key"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                    remember({ key: e.target.value });
                  }}
                />
                <p className="text-sm text-text-2">
                  This route requires a key. Sent as <code className="font-mono text-xs">X-HysHys-Key</code>; kept in
                  memory only per route, like the token.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={() => void start()} disabled={busy || blocked !== null}>
                <Play className="size-4" aria-hidden />
                Start
              </Button>
              <Button type="button" variant="outline" onClick={() => void stop()} disabled={busy || !running}>
                <Square className="size-4" aria-hidden />
                Stop
              </Button>
            </div>
            {blocked !== null && <p className="text-sm text-muted-foreground">{blocked}</p>}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Viewers cannot run a case.</p>
        )}

        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {mine && status !== undefined && (
          <div className="grid gap-2" aria-label="Progress">
            <p className="text-sm">
              {status.state === "running" ? "Running" : status.state === "done" ? "Done" : "Stopped"}: {status.sent} of{" "}
              {status.total} sent
            </p>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat label="Sent" value={status.sent} />
              <Stat label="OK" value={status.ok} />
              <Stat label="Failed" value={status.failed} />
              <Stat label="Last status" value={status.last_status === 0 ? "none" : status.last_status} />
            </dl>
          </div>
        )}

        {canWrite && (
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void download()}
              disabled={!mine || status === undefined || status.sent === 0}
            >
              <Download className="size-4" aria-hidden />
              Download sent values (CSV)
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

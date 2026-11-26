import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2 } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { clientNameError } from "@/components/clients/clients-model";
import {
  DEFAULT_DEBUG_ADDR,
  DEFAULT_LIVE_ADDR,
  SNIPPET_TABS,
  type SnippetTab,
  baseUrl,
  buildSnippet,
} from "@/components/connect/snippets";
import { useFirstEvent } from "@/components/connect/use-first-event";
import { CopyButton } from "@/components/debug/copy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type CreatedKey, createClientKey } from "@/lib/api-client-keys";
import { cn, errorMessage } from "@/lib/utils";
import { useVersion } from "@/lib/use-version";

// One numbered step. A step that cannot start yet is dimmed.
function Step({ n, title, done, locked, children }: { n: number; title: string; done: boolean; locked?: boolean; children: ReactNode }) {
  return (
    <li className={cn("flex gap-4", locked && "opacity-60")} aria-label={`Step ${n}: ${title}`}>
      <span
        aria-hidden
        className={cn(
          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border text-sm font-semibold",
          done ? "border-safe text-safe" : "border-line-2 text-text-2",
        )}
      >
        {done ? <Check className="size-4" /> : n}
      </span>
      <div className="grid min-w-0 flex-1 gap-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {children}
      </div>
    </li>
  );
}

// Connect a client: name it, create its key (shown once, kept in this component's state only), paste the snippet,
// and wait for the first request. Creating a key is an admin action, so a viewer only gets a notice.
export function ConnectPage() {
  const canWrite = useCanWrite();
  const version = useVersion();
  const [name, setName] = useState("");
  const [nameFault, setNameFault] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [debug, setDebug] = useState(false);
  const [tab, setTab] = useState<SnippetTab>("python");
  const status = useFirstEvent(created === null ? null : created.client);

  const system = version.data?.system;
  const live = baseUrl(system?.live_addr ?? DEFAULT_LIVE_ADDR);
  const dry = baseUrl(system?.debug_addr ?? DEFAULT_DEBUG_ADDR);
  const base = debug ? dry : live;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const problem = clientNameError(name);
    setNameFault(problem);
    if (problem !== null) return;
    setBusy(true);
    try {
      setCreated(await createClientKey(name.trim(), ""));
    } catch (err) {
      setNameFault(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setCreated(null);
    setName("");
    setNameFault(null);
    setDebug(false);
  };

  const header = (
    <PageHeader
      title="Connect a client"
      purpose="Point any OpenAI-compatible tool at HysHys instead of the provider. The tool keeps working the same way; HysHys cleans what it sends."
    />
  );

  if (!canWrite) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Panel title="An admin is needed">
          <p className="max-w-2xl text-sm text-text-2">
            Connecting a client creates an API key, which only an admin can do. Ask an admin to connect the client, or
            open{" "}
            <Link to="/clients" className="text-hush underline">
              Clients
            </Link>{" "}
            to see the existing ones.
          </p>
        </Panel>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <Panel>
        <ol className="grid gap-8">
          <Step n={1} title="Name the client" done={created !== null}>
            <form onSubmit={(event) => void create(event)} className="flex flex-wrap items-start gap-3" noValidate>
              <div className="grid gap-1">
                <label htmlFor="connect-client" className="text-sm text-text-2">
                  Client name
                </label>
                <Input
                  id="connect-client"
                  value={name}
                  disabled={created !== null || busy}
                  placeholder="my-agent"
                  autoComplete="off"
                  aria-invalid={nameFault !== null}
                  onChange={(event) => setName(event.target.value)}
                />
                {nameFault !== null && (
                  <p role="alert" className="text-sm text-destructive">
                    {nameFault}
                  </p>
                )}
              </div>
              <Button type="submit" className="mt-6" disabled={created !== null || busy}>
                Create key
              </Button>
            </form>
          </Step>

          <Step n={2} title="Copy its key" done={created !== null} locked={created === null}>
            {created === null ? (
              <p className="text-sm text-text-2">The key appears here once the client has a name.</p>
            ) : (
              <>
                <code
                  aria-label="New API key"
                  className="block break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-sm"
                >
                  {created.key}
                </code>
                <div className="flex flex-wrap items-center gap-3">
                  <CopyButton text={created.key} label="Copy key" />
                  <p className="text-sm text-text-2">
                    This is the only time the full key is shown. HysHys keeps only a hash.
                  </p>
                </div>
              </>
            )}
          </Step>

          <Step n={3} title="Point the tool at HysHys" done={status === "connected"} locked={created === null}>
            {created === null ? (
              <p className="text-sm text-text-2">The snippets show up with the key written into them.</p>
            ) : (
              <>
                <Tabs value={tab} onValueChange={(value) => setTab(value as SnippetTab)}>
                  <TabsList>
                    {SNIPPET_TABS.map((t) => (
                      <TabsTrigger key={t.id} value={t.id}>
                        {t.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {SNIPPET_TABS.map((t) => {
                    const text = buildSnippet(t.id, base, created.key);
                    return (
                      <TabsContent key={t.id} value={t.id} className="grid gap-2">
                        <pre
                          aria-label={`${t.label} snippet`}
                          className="overflow-x-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
                        >
                          {text}
                        </pre>
                        <div>
                          <CopyButton text={text} label="Copy snippet" />
                        </div>
                      </TabsContent>
                    );
                  })}
                </Tabs>

                <label className="flex items-center gap-2 text-sm text-text-2">
                  <input type="checkbox" checked={debug} onChange={(event) => setDebug(event.target.checked)} />
                  Try the debug listener first ({dry})
                </label>
                {debug && (
                  <p className="text-sm text-text-3">
                    The debug listener never forwards anything upstream. Its runs appear in the Inspector, not in
                    Traffic, so switch back to the live URL ({live}) to see the client connect.
                  </p>
                )}

                <div role="status" className="flex items-center gap-2 text-sm">
                  {status === "connected" ? (
                    <>
                      <Check className="size-4 text-safe" aria-hidden />
                      <span className="font-medium text-safe">Connected</span>
                      <Link to={`/traffic?client=${encodeURIComponent(created.client)}`} className="text-hush underline">
                        See its requests in Traffic
                      </Link>
                    </>
                  ) : (
                    <>
                      <Loader2 className="size-4 animate-spin text-text-3 motion-reduce:animate-none" aria-hidden />
                      <span className="text-text-2">Waiting for the first request from {created.client}…</span>
                    </>
                  )}
                </div>
              </>
            )}
          </Step>
        </ol>
        {created !== null && (
          <div className="mt-6">
            <Button variant="outline" size="sm" onClick={startOver}>
              Connect another client
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
}

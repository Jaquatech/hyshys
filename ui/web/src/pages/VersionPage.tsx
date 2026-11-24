import { type ReactNode, isValidElement, useMemo } from "react";
import type { Components } from "react-markdown";
import { Markdown } from "@/components/platform/markdown";
import { ThirdPartySection } from "@/components/platform/third-party";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { type BuildInfo, getChangelog } from "@/lib/api-docs";
import { useLoad } from "@/lib/use-load";
import { useVersion, versionsDiffer } from "@/lib/use-version";

const UNKNOWN = "unknown";

// One build as label and value. "unknown" (no VCS info or no value) is shown as a muted dash.
function Field({ label, value }: { label: string; value: string }) {
  const missing = value === "" || value === UNKNOWN;
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-border py-2 first:border-t-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-mono text-sm" title={missing ? undefined : value}>
        {missing ? <span className="text-muted-foreground">—</span> : value}
      </dd>
    </div>
  );
}

function BuildCard({
  title,
  info,
  builtLabel = "Built",
  note,
}: {
  title: string;
  info: BuildInfo;
  builtLabel?: string;
  note?: ReactNode;
}) {
  return (
    <Card className="min-w-0 flex-1">
      <CardHeader>
        <h2 className="text-base font-semibold">{title}</h2>
      </CardHeader>
      <CardContent>
        <dl>
          <Field label="Version" value={info.version} />
          <Field label="Commit" value={info.commit} />
          <Field label={builtLabel} value={info.built} />
        </dl>
        {note}
      </CardContent>
    </Card>
  );
}

// The text of a rendered heading, including the text inside its inline elements.
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

// Changelog headings "## [x.y.z] - date" get a "running" badge when x.y.z is the admin UI's own version.
// [Unreleased] and any other heading never do.
function runningHeadings(running: string | undefined): Components {
  return {
    h2: ({ children }) => {
      const match = /^\[([^\]]+)\]/.exec(textOf(children));
      const isRunning = running !== undefined && running !== UNKNOWN && match !== null && match[1] === running;
      return (
        <h2>
          {children}
          {isRunning && (
            <span className="ml-2 rounded-full border border-primary/40 px-2 py-0.5 align-middle text-xs font-medium text-primary">
              running
            </span>
          )}
        </h2>
      );
    },
  };
}

// Version page: the admin UI's build and the proxy's build side by side, how to update, the version history from
// the changelog, and the third-party packages.
export function VersionPage() {
  const version = useVersion();
  const changelog = useLoad(getChangelog, "changelog");
  const info = version.data;
  const proxy = info?.proxy ?? null;
  const differs = info !== undefined && versionsDiffer(info.ui, proxy);
  const headings = useMemo(() => runningHeadings(info?.ui.version), [info?.ui.version]);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {version.loading && <p className="text-muted-foreground">Loading versions…</p>}
      {version.error !== null && (
        <p role="alert" className="text-destructive">
          Could not load the versions: {version.error}
        </p>
      )}

      {info !== undefined && (
        <>
          <div className="flex min-w-0 flex-col gap-4 md:flex-row">
            <BuildCard
              title="Admin UI"
              info={info.ui}
              builtLabel={info.ui.builtSource === "commit" ? "Commit date" : "Built"}
            />
            {proxy !== null ? (
              <BuildCard
                title="Proxy"
                info={proxy}
                note={
                  proxy.commit === UNKNOWN ? (
                    <p className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">
                      Started with go run? Use <code className="font-mono">go run -buildvcs=true ./cmd/hyshys</code> (or
                      build a binary) to show the commit and build time.
                    </p>
                  ) : undefined
                }
              />
            ) : (
              <Card className="min-w-0 flex-1">
                <CardHeader>
                  <h2 className="text-base font-semibold">Proxy</h2>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">Not reachable.</p>
                </CardContent>
              </Card>
            )}
          </div>

          <p data-testid="update-hint" className="text-sm text-muted-foreground">
            To update: run <code className="font-mono">git pull</code>, <code className="font-mono">npm --prefix ui/web ci</code>,{" "}
            <code className="font-mono">npm --prefix ui/web run build</code>, then restart the proxy and the admin UI.
          </p>

          {proxy === null && (
            <p role="status" data-testid="proxy-status" className="text-sm text-warning">
              The proxy did not answer{info.proxyError ? ` (${info.proxyError})` : ""}. Its version is unknown until it is
              reachable again.
            </p>
          )}
          {differs && (
            <p role="note" className="text-sm text-warning">
              The admin UI ({info.ui.version}) and the proxy ({proxy?.version}) report different versions. Run both from the
              same build.
            </p>
          )}
        </>
      )}

      <section aria-labelledby="version-history" className="min-w-0">
        <h2 id="version-history" className="mb-3 text-base font-semibold">
          Version history
        </h2>
        <Card>
          <CardContent className="min-w-0 p-6">
            {changelog.loading && <p className="text-muted-foreground">Loading the changelog…</p>}
            {changelog.error !== null && (
              <p role="alert" className="text-destructive">
                Could not load the changelog: {changelog.error}
              </p>
            )}
            {changelog.data !== undefined && (
              <Markdown components={headings}>{changelog.data.markdown}</Markdown>
            )}
          </CardContent>
        </Card>
      </section>

      <ThirdPartySection />
    </div>
  );
}

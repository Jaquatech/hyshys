import { Markdown } from "@/components/platform/markdown";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { type BuildInfo, getChangelog, getVersion } from "@/lib/api-docs";
import { useLoad } from "@/lib/use-load";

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

function BuildCard({ title, info }: { title: string; info: BuildInfo }) {
  return (
    <Card className="min-w-0 flex-1">
      <CardHeader>
        <h2 className="text-base font-semibold">{title}</h2>
      </CardHeader>
      <CardContent>
        <dl>
          <Field label="Version" value={info.version} />
          <Field label="Commit" value={info.commit} />
          <Field label="Built" value={info.built} />
        </dl>
      </CardContent>
    </Card>
  );
}

// Version page: the admin UI's build and the proxy's build side by side, then the changelog.
export function VersionPage() {
  const version = useLoad(getVersion, "version");
  const changelog = useLoad(getChangelog, "changelog");
  const info = version.data;
  const proxy = info?.proxy ?? null;
  const differs =
    info !== undefined && proxy !== null && info.ui.version !== UNKNOWN && proxy.version !== UNKNOWN && info.ui.version !== proxy.version;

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
            <BuildCard title="Admin UI" info={info.ui} />
            {proxy !== null ? (
              <BuildCard title="Proxy" info={proxy} />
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
            {changelog.data !== undefined && <Markdown>{changelog.data.markdown}</Markdown>}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

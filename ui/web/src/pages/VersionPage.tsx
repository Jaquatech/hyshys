import { type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Markdown } from "@/components/platform/markdown";
import { ThirdPartySection } from "@/components/platform/third-party";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type BuildInfo, type VersionInfo, getChangelog } from "@/lib/api-docs";
import { type ChangelogRelease, parseChangelog } from "@/lib/changelog";
import { useLoad } from "@/lib/use-load";
import { useVersion, versionsDiffer } from "@/lib/use-version";

const UNKNOWN = "unknown";
type TabName = "history" | "system";

// The tab named in the URL (?tab=system); no value or an unknown one is the history.
export function tabFromParam(value: string | null): TabName {
  return value === "system" ? "system" : "history";
}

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

// One release as a block: the version (large) with the date under it, then a heading and the text per section.
// The running release gets a badge next to its version.
function ReleaseBlock({ release, running }: { release: ChangelogRelease; running: boolean }) {
  return (
    <article className="min-w-0 space-y-4 border-t border-border py-10 first:border-t-0 first:pt-0">
      <header className="space-y-1">
        <h2 className="flex flex-wrap items-center gap-3 text-3xl font-semibold break-words">
          {release.version}
          {running && (
            <span className="rounded-full border border-primary/40 px-2 py-0.5 align-middle text-xs font-medium text-primary">
              running
            </span>
          )}
        </h2>
        {release.date !== null && <p className="text-sm text-muted-foreground">{release.date}</p>}
      </header>
      {release.sections.map((section, index) => (
        <div key={`${section.title ?? ""}-${index}`} className="min-w-0 space-y-2">
          {section.title !== null && <h3 className="pt-2 text-lg font-semibold">{section.title}</h3>}
          <Markdown>{section.body}</Markdown>
        </div>
      ))}
    </article>
  );
}

// The version history: a single centred column of releases, or the whole changelog when no release heading is found.
function HistoryTab({ markdown, runningVersion }: { markdown: string; runningVersion: string | undefined }) {
  const releases = parseChangelog(markdown);
  const running = runningVersion !== undefined && runningVersion !== UNKNOWN ? runningVersion : undefined;
  return (
    <div className="mx-auto w-full min-w-0 max-w-[48rem] text-left">
      {releases.length === 0 ? (
        <Markdown>{markdown}</Markdown>
      ) : (
        releases.map((release) => (
          <ReleaseBlock key={release.version} release={release} running={running === release.version} />
        ))
      )}
    </div>
  );
}

// The admin UI's build and the proxy's build side by side, with the start-up hint and the third-party packages.
function SystemTab({ info }: { info: VersionInfo | undefined }) {
  if (info === undefined) return null;
  const proxy = info.proxy;
  const differs = versionsDiffer(info.ui, proxy);
  return (
    <div className="flex min-w-0 flex-col gap-6">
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
                  Started with go run? Use <code className="font-mono">go run -buildvcs=true ./cmd/hyshys</code> (or build a
                  binary) to show the commit and build time.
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

      <ThirdPartySection />
    </div>
  );
}

// Version page: two tabs. Version history (the changelog as release notes, the default) and System information
// (both builds, the proxy hint and the third-party packages). The selected tab is in the URL as ?tab=system.
export function VersionPage() {
  const version = useVersion();
  const changelog = useLoad(getChangelog, "changelog");
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = tabFromParam(searchParams.get("tab"));
  const info = version.data;

  const selectTab = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tabFromParam(value));
    setSearchParams(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="Version" purpose="Versions of the admin UI and the proxy, and the release history." />
      {version.loading && <p className="text-muted-foreground">Loading versions…</p>}
      {version.error !== null && (
        <p role="alert" className="text-destructive">
          Could not load the versions: {version.error}
        </p>
      )}

      <Tabs value={tab} onValueChange={selectTab} className="min-w-0">
        <TabsList>
          <TabsTrigger value="history">Version history</TabsTrigger>
          <TabsTrigger value="system">System information</TabsTrigger>
        </TabsList>

        <TabsContent value="history" className="min-w-0">
          {changelog.loading && <p className="text-muted-foreground">Loading the changelog…</p>}
          {changelog.error !== null && (
            <p role="alert" className="text-destructive">
              Could not load the changelog: {changelog.error}
            </p>
          )}
          {changelog.data !== undefined && (
            <HistoryTab markdown={changelog.data.markdown} runningVersion={info?.ui.version} />
          )}
        </TabsContent>

        <TabsContent value="system" className="min-w-0">
          <SystemTab info={info} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

import { Markdown } from "@/components/platform/markdown";
import { type ChangelogRelease, parseChangelog } from "@/lib/changelog";

const UNKNOWN = "unknown";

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
export function HistoryTab({ markdown, runningVersion }: { markdown: string; runningVersion: string | undefined }) {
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

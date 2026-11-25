// CHANGELOG.md split into releases for the Version history tab. Only the release headings "## [x.y.z] - date" and
// "## [Unreleased]" and the section headings "### Name" are read; everything else stays as text in its section.

export interface ChangelogSection {
  // The "### Name" heading, null for text that sits directly under a release heading.
  title: string | null;
  // The section's markdown as written (bullets, paragraphs, anything unknown), trimmed.
  body: string;
}

export interface ChangelogRelease {
  // "0.0.1", or "Unreleased" for the [Unreleased] heading.
  version: string;
  // The date from the heading ("2026-11-24"), null for [Unreleased] and for a heading without a date.
  date: string | null;
  unreleased: boolean;
  sections: ChangelogSection[];
}

const RELEASE = /^##\s+\[([^\]]+)\](?:\s+-\s+(.+?))?\s*$/;
const SECTION = /^###\s+(.+?)\s*$/;
const UNRELEASED = "unreleased";

// The releases of a changelog, newest first as written. Text before the first release heading (the title and the
// intro) is dropped. A file with no release headings gives an empty list.
export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let release: ChangelogRelease | null = null;
  let title: string | null = null;
  let lines: string[] = [];

  // Ends the section being read and adds it to the current release. Empty text without a heading is not kept.
  const flush = () => {
    if (release === null) return;
    const body = lines.join("\n").trim();
    if (title !== null || body !== "") release.sections.push({ title, body });
    title = null;
    lines = [];
  };

  for (const line of markdown.split(/\r?\n/)) {
    const releaseMatch = RELEASE.exec(line);
    if (releaseMatch) {
      flush();
      const version = releaseMatch[1].trim();
      const unreleased = version.toLowerCase() === UNRELEASED;
      release = {
        version: unreleased ? "Unreleased" : version,
        date: unreleased ? null : (releaseMatch[2]?.trim() || null),
        unreleased,
        sections: [],
      };
      releases.push(release);
      continue;
    }
    if (release === null) continue;
    const sectionMatch = SECTION.exec(line);
    if (sectionMatch) {
      flush();
      title = sectionMatch[1].trim();
      continue;
    }
    lines.push(line);
  }
  flush();

  return releases;
}

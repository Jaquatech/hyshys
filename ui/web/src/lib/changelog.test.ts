import { describe, expect, it } from "vitest";
import { parseChangelog } from "./changelog";

const FILE = `# Changelog

All notable changes are listed here.

## [Unreleased]

### Added

- A new thing.
  With a second line.

### Changed

Plain text under Changed.

## [0.0.1] - 2026-11-24

### Fixed

- A fix with \`code\`.
- Another fix.

### Notes

Free text is kept.
`;

describe("parseChangelog", () => {
  it("reads the releases in order, with version and date from the heading", () => {
    const releases = parseChangelog(FILE);
    expect(releases.map((r) => r.version)).toEqual(["Unreleased", "0.0.1"]);
    expect(releases[1].date).toBe("2026-11-24");
  });

  it("shows Unreleased without a date and flags it", () => {
    const [unreleased] = parseChangelog(FILE);
    expect(unreleased.unreleased).toBe(true);
    expect(unreleased.date).toBeNull();
    expect(parseChangelog(FILE)[1].unreleased).toBe(false);
  });

  it("splits each release into its sections with the body as written", () => {
    const [unreleased, release] = parseChangelog(FILE);
    expect(unreleased.sections.map((s) => s.title)).toEqual(["Added", "Changed"]);
    expect(unreleased.sections[0].body).toBe("- A new thing.\n  With a second line.");
    expect(unreleased.sections[1].body).toBe("Plain text under Changed.");

    expect(release.sections.map((s) => s.title)).toEqual(["Fixed", "Notes"]);
    expect(release.sections[0].body).toBe("- A fix with `code`.\n- Another fix.");
  });

  it("keeps unknown lines inside a section as text", () => {
    const [, release] = parseChangelog(FILE);
    expect(release.sections[1].body).toBe("Free text is kept.");
  });

  it("keeps text under a release heading that has no section heading", () => {
    const releases = parseChangelog("## [1.0.0] - 2026-01-02\n\n- Direct bullet.\n");
    expect(releases).toEqual([
      {
        version: "1.0.0",
        date: "2026-01-02",
        unreleased: false,
        sections: [{ title: null, body: "- Direct bullet." }],
      },
    ]);
  });

  it("drops the title and the intro before the first release", () => {
    const releases = parseChangelog("# Changelog\n\nIntro text.\n\n## [0.0.1] - 2026-11-24\n\n### Added\n\n- One.\n");
    expect(releases).toHaveLength(1);
    expect(releases[0].sections).toEqual([{ title: "Added", body: "- One." }]);
  });

  it("gives an empty list when the file has no release headings", () => {
    expect(parseChangelog("")).toEqual([]);
    expect(parseChangelog("# Changelog\n\nJust some text.\n")).toEqual([]);
  });

  it("accepts CRLF line endings", () => {
    const releases = parseChangelog("## [0.0.1] - 2026-11-24\r\n\r\n### Added\r\n\r\n- One.\r\n");
    expect(releases[0].date).toBe("2026-11-24");
    expect(releases[0].sections).toEqual([{ title: "Added", body: "- One." }]);
  });

  it("gives a release without a date a null date", () => {
    const [release] = parseChangelog("## [0.0.2]\n\n### Fixed\n\n- Fix.\n");
    expect(release.version).toBe("0.0.2");
    expect(release.date).toBeNull();
  });

  describe("sections", () => {
    it("drops a section heading that has no text, keeping the heading", () => {
      const [release] = parseChangelog("## [0.0.1] - 2026-11-24\n\n### Removed\n\n### Added\n\n- One.\n");
      expect(release.sections).toEqual([
        { title: "Removed", body: "" },
        { title: "Added", body: "- One." },
      ]);
    });
  });
});

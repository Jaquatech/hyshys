# Test audit of the admin UI (task ui07)

Not yet moved. The intended location is `docs/design/ui-redesign/TEST-AUDIT.md` (the spec fixes that path). Moving it
needs `docs/` in the allowed paths of the task; until then this copy stays here.

Finding: ui01 to ui06 already rewrote most tests with their pages. The old-UI test files the owner expected are mostly
gone; what was left was one dead component with a test, misnamed files, class-name assertions and fixed timeouts.

## Numbers

| | Web files | Web tests | Backend (`ui/src`) files | Backend tests |
|---|---|---|---|---|
| Before | 55 | 672 | 4 | 117 |
| After | 58 | 679 | 4 | 117 |

Verdicts on the 55 files that existed (all passed before):

| Verdict | Files |
|---|---|
| keep | 47 |
| rewrite | 7 |
| delete | 1 |
| missing (new files or new tests added) | 5 areas, see below |

Check: 47 keep + 7 rewrite + 1 delete = 55 before; after, 47 keep + 7 rewrite (some renamed) + 4 new = 58.

## Per-file verdicts (after)

Every test file under `ui/web/src` now, with what it protects and its verdict.

| File | What it protects | Verdict |
|---|---|---|
| `App.test.tsx` | App shell and not-found page | keep |
| `components/auth/AccountMenu.test.tsx` | Account menu: change password, sign out | keep |
| `components/auth/AuthGate.test.tsx` | Sign-in gate: loading, unreachable, sign-in screen | keep |
| `components/auth/read-only.test.tsx` | Viewer role: writes hidden or disabled | keep |
| `components/auth/viewer-write-pages.test.tsx` | Viewer read-only on Rule sets, Clients and Inspector | new |
| `components/clients/RequireKeyCard.test.tsx` | Require API key switch, confirmation, active key count | keep |
| `components/clients/clients-cards-model.test.ts` | Client card identity, avatar colour, sparkline points | keep |
| `components/clients/clients-model.test.ts` | Client name and label checks, active keys, display text | keep |
| `components/connect/snippets.test.ts` | Connect snippets: base URL and per-tool text | keep |
| `components/debug/debug-filters.test.tsx` | Inspector filter bar: selects, time range, search, URL state | keep |
| `components/debug/debug.test.tsx` | Inspector list, diff, matches, stepping, banner, clear, polling | rewrite (done) |
| `components/debug/filters.test.ts` | Inspector filter parsing, query and UTC window | keep |
| `components/debug/mark-values.test.ts` | Original text segments with matched values marked | keep |
| `components/debug/run-view.test.ts` | Match views, rule labels, payload sizes | keep |
| `components/docs/docs-model.test.ts` | Docs tabs in the URL, byte formatting, retention text | keep |
| `components/health-indicator.test.tsx` | Health indicator states | keep |
| `components/layout/platform-nav.test.tsx` | Sidebar groups, Soon tags, old paths redirect, Ctrl+K, Users page | keep |
| `components/layout/top-bar.test.tsx` | Top bar status pills | new |
| `components/layout/version-footer.test.tsx` | Footer link and version mismatch warning | rewrite (done) |
| `components/layout/window-switch.test.tsx` | Time window switch and its URL | new |
| `components/log/csv.test.ts` | CSV quoting (RFC 4180) and export rows | keep |
| `components/log/log-histogram.test.tsx` | Traffic histogram size and bars | keep |
| `components/log/log.test.tsx` | Traffic list, filters, URL state, live feed, panel, CSV | rewrite (done) |
| `components/log/traffic-model.test.ts` | Result names, histogram series, mode, hushed tokens | keep |
| `components/overview/overview.test.tsx` | Flow map, attention panel, ribbon | keep |
| `components/overview/overview-page.test.tsx` | Overview page: flow, ribbon, hushed groups, attention, window, refresh, empty state (renamed from `components/dashboard/dashboard.test.tsx`) | rewrite (done) |
| `components/platform/markdown.test.tsx` | Markdown safety and links | rewrite (done) |
| `components/rule-sets/RuleSetsInbox.test.tsx` | Rule sets matrix, PUT bodies, default locked, sticky bar, dirty guard | keep |
| `components/rule-sets/rule-set-model.test.ts` | Rule set name and client checks, draft and body, matrix drafts | keep |
| `components/rules/RuleBuilder.test.tsx` | Three-step rule builder dialog | keep |
| `components/rules/RulesInbox.test.tsx` | Rules list, toggles, bulk actions, editors, quick test | keep |
| `components/rules/rule-inbox.test.ts` | Rule sort, filter, problems, copy name, name conflicts | keep |
| `components/tester/TesterPage.test.tsx` | Playground picker, request bodies, tokens, stale answers, abort | rewrite (done) |
| `components/tester/tester-helpers.test.ts` | Playground helpers: duration format, request build, set labels | keep |
| `components/ui/primitives.test.tsx` | `PageHeader`, `StatusPill`, `Token`, `RawValue`, `Panel` | new |
| `lib/api.test.ts` | Typed fetch wrapper, `ApiError`, 401 handling | keep |
| `lib/changelog.test.ts` | Changelog parsing for the History tab | keep |
| `lib/contrast.test.ts` | WCAG contrast ratio helper | keep |
| `lib/highlight-colors.test.ts` | Six highlight colours meet 4.5:1 with white text | keep |
| `lib/label-groups.test.ts` | Label to group map; unknown labels go to "Your rules" | keep |
| `lib/linediff.test.ts` | Line diff (LCS) and changed-line flags | keep |
| `lib/log-histogram.test.ts` | Histogram bucket choice, series, captions, range a bar selects | keep |
| `lib/log-range.test.ts` | Traffic time range in the URL and its window | keep |
| `lib/log.test.ts` | Traffic URL view, filters, error text, status groups, labels, live rows | keep |
| `lib/offsets.test.ts` | UTF-8 byte offsets to JavaScript string indices | keep |
| `lib/overview.test.ts` | Attention links, flow nodes, deltas and chart bars | keep |
| `lib/payload.test.ts` | Debug payload: formatting, match parsing, match value | keep |
| `lib/rule-hits.test.ts` | Rule hit helpers | keep |
| `lib/rulebuilder.test.ts` | Rule builder: pattern from example, markers, prefix, words, drafts | keep |
| `lib/tester.test.ts` | Tester: label coercion, durations, drafts to rules, char offsets, segments, error text | keep |
| `lib/time.test.ts` | Relative time and server (SQLite UTC) time parsing | keep |
| `lib/use-window.test.tsx` | Global `?w=` time window and its helpers | keep |
| `pages/ClientsPage.test.tsx` | Clients page: key shown once, revoke, new client or key | keep |
| `pages/ConnectPage.test.tsx` | Connect steps, polling stops on unmount | keep |
| `pages/DashboardPage.test.tsx` | Overview page: empty state versus traffic | keep |
| `pages/DocsPage.test.tsx` | Docs page: document list and rendered document | keep |
| `pages/DocsTabs.test.tsx` | Docs tabs, version history, System tab with no secret fields (renamed from `pages/VersionPage.test.tsx`) | rewrite (done) |
| `pages/UsersPage.test.tsx` | Users page as admin, viewer and with no users | keep |

Deleted: `components/highlight/HighlightedText.test.tsx` (8 tests, with its component; see below).

Files per verdict: keep 47, rewrite 7 (`overview-page`, `debug`, `log`, `version-footer`, `TesterPage`, `markdown`,
`DocsTabs`), new 4 (`top-bar`, `window-switch`, `primitives`, `viewer-write-pages`). 47 + 7 + 4 = 58.

## rewrite (done)

| File | What it protects | What was wrong |
|---|---|---|
| `components/dashboard/dashboard.test.tsx` | Overview page: flow, ribbon, hushed groups, attention list, window, refresh, empty state | Named after the removed dashboard, sat beside dead cards; asserted a `text-raw` class and a bare `dl` query. Moved to `components/overview/overview-page.test.tsx`; the ribbon cell is found by its label. |
| `components/debug/debug.test.tsx` | Inspector list, diff, matches, stepping, banner, clear, polling | Asserted Tailwind classes (`decoration-raw`, `text-hush`, `whitespace-pre-wrap`). Now `data-kind="raw"` / `"token"`; the wrap test (layout only) is gone. |
| `components/log/log.test.tsx` | Traffic list, filters, URL state, live feed, panel, CSV | Asserted colour classes per result and the panel's width classes. Result words stay asserted, the colour and width tests are gone. |
| `components/layout/version-footer.test.tsx` | Footer link and version mismatch warning | Fixed 10 ms sleep; asserted `bg-warning`. Waits for the request; the warning is found by its accessible name. |
| `components/tester/TesterPage.test.tsx` | Playground picker, request bodies, tokens, stale answers, abort | 3000 ms timeouts, a 20 ms sleep, an `underline` class. Now `data-kind`, microtask flush, global 5000 ms. |
| `components/platform/markdown.test.tsx` | Markdown safety, links | Asserted the `md-pre` class. Asserts the `<pre>` text. |
| `pages/VersionPage.test.tsx` | Docs tabs, version history, System tab | The Version page is gone. Renamed `pages/DocsTabs.test.tsx`. |

## delete (done)

| File | Why |
|---|---|
| `components/highlight/HighlightedText.test.tsx` (8 tests) | Its component was used by nothing in production since the Playground and Inspector got their own panes. Component and test removed. |

Dead production code removed with it (searched: no importer left): `components/dashboard/{hero,breakdown,activity-chart,sessions-card,problems-card,window-select,panel}.tsx`, `components/highlight/HighlightedText.tsx`, `components/ui/{scroll-area,select,separator,tooltip}.tsx`, `listActiveSessions`, `listFailedRequests`, `DashboardSession`, `DashboardEvent` in `lib/api-dashboard.ts`, and the CSS tokens `popover-foreground` and `warning-foreground`.

## missing (added)

| Area | New test |
|---|---|
| Top bar status pills | `components/layout/top-bar.test.tsx` (6) |
| Time window in the URL | `components/layout/window-switch.test.tsx` (3) |
| `Token`, `RawValue`, `StatusPill`, `PageHeader`, `Panel` | `components/ui/primitives.test.tsx` (4) |
| Viewer read-only on Rule sets, Clients (revoke, new key, Require API key) and Inspector (clear) | `components/auth/viewer-write-pages.test.tsx` (3) |
| System tab shows no secret fields | one test in `pages/DocsTabs.test.tsx` |

The rest of the minimum set (shell navigation, redirects, Ctrl+K, flow map, reduced motion, ribbon, hushed groups, attention
list, Traffic result names, token chips, CSV, Inspector banner, Rules grouping, matrix, Playground, Clients, Connect,
sign-in, account menu) was already covered; see the per-file table.

## Robust waits

`test/setup.ts` sets `asyncUtilTimeout: 5000` for every `findBy*` and `waitFor` and a 15 s test timeout. Fake timers are
only used where a test needs a clock and each of those files restores real timers in `afterEach`. The two real sleeps
(version footer, Playground stale answer) are gone.

## Not done

- One shared strings module: the tests assert the copy through role and accessible names; many literals remain in single files.
- `lib/highlight-colors.ts` `highlightStyle` is only used by its own test now; kept because `index.css` and AGENTS.md name it as the target for RuleBuilder's legacy `hl-0`..`hl-5` classes.
- Backend: the `/api/sessions` route and its test stay (the UI no longer calls it); `GET /api/stats` old fields are still returned and tested.

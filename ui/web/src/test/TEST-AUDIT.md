# Test audit of the admin UI (task ui07)

Intended location: `docs/design/ui-redesign/TEST-AUDIT.md`. The task's file list did not allow writing outside
`ui/web/src/`, `ui/src/`, `AGENTS.md` and `CHANGELOG.md`, so the file sits here; move it with `git mv`.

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

## keep (47 files)

Pure libs: `lib/{api,changelog,contrast,highlight-colors,label-groups,linediff,log-histogram,log-range,log,offsets,overview,payload,rule-hits,rulebuilder,tester,time}.test.ts`, `lib/use-window.test.tsx`,
`components/{clients/clients-cards-model,clients/clients-model,connect/snippets,debug/filters,debug/mark-values,debug/run-view,docs/docs-model,log/csv,log/traffic-model,rule-sets/rule-set-model,rules/rule-inbox,tester/tester-helpers}.test.ts`.
They protect request building, URL state, parsing, offsets, restore/placeholder helpers, contrast and CSV quoting.

Components and pages (behaviour through roles and accessible names): `App.test.tsx` (shell, not-found), `layout/platform-nav.test.tsx` (groups, Soon tags, redirects with query, Ctrl+K), `overview/overview.test.tsx` (flow map, reduced motion, timers, ribbon, attention), `pages/DashboardPage.test.tsx` (empty state vs traffic), `log/log-histogram.test.tsx`, `debug/debug-filters.test.tsx`, `rules/RulesInbox.test.tsx` (grouping, sparklines, dirty guard, bodies), `rules/RuleBuilder.test.tsx`, `rule-sets/RuleSetsInbox.test.tsx` (matrix, PUT bodies, default locked, sticky bar, dirty guard), `pages/ClientsPage.test.tsx` and `clients/RequireKeyCard.test.tsx` (key shown once, revoke and switch confirmation), `pages/ConnectPage.test.tsx` (steps, polling stops on unmount), `pages/DocsPage.test.tsx`, `pages/UsersPage.test.tsx`, `auth/AuthGate.test.tsx` (sign-in screen), `auth/AccountMenu.test.tsx`, `auth/read-only.test.tsx`, `health-indicator.test.tsx`.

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
sign-in, account menu) was already covered; see `keep`.

## Robust waits

`test/setup.ts` sets `asyncUtilTimeout: 5000` for every `findBy*` and `waitFor` and a 15 s test timeout. Fake timers are
only used where a test needs a clock and each of those files restores real timers in `afterEach`. The two real sleeps
(version footer, Playground stale answer) are gone.

## Not done

- One shared strings module: the tests assert the copy through role and accessible names; many literals remain in single files.
- `lib/highlight-colors.ts` `highlightStyle` is only used by its own test now; kept because `index.css` and AGENTS.md name it as the target for RuleBuilder's legacy `hl-0`..`hl-5` classes.
- Backend: the `/api/sessions` route and its test stay (the UI no longer calls it); `GET /api/stats` old fields are still returned and tested.

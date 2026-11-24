# AGENTS.md: HysHys code map

HysHys is a local-first privacy proxy for LLM APIs: it anonymizes prompts, forwards them, and restores the
original values in the reply. Plan: `docs/` and the project plan; Phase 1 brief: `docs/PHASE1_BRIEF.md`.

**Changelog:** every task that changes behaviour adds a line under `[Unreleased]` in `CHANGELOG.md` (Keep a Changelog style).

## Layout
| Path | What |
|---|---|
| `cmd/hyshys/main.go` | Entry point. Wires the listeners: live `HYSHYS_ADDR` (8787) and debug `HYSHYS_DEBUG_ADDR` (8790). Loads rules via `ruleset` at start and refreshes them every second; `/rules/` (status, test) is mounted on the debug listener only. |
| `internal/` | Go packages (config, rules, session, upstream, store). One package per concern. |
| `internal/version` | Build version (`Version`, set with `-ldflags -X`); `GET /version` on both listeners returns name, version, commit (short `vcs.revision`) and built (`vcs.time`), `unknown` when the build has no VCS info. |
| `cmd/modeltest/main.go`, `internal/modeltest` | Manual model test (`go run ./cmd/modeltest`, see `docs/MODELTEST.md`): sends fictional-PII prompts through the live proxy to real models and reports per model and scenario whether placeholders were restored. Never in CI; `go test` makes no network calls. |
| `internal/config` | `Load(getenv)`: settings from `HYSHYS_*` environment variables, with defaults and validation. |
| `internal/envfile` | Reads a `.env` file, keeps only `HYSHYS_*` keys (other lines are dropped unread), `Getenv` gives real env vars priority. |
| `internal/rules` | Built-in detectors (`Builtin()`, priority order: email, IPv4, private key, JWT, API key, AWS key, secret assignment, IBAN, card, HETU, Finnish business ID, phone; the new ones are in `detectors.go` with `Keep` checks), `Build` (rule definitions to compiled rules, bad ones reported as errors), and `Find`, which returns non-overlapping matches sorted by offset. `FindDetailed` (`stats.go`) gives the same matches plus per-rule stats for the tester. Each rule may have a `Prefilter` (`prefilter.go`, no regex): when it returns false the regex is skipped (0 candidates). Keyword rules get one too. `Rule.Group` (0 = whole match) makes the match the span of that capture group: `secret_assign` (group 1) replaces only the value, so `password = "x"` becomes `password = "<SECRET_1>"`. Benchmarks in `bench_test.go`. |
| `internal/store` | Opens the shared SQLite file (WAL), applies the schema, seeds the 12 built-in rules and the `default` rule set (missing rows only), lists `rules`, `rule_sets` (`rule_sets.go`) and `client_rule_sets`, writes `events` (metadata, upstream host, error class) with `event_rules` (hits per rule) in one transaction, adds missing event columns on open (`migrate.go`), writes `debug_events` (payload), purges old debug rows, reports `DataVersion` (changes when another process commits). |
| `internal/ruleset` | Holds the compiled rules in an atomically swapped snapshot. `Refresh` reloads only when `DataVersion` changed; enabled rows in priority order (keyword, regex, builtin). `Rules()` is lock-free for the request path. Rule sets: each compiled rule is shared by every set it belongs to; `RulesFor(client)` gives the client's set or `default`. `Run` refreshes on a ticker. |
| `internal/session` | In-memory per-session placeholder map (`<EMAIL_1>` ↔ original) with TTL. Imports no other `hyshys` package. |
| `internal/proxy` | HTTP handlers. `NewLive`: anonymize, forward upstream, restore, log an event. `NewDebug`: anonymize only, never forwards, stores the payload in `debug_events`; also `GET /rules/status`, `GET /rules/builtin` and `POST /rules/test` (`tester.go`: runs rules on text, stores and logs nothing; times by repetition). `Options.RuleSource` gives the rules per request when set; `Options.RuleSourceFor(client)` gives the chat handlers' rules per client (rule sets). |
| `db/schema.sql` | Shared SQLite schema (WAL). Go proxy writes, Node UI reads. |
| `db/embed.go` | Embeds `schema.sql` as `db.Schema` for the Go side. |
| `docs/PERFORMANCE.md` | How to run the large-body benchmarks (rules, session, proxy), with the measured results and findings. |
| `ui/` | Node.js + TypeScript (Fastify) admin API on 8788. Serves the built frontend from `ui/web/dist`. |
| `ui/src/app.ts` | `buildApp({db, debugUrl, fetch?}, {webDir?})`: Fastify instance with the error shape, all routes and, when `ui/web/dist` exists, the frontend with SPA fallback; no listen. |
| `ui/src/server.ts` | Opens the DB (`busy_timeout`), applies `db/schema.sql`, listens on `HYSHYS_UI_PORT`. |
| `ui/src/routes/` | `rules.ts` (CRUD + RE2 pattern check), `rule-sets.ts` (`GET|POST /api/rule-sets`, `PUT|DELETE /api/rule-sets/:id` over `rule_sets`, `rule_set_rules`, `client_rule_sets`: `default` changes only its clients, a client moved from another set is listed in `moved`, a missing default row is shown as `id: null`; `GET /api/clients`: names from `events`, `debug_events` and assignments with set and last seen, max 200), `debug.ts`, `events.ts` (`GET /api/events`: `status` is a comma-separated list of `ok|4xx|5xx|rejected|unreachable`; `q` is a case-insensitive substring over client, model, upstream, error and error_detail (max 100 characters, `%` and `_` literal); `since` inclusive and `until` exclusive; `error_detail`, `hit_rules` in one query per page, filter options; works without the `error_detail` column. `GET /api/events/histogram?since=&until=&bucket=hour|day` (default hour up to 48 h, else day; same filters; one `GROUP BY`; counts per bucket by class `ok|client_error|server_error|rejected|unreachable`, zero-filled, UTC bucket starts, max 1000 buckets)), `stats.ts` (dashboard counters), `test.ts` (relay to the proxy's `/rules/test`), `docs.ts` (`GET /api/docs`, `GET /api/docs/:name`: allowlist of README.md and docs/*.md, 1 MB cap, 404 for other names), `version.ts` (`GET /api/version`: UI build plus the proxy's `/version` with a 2 s timeout; `GET /api/changelog`: CHANGELOG.md). |
| `ui/src/http.ts` | `ApiError`, id and paging parsing, page shape. |
| `ui/src/app.test.ts` | `node:test` tests with `app.inject`, one temp SQLite file per test. Run: `npm --prefix ui test`. |
| `ui/web/` | Frontend project (own `package.json`): Vite + React 18 + TypeScript + Tailwind v4, see "Frontend" below. |
| `ui/web/src/lib/api.ts` | Typed fetch wrapper `api()` and one function per admin route; `ApiError` for non-2xx. Types in `lib/types.ts`. |
| `ui/web/src/lib/offsets.ts` | `byteToCharOffsets`: the Go engine's UTF-8 byte offsets to JavaScript string indices. |
| `ui/web/src/lib/linediff.ts` | `lineDiff`: line-based diff (LCS) for the debug compare view; flags changed lines on both sides. |
| `ui/web/src/lib/payload.ts` | Debug payload helpers: `formatPayload` (2-space JSON), `parseMatches`, `matchValue` (original text of a match). |
| `ui/web/src/lib/time.ts` | `relativeTime` ("2 min ago"), `localTime`, `parseServerTime` (SQLite UTC text). |
| `ui/web/src/lib/use-poll.ts`, `use-now.ts` | Hooks: `usePoll` (load now and every N ms, keeps last data on error), `useNow` (ticking clock). |
| `ui/web/src/lib/api-debug.ts` | Debug page API: `listDebugRuns` (filters as query), `getDebugFilters` (`/api/filters`), `clearDebugRuns`; types `DebugRun`, `DebugRunQuery`. |
| `ui/web/src/components/debug/` | Debug page parts: `filter-bar.tsx` (selects, time range, matches switch, debounced search), `filters.ts` (URL state, query and UTC window, pure), `runs-table.tsx` (table, rows open the dialog, load more), `debug-dialog.tsx` (popup that fits the window: fixed header with copy buttons, body tabs Compare/Original/Cleaned/Matches, arrow-key navigation), `compare-view.tsx` + `mark-values.ts` (Original above Cleaned, line diff, matched values marked), `matches-table.tsx`, `run-view.ts` (match values, rule labels, sizes), `use-debug-feed.ts` (paging, filter restart, 5 s polling), `copy-button.tsx`, `empty-state.tsx` (curl). Tests: `debug*.test.tsx`, `filters.test.ts`, `run-view.test.ts`, `mark-values.test.ts`; `debug-test-helpers.tsx` is the fetch router. |
| `ui/web/src/lib/api-dashboard.ts` | Types and calls for the Dashboard: stats for a window (`/api/stats?hours`), active sessions, failed requests (`DashboardEvent` = `LogEvent`), rule status. |
| `ui/web/src/components/dashboard/` | Dashboard cards: `hero.tsx` (AI sessions + KPI tiles), `activity-chart.tsx` (pure SVG), `breakdown.tsx` (top rules, upstreams), `sessions-card.tsx`, `problems-card.tsx` (failed requests link to `/log` with the status class, client and model), `window-select.tsx` (1 h / 24 h / 7 d), `use-refresh.ts` (10 s poll, paused while the tab is hidden). |
| `ui/web/src/pages/LogPage.tsx` | Log page (`/log`, left rail before Debug): the URL holds the view (filters, `range=1h|24h|7d|30d` or `from`/`to`, `group=status`); a histogram card (`LogHistogram`, a bar click sets the range to that bucket); status chips, client, model, upstream, search, errors only; the events newest first, live (`useLogFeed` polls the newest 50 rows every second; Live/Paused; "Load older"); optional grouping under status headers; a side panel per selected row (arrows step, Esc closes; the list holds still while it is open). Shows "API unreachable" when the admin API does not answer. |
| `ui/web/src/components/log/` | Log page parts: `use-log-feed.ts` (live feed: polling, pause, restart on filter or range change, older pages), `use-log-histogram.ts` (chart, polled every 5 s), `log-histogram.tsx` (SVG stacked bars at the container's pixel width, fixed 190 px tall, legend, caption, bar as button), `range-select.tsx` (presets and Custom), `log-filter-bar.tsx` (status chips, selects, search, Reset), `log-search.tsx` (300 ms debounce, Esc clears), `log-table.tsx` (status colour by tone, optional status groups with counts), `log-panel.tsx` (side panel: all fields, error detail with copy, rule hits, Debug link). Tests: `log.test.tsx`, `log-histogram.test.tsx`. |
| `ui/web/src/lib/api-log.ts`, `ui/web/src/lib/log.ts`, `ui/web/src/lib/log-range.ts`, `ui/web/src/lib/log-histogram.ts` | Log calls (`listLogEvents` on `GET /api/events`, `getLogHistogram` on `GET /api/events/histogram`, `LogEvent`, `LogQuery`, `Histogram`) and pure helpers: the URL view and filters, labels and error text, status tone and groups, failed-request filters, merge of live pages; the time range and bucket choice; chart series, captions and the range a bar selects. Tests: `log.test.ts`, `log-range.test.ts`, `log-histogram.test.ts`. |
| `ui/web/src/lib/rulebuilder.ts` | Pure helpers for the guided rule builder: pattern from an example, markers, prefix, the RE2 syntax check, label coercion, word list, `buildDrafts`. |
| `ui/web/src/components/rules/` | Rules page as an inbox: `RulesInbox` (container: `?rule=<id>` selection, dirty guard, bulk and delete flows, narrow screens (below 1024 px) open the editor in a dialog; two columns only from `xl` (1280 px), otherwise the list stacks above the editor), `RuleListPane` (search, filter chips, a bulk toolbar that is always shown with fixed height and disabled icon buttons, rows), `CustomRuleEditor` and `BuiltinRuleEditor` (right pane; action buttons are icon buttons with `aria-label` and `title`, the row is `flex flex-wrap`, the pattern box scrolls sideways), `QuickTest` (one draft rule on a sample text via `POST /api/test`), `ConfirmDialog`, `rule-inbox.ts` (pure sort, filter, validation, built-in descriptions), and the 3-step `RuleBuilder` dialog for "New rule". |
| `ui/web/src/lib/api-rules.ts` | Rules inbox calls and types, kept out of `api.ts`/`types.ts`: `listBuiltinRules` (`GET /api/rules/builtin`), `testDraftRules` (`POST /api/test` with draft rules), `duplicateRule` (copy as `<name> (copy)`, then `(copy) 2`, ... on a name conflict). |
| `ui/web/src/lib/api-rule-sets.ts` | Rule sets calls and types, kept out of `api.ts`/`types.ts`: `listRuleSets`, `listKnownClients` (`GET /api/clients`), `createRuleSet`, `updateRuleSet`, `deleteRuleSet`; `RuleSet`, `RuleSetSaved` (with `moved`), `KnownClient`. |
| `ui/web/src/pages/RuleSetsPage.tsx`, `ui/web/src/components/rule-sets/` | Rule sets page (`/rule-sets`, left rail after Log) as an inbox (from `xl`: sets, rules and clients in three columns, each scrolling inside the viewport; the rules list goes to two columns at 640 px): `RuleSetsInbox` (container: `?set=<id>` selection, `new` for the new-set editor, dirty guard, save and delete flows, the saved set is replaced at once), `RuleSetList` (sets with rule and client counts), `RuleSetEditor` (a sticky header row with name, unsaved indicator, Delete and the one Save, Ctrl+S saves; rules as checkboxes with search and select all/none; client chips, add field (Enter adds) and suggestions; warnings for an empty set and for a client moved from another set; the known clients table; notices under the header), `rule-set-model.ts` (pure: name and client checks, draft, dirty, request body, notices). Tests: `RuleSetsInbox.test.tsx`, `rule-set-model.test.ts`. |
| `ui/web/src/lib/tester.ts` | Tester helpers (pure): request building, label coercion, label colours, valid char-offset matches, cleaned-text segments. |
| `ui/web/src/lib/highlight-colors.ts` | The six highlight colours (`bg` opaque tint, `underline`); white text on each `bg` is at least 4.5:1. Single source: `highlightStyle(index)` gives the inline style used by every highlight span; `highlight-colors.test.ts` checks the list. |
| `ui/web/src/lib/contrast.ts` | `contrastRatio(hexA, hexB)` (WCAG 2.1) and `relativeLuminance`, for `#rrggbb` colours. |
| `ui/web/src/lib/api-tester.ts` | Tester contract (v2): types, `listBuiltinRules`, `runTester` (`POST /api/test`), `buildRunRules` (drafts first, then selected rules in engine order), `enginePriority`, `formatNanos` ("412 ns", "12.4 µs", "1.25 ms"), session storage of the selection. |
| `ui/web/src/pages/TesterPage.tsx` | Tester page (regex101 style): saved rules with master checkbox and detail dialog (left), test text and run controls (centre), highlighted text and combined matches table (right), cleaned output below; nothing is saved. From lg (1024 px) up it fills the window height (the app shell's `lg:h-dvh` for `/tester`): the three columns take the rest and scroll inside, the cleaned output box is six rows high. Matches is a `table-fixed` table with no scroll wrapper; Candidates hides below 380 px (container query). |
| `ui/web/src/components/tester/` | Tester panels: `RulesPanel`, `RuleDialog`, `DraftRules`, `TextPanel`, `MatchesTable`, `CleanedOutput`; hooks `use-tester-rules.ts` (loads rules and built-ins, selection) and `use-tester-run.ts` (300 ms debounce, abort, stale answers ignored). `TesterPage.test.tsx` and `tester-helpers.test.ts` live here. |
| `ui/web/src/components/highlight/HighlightedText.tsx` | Text with matches in `<mark>` (colour per label, inline from `highlightStyle` in `lib/highlight-colors.ts`); skips invalid or overlapping matches. |
| `ui/web/src/index.css` | Aurora dark theme tokens (CSS variables) and the legacy `hl-0`..`hl-5` classes (only `components/rules/RuleBuilder.tsx` still uses them). |
| `ui/web/src/components/ui/` | shadcn-style components (copy-paste model, hand-written). |
| `ui/web/src/components/layout/app-shell.tsx` | Sidebar, header and `<Outlet/>`; routes are in `ui/web/src/App.tsx`, pages in `ui/web/src/pages/`. `FULL_HEIGHT_PATHS` lists the pages that fill the window height from lg up (only `/tester`). The platform settings group (Clients, Users, Documentation, Version) is `PLATFORM_NAV_ITEMS` in `lib/nav.ts`; the Clients and Users placeholders are `pages/ClientsPage.tsx` and `pages/UsersPage.tsx` on `components/platform/coming-soon-page.tsx`. |

## Frontend
- Stack: Vite, React 18, TypeScript (strict), Tailwind CSS v4 (`@tailwindcss/vite`), react-router-dom v6
  (`BrowserRouter`), shadcn/ui components, lucide-react icons. Tests: vitest + jsdom + Testing Library.
- Folders: `ui/web/src/{pages,components,components/ui,lib}`. Path alias `@/` maps to `src/`.
- Run: `npm --prefix ui/web ci` once, then `npm --prefix ui/web run dev` (Vite on its own port, `/api` proxied to
  `http://127.0.0.1:8788`; start the admin API with `npm --prefix ui run dev` next to it).
- Build: `npm --prefix ui/web run build` writes `ui/web/dist`, which the Fastify app serves. Test: `npm --prefix ui/web test`.
- Rule: no external network at runtime. No CDN fonts, scripts or images; the only request is `/api/...` to our own server.
- Dark theme only. All colour tokens live in `ui/web/src/index.css`; use the tokens (`bg-card`, `text-primary`), not raw hex.

## Rules
- Client identity: a Bearer token matching `HYSHYS_CLIENT_KEYS` names the client (else header `X-HysHys-Client`); a matched key is never sent upstream, `HYSHYS_UPSTREAM_KEY` is sent instead if set.
- Live listener: anonymize, forward upstream with the client's own `Authorization` header, restore values.
  It stores no prompt text and no keys. Events only: client, model, hit count, status, duration, upstream host, error class, hits per rule (names and labels, no values).
  `events.error_detail`: a short reason (at most 200 characters, NULL when none): the upstream's own error message for 4xx/5xx, a fixed text for transport failures and for rejected requests; never request text.
  Logged: every chat request that reached the handler, including rejected ones (invalid JSON, empty or missing messages, body too large, streaming 501; `error` `rejected` or `not_implemented`, no upstream, no session).
- Debug listener: same pipeline, NEVER forwards upstream, stores payload and matches in `debug_events`
  (no headers, no keys), replies `{"status":"ok"}`. Rows are purged after `HYSHYS_DEBUG_RETENTION_HOURS`.
- Placeholder hint: `HYSHYS_PLACEHOLDER_HINT` (default on); header `X-HysHys-Hint: on|off` overrides it per request. Live `liveChat` adds the system message `proxy.PlaceholderHint` only when at least one value was replaced; the debug payload does not contain it.
- Rule sets: the live and debug chat handlers pick rules per request with `ruleset.RulesFor(client)` (the client's set, else `default`). Only the proxy's chat path uses it; the tester and `/rules/status` use `Rules()` (default set).
- Never print, log or commit keys, `.env` values, prompt text or placeholder maps.
- Go: standard library first; only extra dependency is `modernc.org/sqlite`. Table-driven tests.
- Node: built-in `node:sqlite`, Fastify. No ORM.

### Rule sets
- `rule_sets(id, name UNIQUE, all_rules, created_at)`: a set named `default` with `all_rules = 1` (seeded on open). `all_rules = 1` means every rule; its memberships are ignored.
- `rule_set_rules(rule_set_id, rule_id)`: members of a set (cascade on delete of set or rule).
- `client_rule_sets(client PRIMARY KEY, rule_set_id)`: client name (exact, case-sensitive) to set; cascade on delete of set.
- Order and priority inside a set are the global priority (keyword, regex, builtin); a set only filters. Disabled rules are in no set.
- Admin API: `/api/rule-sets` and `/api/clients` (`ui/src/routes/rule-sets.ts`); admin page `/rule-sets`. A client without an assignment uses `default`. Details in README "Rule sets".

## Recipes
- Add a Go package: `internal/<name>/<name>.go` + `<name>_test.go`; add a row to the table above.
- Add a rule detector: `internal/rules`, one regex + label + test cases (match and non-match).
- Add an API route: `ui/src/routes/<name>.ts` with a `register...(app, deps)` function, call it from
  `buildApp` in `ui/src/app.ts`, add a test in `ui/src/app.test.ts`.
- Change the schema: edit `db/schema.sql` with `IF NOT EXISTS` / additive changes only.

## Worker token rules
Quiet test commands, read files by line range, no full diffs or logs in the conversation, one short summary at
the end. Commands: `gofmt -l .`, `go vet ./...`, `go build ./...`, `go test ./...`, `npm --prefix ui run build`.

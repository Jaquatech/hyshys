# AGENTS.md: HysHys code map

HysHys is a local-first privacy proxy for LLM APIs: it anonymizes prompts, forwards them, and restores the
original values in the reply. Plan: `docs/` and the project plan; Phase 1 brief: `docs/PHASE1_BRIEF.md`.

## Layout
| Path | What |
|---|---|
| `cmd/hyshys/main.go` | Entry point. Wires the listeners: live `HYSHYS_ADDR` (8787) and debug `HYSHYS_DEBUG_ADDR` (8790). Loads rules via `ruleset` at start and refreshes them every second; `/rules/` (status, test) is mounted on the debug listener only. |
| `internal/` | Go packages (config, rules, session, upstream, store). One package per concern. |
| `internal/version` | Build version (`Version`, set with `-ldflags -X`); `GET /version` on both listeners. |
| `internal/config` | `Load(getenv)`: settings from `HYSHYS_*` environment variables, with defaults and validation. |
| `internal/envfile` | Reads a `.env` file, keeps only `HYSHYS_*` keys (other lines are dropped unread), `Getenv` gives real env vars priority. |
| `internal/rules` | Built-in detectors (`Builtin()`, priority order: email, IPv4, private key, JWT, API key, AWS key, secret assignment, IBAN, card, HETU, Finnish business ID, phone; the new ones are in `detectors.go` with `Keep` checks), `Build` (rule definitions to compiled rules, bad ones reported as errors), and `Find`, which returns non-overlapping matches sorted by offset. `FindDetailed` (`stats.go`) gives the same matches plus per-rule stats for the tester. Each rule may have a `Prefilter` (`prefilter.go`, no regex): when it returns false the regex is skipped (0 candidates). Keyword rules get one too. Benchmarks in `bench_test.go`. |
| `internal/store` | Opens the shared SQLite file (WAL), applies the schema, seeds the 12 built-in rules (missing rows only), lists `rules`, writes `events` (metadata) and `debug_events` (payload), purges old debug rows, reports `DataVersion` (changes when another process commits). |
| `internal/ruleset` | Holds the compiled rules in an atomically swapped snapshot. `Refresh` reloads only when `DataVersion` changed; enabled rows in priority order (keyword, regex, builtin). `Rules()` is lock-free for the request path. `Run` refreshes on a ticker. |
| `internal/session` | In-memory per-session placeholder map (`<EMAIL_1>` ↔ original) with TTL. Imports no other `hyshys` package. |
| `internal/proxy` | HTTP handlers. `NewLive`: anonymize, forward upstream, restore, log an event. `NewDebug`: anonymize only, never forwards, stores the payload in `debug_events`; also `GET /rules/status` and `POST /rules/test` (`tester.go`: runs rules on text, stores and logs nothing). `Options.RuleSource` gives the rules per request when set. |
| `db/schema.sql` | Shared SQLite schema (WAL). Go proxy writes, Node UI reads. |
| `db/embed.go` | Embeds `schema.sql` as `db.Schema` for the Go side. |
| `ui/` | Node.js + TypeScript (Fastify) admin API on 8788. Serves the built frontend from `ui/web/dist`. |
| `ui/src/app.ts` | `buildApp({db, debugUrl, fetch?}, {webDir?})`: Fastify instance with the error shape, all routes and, when `ui/web/dist` exists, the frontend with SPA fallback; no listen. |
| `ui/src/server.ts` | Opens the DB (`busy_timeout`), applies `db/schema.sql`, listens on `HYSHYS_UI_PORT`. |
| `ui/src/routes/` | `rules.ts` (CRUD + RE2 pattern check), `debug.ts`, `events.ts` (events + stats), `test.ts` (relay to the proxy's `/rules/test`). |
| `ui/src/http.ts` | `ApiError`, id and paging parsing, page shape. |
| `ui/src/app.test.ts` | `node:test` tests with `app.inject`, one temp SQLite file per test. Run: `npm --prefix ui test`. |
| `ui/web/` | Frontend project (own `package.json`): Vite + React 18 + TypeScript + Tailwind v4, see "Frontend" below. |
| `ui/web/src/lib/api.ts` | Typed fetch wrapper `api()` and one function per admin route; `ApiError` for non-2xx. Types in `lib/types.ts`. |
| `ui/web/src/lib/offsets.ts` | `byteToCharOffsets`: the Go engine's UTF-8 byte offsets to JavaScript string indices. |
| `ui/web/src/lib/linediff.ts` | `lineDiff`: line-based diff (LCS) for the debug side-by-side view; flags changed lines on both sides. |
| `ui/web/src/lib/payload.ts` | Debug payload helpers: `formatPayload` (2-space JSON), `parseMatches`, `matchValue` (original text of a match). |
| `ui/web/src/lib/time.ts` | `relativeTime` ("2 min ago"), `localTime`, `parseServerTime` (SQLite UTC text). |
| `ui/web/src/lib/use-poll.ts`, `use-now.ts` | Hooks: `usePoll` (load now and every N ms, keeps last data on error), `useNow` (ticking clock). |
| `ui/web/src/lib/api-debug.ts` | Debug page API: `listDebugRuns` (filters as query), `getDebugFilters` (`/api/filters`), `clearDebugRuns`; types `DebugRun`, `DebugRunQuery`. |
| `ui/web/src/components/debug/` | Debug page parts: `filter-bar.tsx` (selects, time range, matches switch, debounced search), `filters.ts` (URL state, query and UTC window, pure), `runs-table.tsx` (table, rows open the dialog, load more), `debug-dialog.tsx` (header, copy buttons, tabs, arrow-key navigation), `side-by-side.tsx` + `mark-values.ts` (line diff, matched values marked), `matches-table.tsx`, `run-view.ts` (match values, rule labels, sizes), `use-debug-feed.ts` (paging, filter restart, 5 s polling), `copy-button.tsx`, `empty-state.tsx` (curl). Tests: `debug*.test.tsx`, `filters.test.ts`, `run-view.test.ts`, `mark-values.test.ts`; `debug-test-helpers.tsx` is the fetch router. |
| `ui/web/src/components/dashboard/` | Dashboard cards: stat cards, top models bars, rules status (`/api/health`), recent requests; `status.ts` badge colours. |
| `ui/web/src/lib/rulebuilder.ts` | Pure helpers for the guided rule builder: pattern from an example, markers, prefix, the RE2 syntax check, label coercion, word list, `buildDrafts`. |
| `ui/web/src/components/rules/` | Rules page: `RulesList` (table, enable switch with rollback, delete confirm), `RulesTable`, and the 3-step `RuleBuilder` dialog that checks drafts with `testRules`. |
| `ui/web/src/lib/tester.ts` | Tester helpers (pure): request building, label coercion, label colours, valid char-offset matches, cleaned-text segments. |
| `ui/web/src/pages/TesterPage.tsx` | Tester page: saved or draft rules (left), test text and live results (right), via `testRules`; nothing is saved. |
| `ui/web/src/components/tester/` | Tester panels (`SavedRules`, `DraftRules`, `MatchTable`, `CleanedOutput`, `RuleStatsTable`) and `use-live-test.ts` (300 ms debounce, abort, stale answers ignored). `TesterPage.test.tsx` lives here. |
| `ui/web/src/components/highlight/HighlightedText.tsx` | Text with matches in `<mark>` (colour `hl-0`..`hl-5` per label); skips invalid or overlapping matches. |
| `ui/web/src/index.css` | Aurora dark theme tokens (CSS variables) and the `hl-0`..`hl-5` highlight classes. |
| `ui/web/src/components/ui/` | shadcn-style components (copy-paste model, hand-written). |
| `ui/web/src/components/layout/app-shell.tsx` | Sidebar, header and `<Outlet/>`; routes are in `ui/web/src/App.tsx`, pages in `ui/web/src/pages/`. |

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
- Live listener: anonymize, forward upstream with the client's own `Authorization` header, restore values.
  It stores no prompt text and no keys. Events only: client, model, hit count, status, duration.
- Debug listener: same pipeline, NEVER forwards upstream, stores payload and matches in `debug_events`
  (no headers, no keys), replies `{"status":"ok"}`. Rows are purged after `HYSHYS_DEBUG_RETENTION_HOURS`.
- Never print, log or commit keys, `.env` values, prompt text or placeholder maps.
- Go: standard library first; only extra dependency is `modernc.org/sqlite`. Table-driven tests.
- Node: built-in `node:sqlite`, Fastify. No ORM.

## Recipes
- Add a Go package: `internal/<name>/<name>.go` + `<name>_test.go`; add a row to the table above.
- Add a rule detector: `internal/rules`, one regex + label + test cases (match and non-match).
- Add an API route: `ui/src/routes/<name>.ts` with a `register...(app, deps)` function, call it from
  `buildApp` in `ui/src/app.ts`, add a test in `ui/src/app.test.ts`.
- Change the schema: edit `db/schema.sql` with `IF NOT EXISTS` / additive changes only.

## Worker token rules
Quiet test commands, read files by line range, no full diffs or logs in the conversation, one short summary at
the end. Commands: `gofmt -l .`, `go vet ./...`, `go build ./...`, `go test ./...`, `npm --prefix ui run build`.

# AGENTS.md: HysHys code map

HysHys is a local-first privacy proxy for LLM APIs: it anonymizes prompts, forwards them, and restores the
original values in the reply. Plan: `docs/` and the project plan; Phase 1 brief: `docs/PHASE1_BRIEF.md`.

## Layout
| Path | What |
|---|---|
| `cmd/hyshys/main.go` | Entry point. Wires the listeners: live `HYSHYS_ADDR` (8787) and debug `HYSHYS_DEBUG_ADDR` (8790). |
| `internal/` | Go packages (config, rules, session, upstream, store). One package per concern. |
| `internal/version` | Build version (`Version`, set with `-ldflags -X`); `GET /version` on both listeners. |
| `internal/config` | `Load(getenv)`: settings from `HYSHYS_*` environment variables, with defaults and validation. |
| `internal/envfile` | Reads a `.env` file, keeps only `HYSHYS_*` keys (other lines are dropped unread), `Getenv` gives real env vars priority. |
| `internal/rules` | Built-in detectors (email, IPv4, phone), `Build` (rule definitions to compiled rules, bad ones reported as errors), and `Find`, which returns non-overlapping matches sorted by offset. |
| `internal/store` | Opens the shared SQLite file (WAL), applies the schema, seeds the built-in rules, lists `rules`, writes `events` (metadata) and `debug_events` (payload), purges old debug rows. |
| `internal/session` | In-memory per-session placeholder map (`<EMAIL_1>` ↔ original) with TTL. Imports no other `hyshys` package. |
| `internal/proxy` | HTTP handlers. `NewLive`: anonymize, forward upstream, restore, log an event. `NewDebug`: anonymize only, never forwards, stores the payload in `debug_events`. |
| `db/schema.sql` | Shared SQLite schema (WAL). Go proxy writes, Node UI reads. |
| `db/embed.go` | Embeds `schema.sql` as `db.Schema` for the Go side. |
| `ui/` | Node.js + TypeScript (Fastify) admin API on 8788. React + Vite frontend arrives in Phase 2. |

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
- Add an API route: `ui/src/` route file, register it in `ui/src/server.ts`, add a test.
- Change the schema: edit `db/schema.sql` with `IF NOT EXISTS` / additive changes only.

## Worker token rules
Quiet test commands, read files by line range, no full diffs or logs in the conversation, one short summary at
the end. Commands: `gofmt -l .`, `go vet ./...`, `go build ./...`, `go test ./...`, `npm --prefix ui run build`.

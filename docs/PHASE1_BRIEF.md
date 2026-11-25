# Phase 1 Task Brief: Core Go Proxy

## Context
HysHys is a local-first privacy proxy for LLM APIs. Read `README.md` and `db/schema.sql` first.
Target: Windows, Go 1.22+, standard library preferred. MIT licensed. Keep dependencies minimal;
the only allowed third-party dependency is `modernc.org/sqlite` (pure Go, no CGO).

## Goal
A proxy with two listeners: **live** on `127.0.0.1:8787` and **debug** on `127.0.0.1:8790`
(debug is enabled by default). The live listener accepts OpenAI-style requests, anonymizes sensitive values,
forwards to a configurable upstream, and restores the original values in the response.

## Tasks (do in order, one commit each)
1. **Config**: `internal/config` reads env vars `HYSHYS_ADDR`, `HYSHYS_UPSTREAM`, `HYSHYS_DB` (see `.env.example`).
2. **Rules engine** (`internal/rules`): built-in regex detectors for email, phone, IPv4. Each match gets a
   placeholder like `<EMAIL_1>`. Unit tests with table-driven cases.
3. **Session mapping** (`internal/session`): in-memory store, original <-> placeholder, per-session TTL
   (default 30 min), same original value always maps to the same placeholder within a session.
   Reverse substitution function with tests.
4. **Handler** `POST /v1/chat/completions`: anonymize every `messages[].content`
   string, forward to `HYSHYS_UPSTREAM + /v1/chat/completions` using the client's `Authorization`
   header as-is (never store keys), deanonymize `choices[].message.content`, return the response.
   Return upstream errors unchanged. Streaming (`"stream": true`) is relayed as SSE with placeholders restored (see README, "Streaming"); it was a 501 in phase 1.
5. **`GET /v1/models`**: pass through to upstream.
6. **SQLite logging**: open `HYSHYS_DB`, apply `db/schema.sql` (embed it), write one row to `events`
   per request (client, model, hits, status, duration_ms). Never log prompt text or mappings.
7. **Windows build**: `go build -o bin/hyshys.exe ./cmd/hyshys` works; document in README.

8. **Debug listener** (`HYSHYS_DEBUG_ADDR`, default `127.0.0.1:8790`): same anonymization pipeline,
   but NEVER forwards upstream. Insert one `debug_events` row (original messages, cleaned messages,
   match list with rule and position) and reply with only `{"status":"ok"}`. Do not read, log or store
   the `Authorization` header or any other header.
9. **Retention**: delete `debug_events` older than `HYSHYS_DEBUG_RETENTION_HOURS` (default 24), checked hourly.

## Acceptance
- `go vet ./...` and `go test ./...` pass.
- Manual test against Ollama (`HYSHYS_UPSTREAM=http://localhost:11434`): a prompt containing an email
  address reaches the upstream with `<EMAIL_1>` and the reply shows the real email again.
- No API keys or prompt contents written to disk or logs, except prompt text in `debug_events`.
- A request to port 8790 never produces an outbound connection (test with an unreachable upstream).

## Client model
HysHys is client-agnostic. A client chooses the live or debug base URL itself; the proxy has no
special message handling. Client-side switching (for example in AgentDesk) is a separate project.

## Out of scope
Streaming, NER, admin UI, auth on the proxy itself.

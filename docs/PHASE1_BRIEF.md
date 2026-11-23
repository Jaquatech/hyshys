# Phase 1 Task Brief: Core Go Proxy (for Grok bot)

## Context
HysHys is a local-first privacy proxy for LLM APIs. Read `README.md` and `db/schema.sql` first.
Target: Windows, Go 1.22+, standard library preferred. MIT licensed. Keep dependencies minimal;
the only allowed third-party dependency is `modernc.org/sqlite` (pure Go, no CGO).

## Goal
A proxy on `127.0.0.1:8787` that accepts OpenAI-style requests, anonymizes sensitive values,
forwards to a configurable upstream, and restores the original values in the response.

## Tasks (do in order, one commit each)
1. **Config**: `internal/config` reads env vars `HYSHYS_ADDR`, `HYSHYS_UPSTREAM`, `HYSHYS_DB` (see `.env.example`).
2. **Rules engine** (`internal/rules`): built-in regex detectors for email, phone, IPv4. Each match gets a
   placeholder like `<EMAIL_1>`. Unit tests with table-driven cases.
3. **Session mapping** (`internal/session`): in-memory store, original <-> placeholder, per-session TTL
   (default 30 min), same original value always maps to the same placeholder within a session.
   Reverse substitution function with tests.
4. **Handler** `POST /v1/chat/completions` (non-streaming only): anonymize every `messages[].content`
   string, forward to `HYSHYS_UPSTREAM + /v1/chat/completions` using the client's `Authorization`
   header as-is (never store keys), deanonymize `choices[].message.content`, return the response.
   Return upstream errors unchanged. Reject `"stream": true` with a clear 501 JSON error for now.
5. **`GET /v1/models`**: pass through to upstream.
6. **SQLite logging**: open `HYSHYS_DB`, apply `db/schema.sql` (embed it), write one row to `events`
   per request (client, model, hits, status, duration_ms). Never log prompt text or mappings.
7. **Windows build**: `go build -o bin/hyshys.exe ./cmd/hyshys` works; document in README.

## Acceptance
- `go vet ./...` and `go test ./...` pass.
- Manual test against Ollama (`HYSHYS_UPSTREAM=http://localhost:11434`): a prompt containing an email
  address reaches the upstream with `<EMAIL_1>` and the reply shows the real email again.
- No API keys or prompt contents written to disk or logs.

## Out of scope
Streaming, NER, admin UI, auth on the proxy itself.

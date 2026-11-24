# HysHys

Local-first privacy proxy for LLM APIs. Anonymizes sensitive data in prompts
before they leave your machine and restores the original values in responses.

> *hys hys* (Finnish): hush-hush.

Status: early development (Phase 1, core proxy).

## Layout

| Path | What |
|------|------|
| `cmd/hyshys/` | Go proxy entry point (OpenAI-compatible `/v1/chat/completions`) |
| `internal/` | Go packages: rules engine, session mapping, upstream client |
| `ui/` | Node.js + TypeScript admin API (Fastify); React + Vite frontend added in Phase 2 |
| `db/schema.sql` | Shared SQLite schema (WAL mode) |
| `docs/` | Plan and task briefs |
| `scripts/` | Windows setup and dev helpers |

## Development (Windows)

1. Copy the example settings and point the upstream at your LLM server, for example Ollama:

   ```powershell
   Copy-Item .env.example .env
   # edit .env: HYSHYS_UPSTREAM=http://localhost:11434
   ```

2. Start the proxy (live `:8787`, debug `:8790`):

   ```powershell
   go run ./cmd/hyshys
   ```

3. In a second terminal, send a chat request that contains an email address.

   Live (port 8787) forwards upstream. If the model repeats the address, the reply shows the real email, not a placeholder such as `<EMAIL_1>`:

   ```powershell
   curl.exe http://127.0.0.1:8787/v1/chat/completions -H "Content-Type: application/json" -d '{\"model\":\"llama3.2\",\"messages\":[{\"role\":\"user\",\"content\":\"Mail jan@example.fi\"}]}'
   ```

   Debug (port 8790) only records the anonymized payload; it replies `{"status":"ok"}`:

   ```powershell
   curl.exe http://127.0.0.1:8790/v1/chat/completions -H "Content-Type: application/json" -d '{\"model\":\"llama3.2\",\"messages\":[{\"role\":\"user\",\"content\":\"Mail jan@example.fi\"}]}'
   ```

   Add an `Authorization` header to both if your upstream needs one. The debug payload is the cleaned messages
   without the placeholder hint; the hint is added only on the live path.

4. Build a binary:

   ```powershell
   go build -o bin/hyshys.exe ./cmd/hyshys
   ```

Settings come from `HYSHYS_*` environment variables, or from `.env` when a variable is not set: `HYSHYS_ADDR`,
`HYSHYS_DEBUG_ADDR`, `HYSHYS_UPSTREAM` (default `https://api.openai.com`), `HYSHYS_DB` (default `hyshys.db`),
`HYSHYS_DEBUG_RETENTION_HOURS` (default `24`), `HYSHYS_PLACEHOLDER_HINT` (`on` or `off`, default `on`). With the hint on,
the live listener adds a system message that tells the model to keep placeholders such as `<EMAIL_1>` intact when it
replaced something in the request; a client can switch it off per request with the header `X-HysHys-Hint: off`.
`HYSHYS_CLIENT_KEYS` maps proxy keys to client names (`key=client`, comma-separated); a request whose Bearer token matches
a key is named by it, which lets tools that cannot send `X-HysHys-Client` be identified. `HYSHYS_UPSTREAM_KEY` is the key
sent upstream in place of such a proxy key; without it no Authorization is sent.

Detection rules are stored in the database and edited there (through the admin API). The proxy reloads them
about every second, so a change applies without a restart. Rules that fail to build are logged by name and skipped.

## License

MIT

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

The Log page of the admin UI (`/log`) shows what the proxy is doing: a bar chart of requests by status over a chosen time range (1 h to 30 d, or custom), and the events newest first, updating about once a second, with status chips, a text search, and a side panel with the duration, hits and the reason for each failure. It shows metadata only, never prompt text or keys.

### Rule sets

Each client can be cleaned with its own set of rules. A client with no assignment uses the set `default`, which always
holds every rule, so behaviour is unchanged until a client is assigned to another set. Sets and assignments are made in
SQL for now (no admin UI yet). Each set keeps the usual rule priority; a set only filters which rules run.

| Table | Columns | Meaning |
|---|---|---|
| `rule_sets` | `id`, `name` (unique), `all_rules` (1 = every rule, memberships ignored) | A named set of rules. `default` has `all_rules = 1`. |
| `rule_set_rules` | `rule_set_id`, `rule_id` | Members of a set. Deleting a rule or a set removes its rows. |
| `client_rule_sets` | `client` (primary key), `rule_set_id` | The set used for a client name (exact, case-sensitive). |

Example: a set `secrets-only` with the password and secret rule, used by the client `agentdesk`:

```sql
INSERT INTO rule_sets(name) VALUES ('secrets-only');
INSERT INTO rule_set_rules(rule_set_id, rule_id)
  SELECT s.id, r.id FROM rule_sets s, rules r
  WHERE s.name = 'secrets-only' AND r.kind = 'builtin' AND r.pattern = 'secret_assign';
INSERT INTO client_rule_sets(client, rule_set_id)
  SELECT 'agentdesk', id FROM rule_sets WHERE name = 'secrets-only';
```

## License

MIT

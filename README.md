# HysHys

Local-first privacy proxy for LLM APIs. Anonymizes sensitive data in prompts
before they leave your machine and restores the original values in responses.

> *hys hys* (Finnish): hush-hush.

Status: 0.8.0. The proxy (including streaming, database-backed Model routing, and Shadow mode), the admin UI (4-step Profile wizard, Coverage matrix, Explain panel, and DPO report), client keys, and admin sign-in are in place. Request formats are OpenAI-style chat completions, Anthropic Messages (`/v1/messages`, streaming too), and native Ollama chat (`/api/chat`, NDJSON streaming and non-streaming); see "Supported request formats". Detection of names is off until enabled.

Quick links: **[HysHys + Nordveil demo](docs/DEMO.md)** · **[Importable demo config](docs/demo-config.json)** · **[Sizing guide](docs/SIZING.md)** · **[Use cases](docs/USE-CASES.md)**

## Layout

| Path | What |
|------|------|
| `cmd/hyshys/` | Go proxy entry point (OpenAI-compatible `/v1/chat/completions`) |
| `internal/` | Go packages: rules engine, session mapping, upstream client |
| `ui/` | Admin API (Node.js + TypeScript, Fastify) and the web UI (React + Vite, in `ui/web/`) |
| `db/schema.sql` | Shared SQLite schema (WAL mode) |
| `docs/` | Model tests, performance, UI design and task briefs |
| `scripts/` | Windows setup and dev helpers |

## Install with Docker (macOS, Windows)

Needs Docker Desktop (on a Mac with Apple Silicon, the Apple Silicon version) and Git.

```sh
git clone https://github.com/Jaquatech/hyshys.git
cd hyshys
docker compose up -d --build
```

Open http://localhost:6110 and create your admin user. The database starts empty, so set up rules, rule sets, client
keys and relay routes there.

| Port | What |
|------|------|
| 6110 | Admin UI |
| 6111 | LLM proxy (live) |
| 6112 | Relay |
| 6113 | Debug |

The ports are reachable from this computer only.

**LLM server.** The default is `https://api.openai.com`. For Ollama running on the same computer:

```sh
HYSHYS_UPSTREAM=http://host.docker.internal:11434 docker compose up -d
```

On Windows, set `HYSHYS_UPSTREAM` in `.env` or with `$env:HYSHYS_UPSTREAM` before the command. Inside a container,
`localhost` is the container itself, so use `host.docker.internal`. To keep the setting on a Mac, put the same
`HYSHYS_UPSTREAM=...` line in a `.env` file in the repository folder.

**Relay to another service on the same computer** (for example Nordveil on port 6101): use the target
`http://host.docker.internal:6101/v1/ingest/<api-name>` and send messages to `http://localhost:6112/r/<route-id>`.
The Relay routes page shows port 8792 in its examples; with Docker use 6112.

**Update, logs, stop:**

```sh
git pull
docker compose up -d --build
docker compose logs -f
docker compose down
```

`docker compose down` keeps the database. Adding `-v` deletes it.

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
   $body = @{ model = 'llama3.2'; messages = @(@{ role = 'user'; content = 'Mail jan@example.fi' }) } | ConvertTo-Json -Depth 5
   Invoke-RestMethod -Uri http://127.0.0.1:8787/v1/chat/completions -Method Post -ContentType 'application/json' -Body $body
   ```

   Debug (port 8790) only records the anonymized payload; it replies `{"status":"ok"}`. Send a proxy key from the Clients
   page (or `HYSHYS_CLIENT_KEYS`) as the Bearer token to name the client:

   ```powershell
   $body = @{ model = 'llama3.2'; messages = @(@{ role = 'user'; content = 'Mail jan@example.fi' }) } | ConvertTo-Json -Depth 5
   Invoke-RestMethod -Uri http://127.0.0.1:8790/v1/chat/completions -Method Post -ContentType 'application/json' -Body $body -Headers @{ Authorization = 'Bearer hh_example_not_a_real_key' }
   ```

   Add an `Authorization` header to the live example too if your upstream needs one. The debug payload is the cleaned messages
   without the placeholder hint; the hint is added only on the live path.

   Streaming (`"stream": true`) works on the live listener. The request is cleaned the same way and the reply is relayed
   event by event, with placeholders restored, even when one is split across events. To do that the proxy holds back
   only the end of the text while it could still become a placeholder (for example `<EMA`), so a short delay is possible
   there; text such as `a < b` is not held. Held text is written as a last event before `[DONE]`. On `/v1/messages` (Anthropic events) the held text of a block is written as an extra `content_block_delta` before that block's `content_block_stop`, or before `message_stop` or `error` when the stream ends without one. A stream has no total
   time limit; the proxy gives up after 5 minutes without any bytes from the upstream. The debug listener answers a
   streamed request with `{"status":"ok"}`, as it does for any other.

4. Build a binary:

   ```powershell
   go build -o bin/hyshys.exe ./cmd/hyshys
   ```

5. The first log line shows the running version and commit, for example
   `hyshys 0.5.7 (commit 3633b78, 2026-11-30T11:35:13Z)`, and `/version` returns the same. The commit comes from the
   Go build info; with plain `go run` there is none, so the proxy reads `HEAD` of the source checkout (the folder with
   `go.mod` and `.git`, found from the working directory upwards; the commit time is then left out). It is read once at
   start, so a later `git pull` does not change it until you restart. To get time and `modified` too, use the
   script (from any folder), which runs `go run -buildvcs=true ./cmd/hyshys` from the repository root and passes extra
   arguments on:

   ```powershell
   .\scripts\run-proxy.ps1
   ```

   Or run the command yourself: `go run -buildvcs=true ./cmd/hyshys`. A built binary has the same information.

Settings come from `HYSHYS_*` environment variables, or from `.env` when a variable is not set: `HYSHYS_ADDR`,
`HYSHYS_DEBUG_ADDR`, `HYSHYS_UPSTREAM` (default `https://api.openai.com`), `HYSHYS_DB` (default `hyshys.db`),
`HYSHYS_DEBUG_RETENTION_HOURS` (default `24`), `HYSHYS_EVENT_RETENTION_DAYS` (default `90`: events and their rule
hits older than this are deleted, checked hourly, together with sessions no event refers to and expired admin sign-in
sessions), `HYSHYS_PLACEHOLDER_FORMAT` (default `<{LABEL}_{N}>`; must contain `{LABEL}` and `{N}`, at most 40 characters, no
whitespace, and must end with a character after `{N}`, so `[[{LABEL}_{N}]]` is fine and `{LABEL}_{N}` is rejected at
startup), `HYSHYS_PLACEHOLDER_HINT` (`on` or `off`, default `on`). With the hint on,
the live listener adds a system message that tells the model to keep placeholders such as `<EMAIL_1>` intact when it
replaced something in the request; a client can switch it off per request with the header `X-HysHys-Hint: off`.
`HYSHYS_ON_RULE_ERROR` (`warn` or `block`, default `warn`): see "Failure modes" below.
`HYSHYS_PACK_DIR` (optional): a folder of rule pack files (`*.json`). A pack there replaces the embedded pack with the
same pack id, other packs are added; a file that does not load stops the start with an error that names it. The packs
(embedded and from this folder) are installed as rules at start. **Pack rules start switched off**, so an update masks
nothing new: switch a pack rule on on the Rules page to use it in the `default` set, or tick it in a rule set to use it
there (it works in that set whether or not it is on). Details in `docs/PACKS.md`.
`HYSHYS_CLIENT_KEYS` maps proxy keys to client names (`key=client`, comma-separated); a request whose Bearer token matches
a key is named by it, which lets tools that cannot send `X-HysHys-Client` be identified. `HYSHYS_UPSTREAM_KEY` is the key
sent upstream in place of such a proxy key; without it no Authorization is sent.
`HYSHYS_ALLOWED_HOSTS` (comma-separated host names, no wildcards) lists extra `Host` names the listeners and the admin API
accept besides `localhost`, `127.0.0.1` and `::1` (and a specific IP in `HYSHYS_ADDR`); other hosts get `421`. This stops DNS
rebinding, where a web page on another domain that resolves to 127.0.0.1 would otherwise reach HysHys. The admin API also
refuses state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) whose `Origin` is not one of these hosts, or that
the browser marks `Sec-Fetch-Site: cross-site`, with `403`.

Detection rules are stored in the database and edited there (through the admin API). The proxy reloads them
about every second, so a change applies without a restart. Rules that fail to build are logged by name and skipped.

The Rules page lists the rules by group: People and contact, Network, Secrets, Money, Company and Your rules (by the
rule's label; a pack rule with an unlisted label by its category). Rules have short list names (`Email`, `Payment card`,
`VAT (FI)`); a pack rule's detail pane also shows the full title and the spec id. A Country select (the countries present,
`EU` for the EU-wide pack rules; the built-in HETU and Y-tunnus rules count as FI), a Group select, the chips (All, Active,
Custom, Built-in, Packs, Post, Off; Post shows the rules that run after the pre rules, marked with a "Post" badge; a
custom rule's stage is chosen in its editor) and the search (name, title, spec id, label, pattern, country code) combine. Active is the
rows that say On or In sets; Off is the rows that say Off or Retired. Inside a group the rows are sorted by name (display
only; matching priority is unchanged). A built-in rule that has a pack twin (the pack rule with the same list name, today
the Finnish HETU and Y-tunnus) shows the pack id as its badge, is listed under Packs and found by the twin's spec id; the
twin row itself is hidden unless it is switched on or a rule set other than `default` includes it. Group headings
fold and unfold, and the browser remembers which are folded; a search or filter shows its matches inside folded groups.
Each row says **On**, **In sets** (a pack rule that is off but belongs to a rule set other than `default`), **Off** or
**Retired**; the switch is in the detail pane of the selected rule, and the bulk bar enables or disables checked rules.
The Rule sets page has the same groups, selects, search and folding; filtering or folding never changes what a save sends.

The built-in "Password / secret assignment" rule (`secret_assign`) finds `password=...` and `password: ...`, and also the
JSON and dict forms (`{"password":"..."}`, `{'password': '...'}`, and the same inside tool call arguments), with
prefixed key names such as `client_secret`, `db_password` and `x-api-key`. Only the value is replaced.

Two built-in rules find names with word lists and patterns, and are **off until you enable them** on the Rules page:

- `name` (label `NAME`): a Finnish or English first name from an embedded list followed by one or two capitalised words
  (`Matti Meikäläinen`, `Anna-Liisa Virtanen`), or a title (Mr, Mrs, Ms, Dr, Prof, Herra, Rouva, Tohtori) followed by a
  capitalised word (`Dr Smith`). A first name alone is not a match, and case must match.
- `org` (label `ORG`): one to four capitalised words followed by a legal-form suffix such as Oy, Ab, Ltd, Inc or GmbH
  (`Softico Oy`, `Acme Holdings Ltd`). The match includes the suffix.

Two built-in **post** rules find secrets in formats no pattern rule knows. A random string needs many tokens for its
length, so a string of 12 or more characters (`A-Za-z0-9+/_-.`) with fewer than 2 characters per token under the
`o200k_base` tokenizer (embedded vocabulary, no network) is flagged as `SECRET`. Both are **off until you enable them**:

- `secret_unknown` ("Unknown secret (key word)", strict): also needs a key word (key, secret, token, password, bearer,
  and their Finnish, German, French, Spanish, Italian, Dutch, Polish, Swedish, Portuguese, Czech and Hungarian
  counterparts; the list is `internal/rules/data/secret_cues.txt`) within 40 bytes before the string.
- `secret_unknown_any` ("Unknown secret (any)", loose): no key word needed, so it flags more, and more wrongly.

Both skip a UUID, a placeholder such as `<EMAIL_1>`, anything an earlier rule already matched (a key found by `api_key`
is not examined again) and the allow list, and a 40 or 64 character hex string (a git SHA, a SHA-256) unless a key word
stands right before it. Both also flag base64 of at least 16 bytes that decodes to mostly readable text. Only the string
itself is replaced. Known limits: weak passwords (`Summer2024`) and names are not found, a hash next to the word `key`
is flagged, and the loose rule flags any random-looking string, such as an identifier or a long token in a log line.

Deny list: a `keyword` rule may hold many phrases, one per line (tick "Keep as one rule" in the New rule form, so a
customer list can be pasted). Each phrase matches case-insensitively on word boundaries.

Allow list: the Rules page has a card (admins only) with one entry per line. A match whose whole text equals an entry
(case-insensitive) is not replaced, for every rule. It is stored as the `allowlist` setting (a JSON array) and served at
`GET`/`PUT /api/settings/allowlist` (viewers may read, admins write); the proxy applies a change within about a second.

The Traffic page of the admin UI (`/traffic`) shows what the proxy is doing: a bar chart of requests by status over a chosen time range (1 h to 30 d, or custom), and the events newest first, updating about once a second, with status chips, a text search, and a side panel with the duration, hits and the reason for each failure. It shows metadata only, never prompt text or keys. Events are written by a background writer, so a request appears a moment after its reply; on a normal shutdown all queued events are written first, but a killed process (`kill -9`, power loss) can lose the events still queued.

### Supported request formats

- OpenAI-style chat completions: `POST /v1/chat/completions` on the live and debug listeners (streaming works on the live listener, see above).
- Anthropic Messages: `POST /v1/messages` on the live and debug listeners (streaming works on the live listener).
  - Cleaned: the top-level `system` (text or text blocks), `text` blocks in `messages`, every string value in the
    `input` of `tool_use` blocks, the content of `tool_result` blocks (a string or its text blocks), and
    `metadata.user_id`. Other blocks, such as `thinking` and images, are kept as they are. The placeholder hint goes into `system`.
  - Restored in the reply: `text` blocks and the `input` of `tool_use` blocks. `thinking` blocks are kept.
  - The client's proxy key goes in `x-api-key`. `anthropic-version` and `anthropic-beta` are forwarded upstream. A matched
    proxy key is never sent upstream; `HYSHYS_UPSTREAM_KEY`, if set, goes out as `x-api-key`.
  - `"stream": true` is forwarded and the reply relayed as it arrives, with placeholders restored in `text` blocks and
    in `tool_use` input. `thinking` blocks, signatures, citations, `server_tool_use` and unknown blocks and events pass
    through unchanged. An `error` event in a 200 stream reaches the client unchanged and is logged as `upstream_5xx`.
  - Errors use the Anthropic shape: `{"type":"error","error":{"type":...,"message":...}}`.
- Native Ollama chat: `POST /api/chat` on the live and debug listeners, and `GET /api/tags` on the live listener.
  - Cleaned: each message's `content` string and `tool_calls[].function.arguments` (JSON object/array string values without touching keys, or string-encoded JSON/text). `thinking` and `images` stay untouched. The placeholder hint is prepended as a system message (or appended to an existing leading system message).
  - Restored in the reply: `message.content` and `message.tool_calls[].function.arguments`. `message.thinking` is left untouched.
  - Streaming defaults to on when `"stream"` is omitted (`application/x-ndjson`); explicit `"stream": false` returns a single JSON object. Held placeholder prefixes flush on `"done": true`, before an error line, or at EOF. An in-stream `{"error":"..."}` object passes through and is logged as `upstream_5xx`.
  - Errors use Ollama's shape: `{"error":"..."}`. `GET /api/tags` requires a valid proxy key when "Require API key" is on.

### Rule stages

Every rule has a stage: `pre` (the default) or `post`. The pre rules run first, in priority order, and an earlier rule
wins an overlap. Then the post rules run one after another; each one sees the matches accepted so far, and a post rule
never replaces a pre match, whatever its place in the list. A post candidate still goes through the rule's checks, the
allow list and the overlap check. No rule is post yet; the stage is the base for later rules that need the pre matches.

### Rule sets

A rule set decides which rules clean a client's prompts; clients are matched by their exact name. The set named `default`
holds every rule and is used by any client without an assignment, so nothing changes until a client is assigned to
another set. Sets are managed on the Rule sets page of the admin UI (`/rule-sets`): create a set, tick its rules, add its
clients, and see which set each known client is on. Assigning a client that is on another set moves it, and deleting a
set sends its clients back to `default`. A set only filters which rules run (priority stays global), disabled rules are
in no set, and the proxy picks up changes within about a second. Once a client has at least one active proxy key (see
"API keys"), its name cannot be claimed with the `X-HysHys-Client` header alone: a request that names it without its key
is treated as unnamed, so it gets the `default` set and the anonymous session, and its event has an empty client. The
request is not refused.

### API keys

A client can send a proxy key as its Bearer token instead of `X-HysHys-Client`. Keys live in the `client_keys` table:

| Column | Meaning |
|---|---|
| `client` | Client name: 1 to 64 of `a-z A-Z 0-9 . _ -` |
| `label` | Free text for people (may be empty) |
| `key_hash` | Lowercase hex SHA-256 of the full key (unique) |
| `key_prefix` | First 8 characters of the key, for display only |
| `created_at`, `last_used_at`, `revoked_at` | Timestamps; `last_used_at` is written by the proxy at most once a minute per key |

The full key is never stored. The proxy hashes the Bearer token and looks the hash up; a revoked key (`revoked_at` set)
never matches. A key added or revoked in the database takes effect within about a second, without a restart.

A client name that has keys (an active database key, or an entry in `HYSHYS_CLIENT_KEYS`) is only usable with a key.
Sending `X-HysHys-Client: <name>` without that key makes the request unnamed (`default` rule set, empty client in the
event); it is not refused. When the client's last active key is revoked, the header works again. Clients without any
key are unchanged.

Keys are normally managed on the Clients page of the admin UI (`/clients`). Creating a key shows the full key once, with
a Copy button; copy it then, because HysHys keeps only its hash and cannot show it again. Revoking asks for confirmation,
sets `revoked_at` and keeps the row in the list; a revoked key cannot be restored. A client that has only
`HYSHYS_CLIENT_KEYS` or a rule set assignment appears on that page too, without a key. The environment variable is the
fallback and keeps working alongside the database keys.

To add a key by hand, compute the SHA-256 hex of the key text and insert only that hash; the key itself stays with the
client. SQLite has no hash function, so the hash is a literal:

```sql
INSERT INTO client_keys(client, label, key_hash, key_prefix)
VALUES ('agentdesk', 'laptop', '<64 lowercase hex characters>', '<first 8 characters of the key>');
```

To get the hash in Git Bash: `printf '%s' "$KEY" | sha256sum` (take the first field). Use `printf`, not `echo`, so no
newline is hashed. Keep the key out of shared files and shell history.

`HYSHYS_CLIENT_KEYS` keeps working as the fallback: its keys are checked after the database. When a key is in both,
the database wins. `HYSHYS_UPSTREAM_KEY` is sent upstream for keys of either kind.

Placeholder maps are separate per client: the same `X-HysHys-Session` value from two clients gives two sessions, so
one client never gets another client's original values restored into its reply. The separation is only reliable for
clients identified by a proxy key. A client named only by the `X-HysHys-Client` header can be impersonated by anyone
who can reach the proxy, unless "Require API key" is on.

Sessions are kept between requests only when the request has an `X-HysHys-Session` header (kept 30 minutes). Without a
usable header (missing, blank or too long) a request gets a throw-away placeholder map that serves its own scrubbing and
its own reply and is dropped afterwards, so separate conversations behind one address never mix. A chat request carries
its whole history, so this is enough for normal use. A client that stored a reply with an unrestored placeholder needs
the header to have it restored later.

#### Require API key

The Clients page has a "Require API key" switch, stored in the `settings` table as `require_api_key` (`1` on, `0` off;
no row means off). It is off by default, so nothing changes until it is turned on. When it is on, the live and debug
listeners accept a chat request, and the live listener a model list request (`/v1/chat/completions`, `/v1/models`),
only when its Bearer token is a valid, active key (a database key or a `HYSHYS_CLIENT_KEYS` key). Any other such
request is refused with HTTP 401, the body
`{"error":{"message":"a valid API key is required","type":"authentication_error"}}` and a `WWW-Authenticate: Bearer`
header. That covers a missing key, a wrong or revoked key, and a request that only sends `X-HysHys-Client`. Nothing is
forwarded and the request body is not read. The refusal is logged as a `rejected` event with the reason
`api key required` and no client name. `/healthz` and `/version` stay open and need no key.

Turning the switch on asks for confirmation and shows the number of active database keys; with 0 keys every client is
locked out unless its keys come from `HYSHYS_CLIENT_KEYS`. The change takes effect within about a second, without a
restart. To turn it on by hand: `UPDATE settings SET value = '1' WHERE key = 'require_api_key';` (and `'0'` to turn it off).

### Admin sign-in

The admin API (`/api/*`) signs people in with a username and password. Sign-in is enforced only once at least one
user exists; until then the API is open, as before.

- **First user:** `POST /api/auth/setup` with `{"username", "password"}`. It
  creates an admin, signs that browser in and turns sign-in on. A second setup answers 409.
- **Roles:** `admin` may do everything. `viewer` may read (GET) and sign out or change its own password; every other
  request gets 403. The user list (`/api/users`) is admin only.
- **Accounts:** usernames are 1 to 64 of `a-z A-Z 0-9 . _ - @` (not case sensitive). Passwords are 10 to 200
  characters, stored as scrypt hashes. The last active admin can not be demoted, disabled or deleted, and nobody
  disables or deletes their own account.
- **Sessions:** a random token in the cookie `hh_session` (`HttpOnly; SameSite=Strict; Path=/`, 7 days, `Secure` over
  https or with `X-Forwarded-Proto: https`). Only its SHA-256 is stored. Changing a password or disabling an account
  ends that user's other sessions (a password change keeps the current one). Writes with a cookie need the header
  `X-Requested-With: hyshys`.
- **Failed sign-ins:** five failures for one username within 10 minutes lock that name for 60 seconds (429), also for
  the right password. The count is kept in memory, so a restart clears it.
- **Recovery:** if the last admin password is lost, stop the admin API and run `DELETE FROM users;` in `hyshys.db`
  (for example with `sqlite3 hyshys.db`). Sign-in is then off again and the API is open; create a new first user with
  setup.

## Relay routes (admin API)

Relay mode passes ordinary JSON APIs through HysHys (see "Relay mode (pass-through)" below). A route says under which id it is reachable, to which fixed target URL the cleaned body goes, which
rule set cleans it and whether a client key is required. Writes need an admin (viewers read only).

| Method and path | Behaviour |
|---|---|
| `GET /api/relay-routes` | All routes ordered by name, with `rule_set_name` and `requests_24h` (relay events of the last 24 hours). |
| `POST /api/relay-routes` | Creates a route (`id`, `name`, `target_url` required). 201; 409 `route id already exists`. |
| `PUT /api/relay-routes/:id` | Changes any field except `id`. 404 when unknown. |
| `DELETE /api/relay-routes/:id` | Deletes the route (events keep their `route_id`). 204; 404 when unknown. |

Fields: `id` (1 to 40 of a-z 0-9 `-`, starts with a letter or digit), `name` (1 to 80 characters), `target_url`
(http or https, no user info, query or fragment; a trailing `/` is removed; private and local addresses are
allowed), `methods` (list from GET, POST, PUT, PATCH, DELETE; default POST, PUT, PATCH), `rule_set_id` (null = the
default set), `require_key`, `dry_run` (default false), `enabled` (default true), `max_body_kb` (1 to 10240,
default 1024), `timeout_s` (1 to 300, default 30), `use_client_set` (boolean, default false; see below). Deleting a rule set sets `rule_set_id` to null on its routes.

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8788/api/relay-routes `
  -Headers @{ "X-Requested-With" = "hyshys" } -ContentType "application/json" `
  -Body '{"id":"crm","name":"CRM","target_url":"https://crm.example.com/api","methods":["POST","PUT"]}'
```

## Relay mode (pass-through)

The relay is a third listener (default `127.0.0.1:8792`, `HYSHYS_RELAY_ADDR`; the value `off` turns it off). A
client sends a JSON message to `http://127.0.0.1:8792/r/<route-id>/<rest>`. HysHys replaces every personal value in
the body with a placeholder, using the rules of the route's rule set, and forwards the result to the route's target
URL (`<target>/<rest>?<query>`, same method). The answer of the target comes back unchanged. Nothing is restored: the
target only ever sees placeholders. Routes are managed with the admin API above (a change applies within about a
second). Only strings and numbers in the JSON are cleaned; keys, spacing and everything else stay as sent. The
name of the field counts as context, so `"imei": 490154203237518` is cleaned and `"serial": 490154203237518` is
not (when the IMEI rule needs a keyword). A number is replaced only when a rule matches all of it.

Headers: the client's own headers go through untouched (`Authorization`, `X-Api-Key`, cookies ...), except hop-by-hop
headers, `Host`, `Content-Length`, `Accept-Encoding` and every `X-HysHys-*` header. A HysHys key is sent in
`X-HysHys-Key` (never in `Authorization`, which belongs to the target); it names the client in the event. A route
with `require_key` refuses requests without a valid key; a bad key on another route is ignored. A route with
`dry_run` forwards nothing: it answers `{"status":"dry_run","hits":N}` and stores the original and the cleaned body
in the Inspector (table `debug_events`).

A route with `use_client_set` ("Use the caller's rule set" in the dialog) follows the caller, as AI mode does: when
the request carries a valid `X-HysHys-Key` whose client has an assigned rule set (Rule sets page) that still
exists, that set cleans the body. Without a key, for a client without a set, or when the set is gone, the route's own
rule set is used. The event's `rule_set` is the name of the set that was applied. One route can then serve several
callers with different protection.

| Status | `error.type` | When |
|---|---|---|
| 404 | `not_found` | Unknown or disabled route |
| 405 | `method_not_allowed` | Method not on the route (`Allow` lists the methods) |
| 401 | `authentication_error` | `require_key` and no valid `X-HysHys-Key` (`HysHys key required`) |
| 415 | `unsupported_media_type` | Body is not `application/json` or `+json` |
| 413 | `payload_too_large` | Body over the route's `max_body_kb` |
| 422 | `invalid_json` | Not valid JSON, trailing data or nesting deeper than 64 (never forwarded) |
| 503 | `rules_error` | Rule build errors with `HYSHYS_ON_RULE_ERROR=block` |
| 502 / 504 | `upstream_unreachable` / `upstream_timeout` | The target did not answer (timeout is the route's `timeout_s`) |

A refusal is logged as an event with error `rejected`; nothing is forwarded. Relay events have mode `relay`, the
route id (shown as the model in Traffic), the client, hit counts per rule and no body or header. Redirects of the
target are returned to the client, not followed. XML, form and plain text bodies are not supported yet (415).

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8792/r/crm/v1/contacts `
  -Headers @{ "Authorization" = "Bearer my-crm-token"; "X-HysHys-Key" = "hh_..." } `
  -ContentType "application/json" `
  -Body '{"email":"anna@example.fi","iban":"FI2112345600000785","note":"hello"}'
# the target receives {"email":"<EMAIL_1>","iban":"<IBAN_1>","note":"hello"}
```

## Configuration export and import
An admin can export the customized configuration (rules, rule sets, client assignments, relay routes, allow list, test lab cases) as JSON and import it into another HysHys. No keys, users or events are exported. Details in `docs/CONFIG-TRANSFER.md`.

## Failure modes

A saved rule can pass the admin API's pattern check and still fail to compile in the proxy (the check is a heuristic,
not RE2). The proxy then skips that rule and `GET /rules/status` lists the error. With `HYSHYS_ON_RULE_ERROR=warn`
(default) prompts are forwarded without the broken rule. With `HYSHYS_ON_RULE_ERROR=block` the live listener answers
chat requests with `503` (`{"error":{"type":"rules_error"}}`, event `rejected` / `rule build error`) and forwards
nothing until the rule is fixed. The program still starts, and the debug listener, the tester and `GET /v1/models` keep
working so the rule can be repaired.

## License

MIT

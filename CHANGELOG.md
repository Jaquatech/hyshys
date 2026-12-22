# Changelog

All notable changes to HysHys are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Every task that changes behaviour adds a line under `[Unreleased]`.

## [Unreleased]

### Security
- Model routing **Test connection** (`POST /api/upstreams/test`): a saved, encrypted upstream API key is now only sent to the Base URL it was saved for. Previously a caller with admin API access could pass `upstream_id` with a different `base_url` and receive the decrypted key at a server they control. The probe also no longer follows redirects (so credentials are never forwarded to another host) and ignores model-list replies over 2 MB.
- Go toolchain 1.23 → **1.27.5** (`go.mod`, CI via `go-version-file`, Docker `golang:1.27.5-alpine`), fixing standard-library advisories GO-2026-7052, GO-2026-7051, GO-2026-7049, GO-2026-7039, GO-2026-7038 and GO-2026-7037 (`govulncheck`: no vulnerabilities found). Proxy runtime image `alpine:3.22` → `alpine:3.24`.
- npm: `jsdom` 25 → 31 in `ui/web` (test-only) to clear the high-severity `parse5` advisory GHSA-wp8c-jm64-5g84, and `minimatch` patched in `ui` (GHSA-3924-r96c-gp9w). `npm audit` now reports 0 vulnerabilities in both packages.

### Changed
- Docs: added [`docs/PLANNED-UPGRADES.md`](docs/PLANNED-UPGRADES.md) listing the deliberately deferred major-version upgrades (React 19, Vite 8, TypeScript 7, lucide-react 1.x, react-markdown 10, @fastify/static 11) and the optional landing page HSTS header.
- Dependency updates: `modernc.org/sqlite` 1.34.5 → 1.64.0, `github.com/tiktoken-go/tokenizer` 0.7.0 → 0.10.0, `golang.org/x/sys` 0.22.0 → 0.51.0 and other indirect Go modules; in-range npm patch updates (`fastify` 5.12.10, Radix UI, `react-router-dom` 7.18.8, `tailwind-merge`, `geist`).

### Added
- Model routing **New upstream** dialog: adds a **Provider type** selector (`Ollama (local or cloud)`, `Anthropic API`, `OpenAI-compatible`, `Local GPU server (vLLM / LM Studio)`) that pre-fills default Base URLs and Ollama quick-fill chips (`Docker host :11434`, `Localhost :11434`, `Ollama Cloud`), a **Test connection** button backed by `POST /api/upstreams/test` (probes `/api/tags` or `/v1/models` with an 8 s timeout and returns discovered models), and an optional initial model route picker. Both Go (`internal/ruleset/upstreams.go`) and Node (`ui/src/routes/model-routing.ts`) now strip trailing `/v1` segments from upstream Base URLs.
- Playground **Samples…** picker: replaces the single **Load sample** button with a dialog offering 6 curated fictional built-in samples plus user-managed custom samples stored in `localStorage` (`hyshys:playground-samples`).
- Traffic **What happened & what to check** panel: explains Relay, AI, queue, credential, schema, timeout, and unreachable failures in plain language with quick links to the relevant page.
- Coverage matrix: adds a **Universal & EU-wide baseline** card strip above the matrix (Contact & people, Banking & payment, Secrets & credentials, Network & telecom, Company & trade), counts active built-in twins (`fi.hetu`/`fi.ytunnus`), defaults to **Full country packs** with a toggle to **All EU VAT countries**, and shows clickable `EU / Built-in` pills for inherited categories instead of blank dashes.
- Test lab: adds **Suggest all**, smart parameter suggestions (`prefix` for `sequence`, `decimals` for `decimal`), fixed-width green button confirmation (`Applied` / `Matched`) on **Suggest** without shifting the row, and a prominent callout explaining that tokens are held in memory separately per Relay route and never saved.

### Fixed
- Overview: the **Requests over time** chart no longer renders duplicate axis labels (and React key warnings) when the window has exactly two bars.
- Docker UI image: includes `LICENSE`, `go.mod`, `ui/package-lock.json`, and `ui/web/package-lock.json` in the `ui` container so **Docs → System information** lists third-party npm packages, Go modules, and the licence summary.
- Test lab: prevents the **Duplicate** and **Delete** icon buttons in the saved cases list from overflowing under the right-hand card when route names are long.
- Overview: preserves the selected `?w=` time window as `?range=` on **Needs attention** failing-client links and **Open traffic**, and shows **Show the last 30 d** in the Traffic empty-with-filters banner.
- Rules: widens the status column and adds tooltips for `In sets`, `On`, `Off`, and `Retired`, and displays an amber `Active in N set(s) (off in default)` badge listing the active rule sets in the rule editor.
- Traffic: fixes the empty-matches message for `rejected` events to say `"Refused before forwarding. Nothing was sent upstream."` instead of claiming the prompt went out unchanged.

## [0.8.0] - 2026-12-22

### Added
- Nordveil demo alignment and docs: adds [`docs/DEMO.md`](docs/DEMO.md), [`docs/demo-config.json`](docs/demo-config.json) (synced with `docs/demo/nordveil/hyshys-config.json`), [`docs/SIZING.md`](docs/SIZING.md), [`docs/USE-CASES.md`](docs/USE-CASES.md), and `scripts/dev-init.ps1` (generates `.env` with a random `HYSHYS_MASTER_KEY`). Aligns built-in Test lab templates (`Sales`, `Ticket`, `Mobile connection`) and demo Relay route IDs (`sales`, `tickets`, `mobile`) with Nordveil's public `docs/DEMO.md` and `docs/demo-config.json` Data Quality rules (`allowed`, `unique`, `notFuture`).
- Explain panel and DPO report (`eu07b`): adds the **Explain** panel in the Playground showing why each match was accepted (`T0` format/checksum, `T1` keyword + distance, `T2` field name) and listing `"Skipped: needs a keyword nearby"` candidates with 1-click actions to add a keyword to a custom rule or add the span to the allow list. Adds `GET /api/reports/dpo?from=&to=&format=json|csv|md` (metadata and counts only — never prompt text, debug payloads, or secret values) containing per-client/rule-set totals, hushed and shadow `would_hush` counts by category and country, retention settings, rule set configurations and latest `audit_log` changes, installed pack review status, coverage gaps, and mandatory `"Counts only: no prompt text is stored"` and `"Pseudonymisation, not anonymisation"` blocks, plus a **DPO report** download menu on Overview.
- Profile wizard and coverage matrix (`eu07a`): adds a **New from profile** 4-step dialog on the Rule sets page (Countries with EU/EEA/Other grouping and search, Data domains with the Health special-category warning, Sensitivity plain-words table and label mode, and Review with resolved categories, notices, Coverage matrix, live Playground preview on localized `sample_texts`, `"Skipped: needs a keyword nearby"` list, client assignment, and `"Shadow: reports only"` default). Adds the reusable `CoverageMatrix` component (mint/amber/muted accessible button cells) and a **Coverage** tab on Rule sets, plus a `Shadow: reports only` badge and **Switch to enforce…** (with confirmation) / **Switch to shadow** actions in the rule set column menu. Extends `POST /rules/test` with optional `sensitivity` and `label_mode` (`Set.SpecRuleAt`) for accurate draft previews.
- Shadow mode (`eu06`): adds per-rule-set `mode` (`enforce` | `shadow`, default `enforce`) and the emergency override `HYSHYS_SHADOW_ALL=1`. In shadow mode the live chat handlers (OpenAI, Anthropic, Ollama — streaming and non-streaming) and Relay listener evaluate rules and record metadata counts only (`events.shadow = 1`, `event_rules`, and `shadow_rejections` for per-rule `context_rejected` counts), forward the original request byte-for-byte unchanged without creating session placeholders or restoring replies, persist zero prompt text, and set `X-HysHys-Mode: shadow`. Turning a rule set from `shadow` to `enforce` in the admin API requires `confirm: true` and writes an `audit_log` entry (`rule_set.enforce`). Adds `shadow` filter/field on `GET /api/events`, splits `hushed` vs `would_hush` on `GET /api/stats` (`shadow_events_window`, `would_hush_total`, `would_hush_window`, `would_hush_by_label`, `would_hush_by_client`), adds `GET /api/shadow/summary?hours=` (per rule, per client, `context_rejected`, and top 10 rules), and shows **Shadow** badges on the Traffic and Overview pages.
- Admin API for packs, profiles, coverage, and audit (`eu05b`): adds `GET /api/packs`, `GET /api/packs/:pack` (with `sample_texts` and per-category/per-country counts), `POST /api/packs/import` (relayed to debug-only `POST /packs/import` which validates packs and runs strict test vectors before installing, refusing collisions and preserving imported packs across restarts), `GET /api/profiles/templates`, `GET /api/profiles`, `POST /api/profiles/resolve` (dry run), `POST /api/profiles`, `PUT /api/profiles/:id`, `POST /api/profiles/:id/apply` (`409` if hand-modified without `force: true`), `DELETE /api/profiles/:id` (keeps rule set), `GET /api/coverage` (`?profile=` or `?rule_set_id=`), and paged `GET /api/audit`. All writes append to `audit_log` and are admin-only. Adds `confidence` to `GET /api/rules` and optional pack metadata to `GET /rules/builtin`.
- Profiles engine (`eu05a2`): adds SQLite tables `profiles`, `rule_set_allowlist`, and `audit_log`, plus `rule_packs.pack_json`, `rule_sets.sensitivity` (`strict` | `balanced` | `quiet`), and `rule_sets.label_mode` (`""` | `category` | `specific`). Adds `internal/profile` (`Validate`, pure `Resolve` with `extends` layering, unreviewed-pack notices, `default_off` and `builtin_alias` handling, and `Apply` in one transaction without changing `rules.enabled`). Compiles pack rules per `(spec, sensitivity)` in `internal/ruleset`, merges per-set allowlists with the global allowlist, exposes additive fields on `/api/rule-sets` (flagging linked profiles `modified = 1` on hand edits), and includes non-default rule set fields in config export/import.
- Database-backed model routing: new SQLite tables `upstreams` and `model_routes`, hot-reloaded by `internal/ruleset` (`ResolveModel`) across `/v1/chat/completions`, `/v1/messages`, `/api/chat`, `/v1/models`, and `/api/tags` with fallback to `HYSHYS_UPSTREAM`. Upstream API keys are encrypted at rest with AES-256-GCM using `HYSHYS_MASTER_KEY` (bound to the upstream id as AAD) via shared Go (`internal/cryptokey`) and Node (`ui/src/crypto-key.ts`) helpers and are never returned by the API or exported by config export/import. Local upstreams support bounded concurrency queues (`max_concurrent`, `max_queue`, `queue_timeout_s`) that wait in FIFO order and fail closed with `503` when full or timed out — never overflowing to cloud. Adds `ui/src/envfile.ts` (loads `HYSHYS_*` keys from `.env`), admin API routes `/api/upstreams` and `/api/model-routes`, config transfer support (preserving existing encrypted keys), and the **Model routing** page (`/model-routing`).
- Native Ollama chat support (`p12c`): `POST /api/chat` on the live and debug listeners (NDJSON streaming by default when `stream` is omitted, plus `"stream": false`) and `GET /api/tags` on the live listener (protected by the "Require API key" switch). Cleans and restores `message.content` and `tool_calls[].function.arguments` (JSON objects/arrays or strings) while leaving `thinking` and `images` untouched; errors use `{"error":"..."}`. Adds an **Ollama** snippet tab on the Connect page.

### Fixed
- European detector overlaps: `ipv4` no longer matches inside 5+ group dotted runs (`Rule.SpanOK` / `ipv4SpanOK`), so French dotted phones like `01.23.45.67.89` mask as `<PHONE_1>` and OIDs like `1.2.3.4.5` stay untouched; `card` now requires unseparated 13–19 digits or 3–5 consistently separated blocks of 3–6 digits so spaced French NIRs are not captured as `<CARD_1>`; `es.nif` now precedes `es.dni`/`es.nie` in `country-es.json` and `eu.vat.es` accepts hyphens; in `addRule` (`canDisplace`), a higher-confidence spec rule with context displaces an overlapping lower-confidence spec rule with context (e.g. `se.personnummer` over `es.nuss`), and a strictly wider spec match displaces an earlier substring spec match of equal or lower confidence (e.g. `eu.vat.es` over `es.dni`). `confusions/seed.jsonl` cases default to `strict` sensitivity (with 3 new `balanced` cases). Evaluation harness improves from 103/110 to **109/110** passing checks (8/8 seed confusions; all country and EU specs at 1.0000 precision and recall).
- Inspector: dry runs with an empty client or model string (such as Relay dry runs or anonymous requests) now show "unknown client" and "no model" in the list and heading instead of an empty segment (`·  ·`).

## [0.7.0] - 2026-12-21

### Fixed
- Overview: requests through Relay routes now count in the Clients panel, "What was hushed", the Live flow and the previous-window comparison, matching the tiles. A client's rule set is the one recorded on its latest events, else its assignment, else `default`. The page text now says "AI providers and Relay targets".
- Overlaps: a match confirmed by context (keyword or field name) now wins over an overlapping match of another rule that had none, so `{"imei": "490154203237518"}` is hushed as `<IMEI_1>` and not `<CARD_1>`. A spec rule of higher confidence is never displaced; a post rule never displaces a pre match.

### Added
- Settings page (`/settings`, Platform menu, admins only): export the customized configuration to a file and import a file with a preview (sections, changes, warnings) and a confirm step before it is applied (cfg02).
- Configuration export and import in the admin API (cfg01): `GET /api/config/export`, `POST /api/config/import/preview` and `/apply` (admin only, 5 MB). The file holds rules, rule sets, client assignments, relay routes, settings and test lab cases, never keys, users or events; import replaces the sections present in the file in one transaction. See `docs/CONFIG-TRANSFER.md`.
- Relay: a route can follow the caller's rule set (`relay_routes.use_client_set`, "Use the caller's rule set" in the route dialog, tag on the card). With a valid `X-HysHys-Key` whose client has a rule set, that set is used; otherwise the route's own set. `Set.RulesForRouteClient`; the event's `rule_set` is the set used.
- Docker setup (`docker-compose.yml`) for the proxy and admin UI, and `HYSHYS_UI_HOST` for the UI listen address.
- Traffic: `GET /api/events` returns `mode`, `route_id` and `rule_set`, so Relay events show the Relay badge and route; new column `events.rule_set` holds the name of the rule set applied (relay and AI requests that were scrubbed; NULL for older rows and refusals before scrubbing).
- Test lab page (`/test-lab`, under Protect): save cases, start from a Sales, Ticket or Mobile connection template, pick a generator per field, preview one message, run a case with a target token (and the HysHys key when the route requires one), stop it and download the sent values as CSV. Token and key stay in memory per route; a warning shows when the route is on dry run; viewers cannot edit or run.
- Test lab cases in the admin API: table `testlab_cases`, `GET|POST /api/testlab/cases`, `PUT|DELETE /api/testlab/cases/:id`, `POST /api/testlab/cases/:id/start` (token and key pass through, never stored or logged), `stop`, `status`, `truth`, `generators`, `preview`. Start, stop and truth are admin only.
- Test lab runner (`internal/testlab`, debug listener only, no UI yet): `POST /testlab/start` sends randomized JSON messages to a relay route at 1 to 600 a minute (up to 10000 messages, one job at a time, 409 for a second start or with the relay off), `POST /testlab/stop`, `GET /testlab/status`, `GET /testlab/truth` (CSV of every generated value and the HTTP status), `GET /testlab/generators`, `POST /testlab/preview`. Fields are addressed by JSON path; generators cover email, IPv4, phone, API key, business ID, names, IBAN, cards, personal IDs, IMEI, IMSI, MSISDN, numbers, booleans, timestamps, sequences, lists, templates and every validator generator. The Authorization value and key live in memory for the running job only.
- Relay routes page (`/routes`, no longer "Soon"): admins create, edit and delete relay routes (target, methods, rule set, key, dry run, limits); a card per route shows its status, the URL clients call and a PowerShell example. Viewers see the cards only.
- Relay listener (`HYSHYS_RELAY_ADDR`, default `127.0.0.1:8792`, `off` disables): `/r/<route-id>/<rest>` cleans every string and number in a JSON body with the route's rule set, forwards it to the route's target with the client's own headers, and returns the answer unchanged (one-way). Refusals (404, 405, 401, 413, 415, 422) are logged as `rejected`; `dry_run` routes store the original and cleaned body in the Inspector. Events get `mode = relay` and `route_id`; the Traffic panel shows the route.
- Relay routes (admin API; the relay listener forwards them): table `relay_routes` and `GET|POST /api/relay-routes`, `PUT|DELETE /api/relay-routes/:id`. Deleting a rule set clears it from the routes that used it.
- New pack `eu-telecom` (country EU, off by default): IMEI (Luhn, needs a keyword), IMSI and MSISDN (format only, keyword required). Switch them on on the Rules page.

## [0.6.0] - 2026-12-03

### Changed
- Rules page: every rule row shows a `Pre` or `Post` badge, and the detail of a built-in or pack rule always shows `Stage: Pre|Post (set by the detector)`.

### Fixed
- `secret_unknown` and `secret_unknown_any` mask a whole password that contains symbols (`! # $ % ^ & * @ ~`) instead of only the part after the last symbol.
- The built-in post rules `secret_unknown` and `secret_unknown_any` are stored with stage `post` (new and existing databases), so the admin UI shows them as Post. Their `enabled` flag is not touched.

### Added
- Two built-in post rules, `secret_unknown` ("Unknown secret (key word)") and `secret_unknown_any` ("Unknown secret (any)"), both label `SECRET` and seeded switched off: they flag strings of 12 or more characters that tokenize badly (under 2 characters per `o200k_base` token; pure Go tokenizer `github.com/tiktoken-go/tokenizer`, vocabulary embedded and loaded on first use) and base64 that decodes to readable text. The strict rule also needs a key word (`internal/rules/data/secret_cues.txt`, 12 languages) within 40 bytes before the string. UUIDs, placeholders, earlier matches and the allow list are skipped; a 40 or 64 character hex string needs a key word. Known limits in README.
- Rule stage in the database and the admin API: `rules.stage` (`pre` default, `post`; added to existing databases on start). `GET /api/rules` returns `stage`; `POST` and `PUT /api/rules` accept it for custom regex and keyword rules (400 "stage must be pre or post" for other values, 400 "stage of this rule cannot be changed" on a built-in or pack rule). The proxy compiles a post rule so it runs after all pre rules and loses overlaps to them. An admin API that starts before the migration reports `pre` and refuses `post`.
- Rules page shows the rule stage: a "Post" badge on post rules in the list, a "Post" filter chip, "Stage: Post (set by the detector)" on built-in and pack post rules, and a Stage choice (Pre or Post) for custom rules in the editor and the rule builder.

### Changed
- CI now runs on Node 24.
- Playground: the Matches table and "Time per rule" show the rule's list name (for example "Personal ID (ES, DNI)", "Payment card") instead of the engine name; the tooltip keeps the engine name. Draft rules, custom rules with the same name, unknown names and a failed rule list show the name as sent.

### Added
- Rule stages in the engine (st01): a rule is `pre` (default) or `post`; post rules run after all pre rules, see their matches (`FinderPost`) and lose every overlap to them. `rules.Def` takes `Stage`. No post rule exists yet, so no result changes.
- Rule packs are installed as rules: the proxy loads the embedded packs and `HYSHYS_PACK_DIR` at start, writes `rule_packs` and one `rules` row per spec (kind `builtin`, `spec_id`, all switched off, so nothing new is masked after an update), compiles the ones that are switched on or in a rule set, and retires a spec that disappears. A pack rule works in every rule set that lists it; `default` has it only when it is on. New columns on `rules` (migrated on open); `/api/rules` also returns `pack`, `country` and `retired`; the Rules and Rule sets pages show pack rows; `POST /rules/test` takes a draft `builtin` rule with a spec id.

### Changed
- Rules and Rule sets lists are easier to scan (ui15, web UI only). Rows inside a group are sorted by name; the hit chart and the "Earlier rules win" line are gone from the Rules list (group headings and the detail pane keep the 24 h counts), so names show in full; the pack note appears once above the Rule sets table instead of on every row; the chips are All, Active, Custom, Built-in, Packs, Off. A built-in rule with a pack twin (HETU and Y-tunnus) shows its pack id (`country-fi`), is listed under Packs and found by the twin's spec id, and the twin row is hidden unless it is on or a rule set other than default includes it.
- Rules have readable names and proper groups. Pack specs get an optional `display` list name (at most 40 characters, set on every embedded spec); the proxy stores it as `rules.display_name` and the English title as `rules.title` (new columns, filled at every start), and `/api/rules` returns `display_name`, `title` and `category`. The built-in rows are renamed (`Email`, `IPv4`, `Payment card`, `Personal ID (FI)`, `Business ID (FI)`, `Phone`, `Organization` ...) in new and existing databases; hits and history do not change. The Rules, Rule sets and Overview ("What was hushed") groups are People and contact, Network, Secrets, Money, Company (new, pink; business IDs moved here) and Your rules (coral). The Rules and Rule sets pages get a Country and a Group select, search by title, spec id and country, a Packs chip (Built-in now excludes pack rules) and group headings that fold (remembered in the browser; a search or filter shows matches in folded groups). Rules page rows show the name on one line and a status word (On, In sets, Off, Retired) instead of a switch; the switch is in the detail pane, which also shows the title, the spec id and a note when a pack rule has the name of a built-in.
- Live events are written by a background writer (bounded queue of 1000, up to 100 events per transaction, `ts` = time queued) instead of inside the request, so replies no longer wait for the log; events appear a moment after the reply, and events still queued when the process is killed are lost.
- A live request without a usable `X-HysHys-Session` header gets a throw-away placeholder map instead of the shared `anon-<ip>` one, so conversations behind one address no longer mix; sessions are kept between requests only with the header.
- Compiled pack rules search large texts only in the byte runs that can hold a match (`Rule.Windows`, same results as a full scan); the added time of all country packs on 1 MB drops from about +80 to +110 ms to under +25 ms.

## [0.5.9] - 2026-11-30

### Fixed

- The built-in `phone` rule no longer masks digit runs inside hex words of 16+ characters (hashes, trace ids), UUIDs, or written dates (`05.12.2022`, `2024-11-18 22`); a number next to a hash or UUID is still masked, and a `+` number is never changed.

### Added

- Evaluation harness (eu10, `research/europe/07-evaluation.md`): `cmd/evalgen` writes synthetic corpora to `testdata/eu/` (positives per country in the country's language with at least 5 templates, digit negatives, noise, generated confusions next to the handwritten `confusions/seed.jsonl`; deterministic with `-seed`, about 1 MB). Values come from the validators' generators, laid out like the spec's valid vectors; format-only specs use valid vectors. `internal/rules/eval` runs `Find` for a profile and scores exact and relaxed precision, recall and F1 per rule, spec and label, `context_rejected`, a country x category coverage matrix, the false positive rate per 10,000 words on noise and the confusions. The 07 targets are assertions in `go test ./internal/rules/eval/` (skipped with `-short`) against `testdata/eu/baseline.json`, which lists the misses of today (a miss not listed, or a listed one that got worse, fails). `cmd/hyshys-eval` prints the tables, `-write` writes `testdata/eu/eval-report.json` and `docs/EVAL_EU.md`, `-explain SPEC` shows missed positives and false positives. No NER tier yet (no `-ner-url`, `-compare`). Measures only: no detector, pack or validator changed.
- Context scoring and structure (eu04): medium and low confidence specs now match only when a keyword stands near the value (window before and half after, same line, accents and case folded, whole words) or a field name does (JSON key, `key=value`, XML tag, CSV or markdown column header). Sensitivity strict/balanced/quiet follows the table in `docs/PACKS.md`: medium is on without context in strict, needs one keyword in balanced and two (or a field name) in quiet; low needs context and is off in quiet. New packages `internal/rules/context` (Aho-Corasick keyword matcher) and `internal/rules/structure` (`FieldNames`), new `rules.Rule.Context` and `Match.Why`. `FindDetailed` counts `context_rejected` per rule. `POST /rules/test` adds `why` per match (`T0` for built-in and database rules, `T1` keyword, `T2` field name) and `needs_context` (rejected candidates with their keywords, at most 20, no values). No pack is loaded into the proxy yet; built-in behaviour is unchanged.
- Country packs for Italy, Poland, Sweden and Finland (eu03b): `country-it.json` (3 specs), `country-pl.json` (6), `country-se.json` (4, `se.postnummer` is `default_off`) and `country-fi.json` (4), all `reviewed: false`, with keywords in the language and English, notes naming the check, vectors and a `sources` list. `example-core.json` is removed; `fi.alv` is in `country-fi.json` unchanged and `Embedded()` sorts the packs by name. New validators `pl_pesel`, `se_personnummer` and `fi_hetu` with generators. Specs whose algorithm the research does not describe (codice fiscale of 16 characters, REGON, KRS, Polish ID card and passport, veronumero, postnummer) are format only and `low`. Not loaded into the proxy; built-in behaviour is unchanged. See `docs/PACKS.md`.
- Spec field `builtin_alias` and `CompileOptions.Builtins`: `CompilePack` skips a spec whose alias is an enabled built-in rule (`fi.hetu` / `hetu`, `fi.ytunnus` / `ytunnus`), so nothing is found twice.
- Compiled specs get a digit-run prefilter when every match holds at least 4 digits in a row. Benchmark with all 8 country packs on 1 MB: +6 ms on text without digits, about +100 ms on text with digit runs (above the 60 ms goal; see `docs/PERFORMANCE.md`).
- Country packs for Germany, France, the Netherlands and Spain (eu03a): `country-de.json` (8 specs), `country-fr.json` (6), `country-nl.json` (5) and `country-es.json` (7), all `reviewed: false`, each with keywords in its language and English, a notes field naming the check, vectors, and a `sources` list. New validators `de_idnr` (ISO 7064 MOD 11,10 plus the digit-repeat rule) and `fr_nir` (key 97 - n mod 97, Corsica 2A/2B) with generators. Specs whose algorithm was not verified from the research are format only and `low`. `nl.bsn` and `es.dni` moved from `example-core.json` into the NL and ES packs unchanged. Not loaded into the proxy; built-in behaviour is unchanged. See `docs/PACKS.md`.
- Pack format: optional `reviewed` and `sources` (`url`, optional `accessed` date) on a pack, optional `reviewed` and `default_off` on a spec; validated and kept on the loaded pack, ignored by the compiler and the engine.

## [0.5.8] - 2026-11-30

### Added

- Startup version (fx14): the first log line is `hyshys <version> (commit <hash>, <time>[, modified])`; without build info (plain `go run`) the commit is read from the source checkout's `.git` (also worktrees), once at start, and `/version` reports the same cached value.
- EU core pack (eu02b): `internal/rules/packs/eu-core.json` with 33 specs: `eu.vat.<cc>` for the 27 member states and XI (VIES prefixes, so Greece is `eu.vat.el`), `eu.eori`, `eu.lei`, `eu.sepa_creditor_id`, `eu.rf_reference` and `eu.bic`; the `vat_<cc>` validators with generators; `eu.vat.<cc>` ids in the spec format. Not loaded into the proxy yet; the built-in rules are unchanged except the IBAN check below.
- Phone lengths per country (eu02b): `rules.PhoneRule(countries)` and `spec.PhoneRule(CompileOptions{Countries})`: with ISO country codes the phone rule also needs the E.164 calling code and a national number length that fits one of them (data in `validators/phone_data.go`); with none it is the built-in rule (8 to 15 digits).

### Changed

- The built-in IBAN rule checks countries in the registry table with the `iban` validator (length, BBAN structure, mod 97); a country outside the table (for example `SA`, `AE`) is still masked when its length is 15 to 34 and mod 97 is 1, as in 0.5.7 (fx15). The `iban` validator itself rejects countries outside its table.
- `bic` no longer accepts the country code `XI` (not an ISO 3166 code); `XK` stays, and `eori` and the VAT validators keep `XI`.

## [0.5.7] - 2026-11-30

### Added

- Rule spec format (`internal/rules/spec`): a detector as a JSON spec in a pack, with a strict loader and validation, and a validator registry (`internal/rules/validators`) with `luhn` and `weighted_mod`. Not used by the engine yet; built-in rules and `Find` are unchanged.
- Spec engine (eu01b): `spec.Compile` turns a spec into an ordinary rule (normalise, validator, prefilter derived from the pattern; medium rules match only in the strict profile and low rules never, until context matching arrives), `spec.RunVectors` runs the test vectors, `packs.Embedded()` loads the embedded example pack (`nl.bsn`, `es.dni`, `fi.alv`, pipeline test only), the new `check_letter_table` validator, `rules.InsertBefore`, and `go run ./cmd/hyshys-packcheck <packs>` (also a CI step). Nothing is loaded into the proxy yet; built-in behaviour is unchanged.
- Validators (eu02a): new primitives `iso7064_mod11_10`, `mod97` (digits and IBAN alphanumeric modes, whole and complement styles) and `date_in_id`; named functions `iban` (per-country length table from the IBAN registry, 50 countries incl. XK, replaces the Finland-only length rule for specs), `lei`, `eori`, `bic`, `sepa_creditor_id` and `rf_reference`; a generator for every validator (`validators.Generate`, `Generator`); `hyshys-packcheck -dump NAME` (verdicts for candidates on stdin, or `-gen N` numbers) and the developer script `scripts/cross-check-validators.py` against python-stdnum (`docs/VALIDATOR_CROSSCHECK.md`). Not wired into the built-in rules or `Find`: `card`, `phone` and `iban` behave as before.

### Fixed

- Rules page: long rule names no longer push the switch and the hit counts out of the left list (single shrinkable grid column, `min-w-0` rows, name truncated with the full name as its title).

## [0.5.6] - 2026-11-29

### Added

- Streaming on `POST /v1/messages` (`"stream": true`): forwarded like any other request and relayed event by event with placeholders restored in `text` blocks and in the `input` of `tool_use` blocks, even when one is split across events; held text is written before the block's `content_block_stop`, or before `message_stop` / `error` when the stream breaks off. `thinking`, signatures, citations, `server_tool_use` and unknown blocks and events pass through byte for byte. An `error` event inside a 200 stream is passed on unchanged and recorded as `upstream_5xx` with its message as the event detail. The 501 answer is gone.

### Changed

- Rules page: the Allow list card sits in the right column under the rule detail panel instead of across the bottom.

## [0.5.5] - 2026-11-29

### Added

- Anthropic Messages format: `POST /v1/messages` on the live and debug listeners (non-streaming). Cleans `system`, text, `tool_use` input values, `tool_result` content and `metadata.user_id`; restores `text` blocks and `tool_use` inputs in the reply; the key may come as `x-api-key`; errors use the Anthropic shape. `"stream": true` answers 501 and is never forwarded (streaming comes later). The Connect page has an Anthropic snippet.

## [0.5.4] - 2026-11-28

### Added

- Built-in rules `name` (label `NAME`: a Finnish or English first name followed by one or two capitalised words, or a title such as Dr or Herra followed by a capitalised word) and `org` (label `ORG`: capitalised words followed by a legal-form suffix such as Oy or Ltd). Both are created disabled; turn them on on the Rules page. Priority is after the business ID and before phone.
- Deny list: a `keyword` rule can hold many phrases, one per line ("Keep as one rule" in the New rule form), matched case-insensitively on word boundaries.
- Allow list: setting `allowlist` with `GET`/`PUT /api/settings/allowlist` (viewers read, admins write) and a card on the Rules page. A match equal to an entry (any case) is not replaced, for every rule.

## [0.5.3] - 2026-11-28

### Changed

- Viewer role: write buttons are hidden instead of disabled, and the Playground is admin only.
- Dev dependency vitest 3 to 5 in ui/web (clears three npm audit findings in dev-only packages).

## [0.5.2] - 2026-11-28

### Security

- A client that has proxy keys (database or `HYSHYS_CLIENT_KEYS`) can no longer be named with the `X-HysHys-Client` header alone: without its key the request is treated as unnamed (the `default` rule set, the anonymous session, an empty client in the event). Before, anyone could send the header and get that client's smaller rule set.
- With "Require API key" on, `GET /v1/models` on the live listener now needs a valid proxy key too (401 otherwise, upstream not contacted); `/healthz` and `/version` stay open.

### Added

- `HYSHYS_ON_RULE_ERROR` (`warn` default, or `block`): with `block`, the live listener refuses chat requests with 503 (`rules_error`, event `rejected` / `rule build error`) while any rule fails to compile, instead of forwarding without that rule. The debug listener and tester keep working; `GET /rules/status` and `GET /api/rules/status` now include `mode`.
- `HYSHYS_EVENT_RETENTION_DAYS` (default 90): events and their rule hits older than that are deleted (hourly, in batches of 5000), then sessions no event refers to and expired admin sign-in sessions. The in-memory placeholder sessions are capped at 10 000; when full, expired ones go first, then the one with the oldest expiry.

### Changed

- Rule engine is about 4 times faster on large texts (1 MB, sparse PII: 258 ms to 59 ms): from 32 KiB each rule's candidates are searched concurrently, and the email and IPv4 rules scan only the windows around `@` and digit-dot-digit. Matches are unchanged.
- Admin UI pages load on demand (smaller first download).
- Doc fixes: README names the health route `/healthz`; AGENTS.md names react-router-dom v7.

### Fixed

- Restore picks the longest placeholder when two match at one position (`EMAIL_10` was often restored as the value of `EMAIL_1` plus "0" with a format like `{LABEL}_{N}`). `HYSHYS_PLACEHOLDER_FORMAT` must now end with a character after `{N}`, so `{LABEL}_{N}` is rejected at startup; `<{LABEL}_{N}>` and `[[{LABEL}_{N}]]` are fine.
- Rules page: hit counts, sparklines and group totals for built-in rules were always 0 (hits are stored under the engine name, not the display name).
- Rules page: the rule list no longer clips on the right; the enabled switch, sparkline and the group's "hits in 24 h" text stay visible.
- The built-in secret rule now also finds JSON and dict forms (`{"password":"..."}`, `{\"password\":\"...\"}`, single quotes) and prefixed keys (`client_secret`, `db_password`, `x-api-key`); only the value is replaced.
- Inspector: the matches table says where a match sits in words (`user field`, `message 2 name`, `message 1 tool call 2 arguments`, `message 1 function call arguments`); a `user` match no longer shows as "message 0".

## [0.5.1] - 2026-11-26

### Security

- The proxy now also cleans the top-level `user`, `messages[].name`, `tool_calls[].function.arguments` and legacy `function_call.arguments` (they went upstream unchanged). A `name` gets the placeholder without its non-`[A-Za-z0-9_-]` characters (`EMAIL_1`), which still restores in replies. Debug match records carry `field` (and `call`); `user` matches use `message: -1`.
- The live, debug and admin listeners refuse requests whose `Host` is not a local name (`421`), which stops DNS rebinding. Extra names go in the new `HYSHYS_ALLOWED_HOSTS`.
- The admin API refuses state-changing requests from another origin (`Origin` not an allowed host, or `Sec-Fetch-Site: cross-site`) with `403`.

### Fixed

- Replies: a placeholder in tool call arguments is also restored when `<`, `>`, `&` or non-ASCII characters of it are written as `\uXXXX` (what Go's `json.Marshal` produces for `<` and `>`), streamed too, also when split inside an escape; `\\u003c` stays literal text.
- Requests: values in tool call arguments written with escapes (`\uXXXX`, `\/`, `\"`, `\\`) are now found by the rules as if written literally, and restore exactly; arguments without a match are forwarded byte for byte.
- Replies now get their placeholders restored in tool call arguments (`tool_calls[].function.arguments`, legacy `function_call.arguments`), `refusal` and the text parts of array `content`, so an agent runs its tool with the real value. Values are escaped for the inner JSON, so arguments that parsed before still parse. Streamed replies restore the same fields in `delta`, also when a placeholder is split across events; held argument text is written before the event with `finish_reason`.
- Placeholder sessions are kept per client identity; a client can no longer have another client's values restored.

## [0.5.0] - 2026-11-26

### Added

- Admin UI (ui06): Clients are cards (avatar colour from the name, "Proxy key" or "Header only" badge, rule set, key prefix and last use, 24 h sparkline, New key / Create key / Change rule set); the Require API key card says how many clients have no proxy key and would be refused. `GET /api/client-keys` gives `hourly` (24 request counts per client, oldest first). New guided page `/connect`: name the client, create its key (shown once, kept in page state only), copy a Python, Node, curl or env-var snippet with the real live (or debug) URL, then wait for the first request (polls `GET /api/events?client=` every 2 s) and link to Traffic. `GET /api/version` also returns a `system` block (listener addresses, upstream host, database size with its WAL, debug retention; no keys). Docs has three tabs: Documentation, Version history and System information (`?tab=history`, `?tab=system`); the Version page and sidebar item are gone, `/version` and `/system` redirect to the tabs.

- Playground ("Try a prompt"): pick a rule set and see what the provider would receive. `POST /rules/test` takes an optional `rule_set_id` (unknown id: 400); the page has two panes (raw values underlined, tokens that un-blur once), a matches table and a collapsible draft rules and timing panel.

- Admin UI (ui04): the Rules page groups rules by kind (same groups as the Overview) with group totals, a 12-bucket 24 h sparkline, the placeholder example and a switch per rule, and shows "Hushed in 24 h" and "Used by rule sets" beside the editor. New `GET /api/rules/hits?hours=24&buckets=12` (hits per rule name, one `GROUP BY` over `event_rules` and `events.ts`). The Rule sets page is one matrix (rules by sets): the `default` column is locked, client chips sit in the column headers, all edits are one draft with a sticky "N changes · Save · Discard" bar (Ctrl+S saves), "New rule set" adds a column (removable with its × button, its clients go back to their saved sets), rename and delete are in the column menu, and leaving the page with unsaved changes asks first.

- Traffic and Inspector restyled (admin UI redesign, part 3). Traffic: plain-language results (Answered, Provider refused (4xx), Provider failed (5xx), Refused by HysHys, Upstream unreachable) in the list, the chips, the status groups and the histogram (new colours), a Mode badge (`AI` or `Relay`) and a Hushed column, a side panel with the hushed values as tokens numbered per label, the rule set and a note about the debug URL, and Export CSV of the loaded rows (metadata columns only, quoted per RFC 4180). Inspector: an amber banner with the retention of dry runs (24 hours until `/api/version` reports it), the selected run as a side-by-side diff (real values underlined, placeholders as tokens) with Previous/Next and the arrow keys, and the list of dry runs on the right instead of a dialog.
- Overview page (`/`): the live flow of clients, the HysHys shield and upstreams with animated dots (paused for a hidden tab and for reduced motion), a ribbon of totals with the change against the window before, "What was hushed" by group, requests over time, a "Needs attention" list with a link per item, a clients table, and the three-step Connect guide when the window has no requests. `GET /api/stats` adds `by_client`, `by_upstream`, `by_label`, `previous` and `rule_errors`, and `hours` now accepts up to 720 (30 days).
- Admin UI redesign, part 1: the "frosted glass" look (new colour tokens, Geist fonts from the `geist` package, glass panels, new highlight palette) and new navigation. The sidebar has the groups Monitor, Protect and Platform with counts for Rules, Rule sets and Clients and a "Soon" tag on Relay routes; a sticky top bar shows Live, Debug and Upstream status, a command menu (`Ctrl/⌘ K`: pages, rules, clients) and a global time window kept in the URL as `?w=1h|24h|7d|30d`. Pages are renamed Overview, Traffic, Playground and Inspector (`/`, `/traffic`, `/playground`, `/inspector`); the old paths `/log`, `/tester` and `/debug` redirect and keep their query. New placeholder pages `/connect` and `/routes`. Every page opens with a title and a one-sentence purpose.
- Users page (`/users`): admins list users, create them (admin or viewer), change a role, disable or enable, reset a password and delete after confirmation; the API's refusals (last admin, own account) show as notices. A viewer sees a notice instead. With no users yet, a "Create first admin" form turns sign-in on.
- Sign-in screen: while users exist and nobody is signed in, the app shows only the sign-in form (username, password, Enter submits, API messages for wrong login and lock-out). A banner tells you while sign-in is off (no users). Viewers see the app read-only: write buttons are disabled with the tooltip "Viewer role: read only".
- Account menu at the bottom of the sidebar: the signed-in user and role, Change password (same rules as the API) and Sign out.
- "Platform settings" menu group at the bottom of the sidebar (Clients, Users, Documentation, Version). Clients and Users are real pages (see below).
- Proxy `/version` reports the commit and build time.
- Admin sign-in in the admin API: users with roles `admin` and `viewer`, sessions in a `HttpOnly` cookie (7 days), `GET /api/auth/status`, `POST /api/auth/setup|login|logout|password`, admin-only `GET|POST /api/users`, `PATCH|DELETE /api/users/:id`. Sign-in is enforced only once a user exists; with no users the API stays open. See README "Admin sign-in".
- Admin API: `GET /api/docs`, `GET /api/docs/:name` (allowlisted README and docs), `GET /api/version` (admin UI and proxy builds), `GET /api/changelog`.
- Documentation page (`/docs`, `/docs/:name`): README and the docs rendered as Markdown (no raw HTML, external links in a new tab, relative doc links stay in the page). Version page (`/version`): admin UI and proxy builds side by side, and the version history from the changelog.
- Sidebar version line under the health indicator (`v<version> · <commit>`, linking to the Version page), with an amber dot when the proxy reports another version.
- Version page: a "running" badge on the changelog heading of the running admin UI version, a "To update" note, and a hint to start the proxy with `go run -buildvcs=true` when its commit is unknown.
- Third-party packages on the Version page: licence summary, a searchable table of npm packages and the Go modules (`GET /api/licenses`).
- `scripts/run-proxy.ps1` runs the proxy from source with VCS info (commit and build time on `/version`).
- Proxy API keys in the database (`client_keys`, stored as SHA-256 hashes, picked up within about a second); `HYSHYS_CLIENT_KEYS` stays as the fallback.
- Clients page (`/clients`): clients with their rule set, active keys, last use and requests of 24 h; create a client or a key (shown once, with Copy), expand a client to see its keys, revoke a key after confirmation.
- "Require API key" switch on the Clients page (`settings` table, `GET|PUT /api/settings/require-key`, default off). When on, the live and debug listeners refuse chat requests without a valid proxy key with 401 (`authentication_error`, `WWW-Authenticate: Bearer`) and log a rejected event; turning it on asks for confirmation with the number of active keys.
- Admin API: `GET /api/client-keys`, `POST /api/clients/:client/keys` (returns the full key once), `DELETE /api/client-keys/:id` (revokes; the row stays).
- Placeholder format setting `HYSHYS_PLACEHOLDER_FORMAT` (default `<{LABEL}_{N}>`, unchanged); a custom template such as `[[{LABEL}_{N}]]` applies to the live and debug listeners, the tester and the hint, and is validated at startup.
- Extractor groundwork (internal, no behaviour change) and `mode`/`route_id` columns on events (`llm` and NULL for every event so far, existing rows migrated).
- Streaming on the live listener (`"stream": true`, OpenAI-compatible SSE): the reply is relayed event by event with placeholders restored, including placeholders split across events (only a tail that could still become a placeholder is held back). Replaces the 501 answer. A stream has an idle timeout of 5 minutes instead of a total timeout.

### Changed
- Admin UI (ui07, tests audit): removed unused code left from the old UI: the dashboard cards (`hero`, `breakdown`, `activity-chart`, `sessions-card`, `problems-card`, `window-select`, `panel`), `HighlightedText`, the unused `scroll-area`, `select`, `separator` and `tooltip` components, the `listActiveSessions` and `listFailedRequests` calls and two unused colour tokens. `Token` and `RawValue` carry a `data-kind` attribute for tests. No visible change.
- Top bar: the search field is wide and centred; the time window switch moved from the top bar into the Overview page header.
- Overview: the panels in each row are now equal width (6 + 6 columns) and equal height.
- Copyright holder in `LICENSE` is now Jan Romppanen.

- The admin UI's build date falls back to the commit date of HEAD when `HYSHYS_BUILT` is not set (`GET /api/version` reports `builtSource`).
- Updated `@fastify/static` to 10.x and `react-router-dom` to 7.x to fix reported security advisories.
- Version page is split into Version history and System information tabs; the history is shown in a release-notes layout.
- README examples use PowerShell-safe `Invoke-RestMethod`; CI audits production npm dependencies.
- On the Clients page a click anywhere on a client row opens its keys (the arrow button still works).

## [0.0.1] - 2026-11-24

### Added

- Proxy `GET /version` on both listeners (#1).
- Configuration from `HYSHYS_*` environment variables and a `.env` file (#2, #5).
- PII rules engine with reversible, per-session placeholders (#2, #3).
- SQLite store for events and debug payloads, with WAL and a shared schema (#4).
- Live anonymizing proxy (anonymize, forward, restore) and a debug dry-run listener (#6, #7).
- Rules built from database definitions, compiled once and swapped atomically while the proxy runs (#8, #11).
- Admin API: rules, debug runs, events, stats and sessions (#9, #25).
- Rule tester endpoint with per-rule stats and timing (#10, #19).
- Built-in detectors for HETU, IBAN, card numbers, Finnish business IDs and secrets (#12).
- Frontend scaffold: Vite, React, Tailwind and an app shell with the aurora theme (#15).
- Tester page in three columns with rule selection and a combined matches table (#16, #21).
- Rules page with a guided rule builder and an inbox layout (#17, #22).
- Debug viewer with filters and a run dialog (#18, #23).
- Dashboard for proxy operations: AI sessions, top rules, upstreams and problems (#18, #20).
- Large-body benchmarks and a 1 MB correctness test (#31).
- `modeltest` tool that checks placeholder survival with real models (#33, #34, #36).
- Placeholder hint added by the live proxy, on by default (#38).
- Clients identified by API key; the client header stays as a fallback (#40).
- Rule sets: data model, loading and per-request choice in the proxy (#41).
- Admin API and page for rule sets and client assignments (#46, #47).
- Log page: live event list, histogram, status chips, search and side panel (#43, #44).

### Changed

- Rules page toolbar is always visible (#26).
- Rules editor buttons are icons, with a narrow-window layout (#29).
- Tester fills the window; highlights use white text on tinted backgrounds (#28).
- Debug dialog fits the window, with the original and cleaned text stacked (#27).
- Matching uses cheap prefilters and a linear overlap check (#14, #32).
- A secret rule replaces only the value, keeping the key name (#30).
- Events record why a request failed: upstream message, or the reason for a rejected request (#42).
- Log page sizing: compact histogram with readable labels and a wider side panel (#45).
- Dashboard error panel shows the failed requests and links them to the log (#43).
- Rule sets editor header with Save and Delete, and the menu order (#48).
- Model test results recorded in the docs after each run (#35, #37, #39).

### Fixed

- Two tester tests no longer depend on timing, so they pass on slower machines (#24).
- `modeltest` reply_email scenario and JSON validity checks (#36).

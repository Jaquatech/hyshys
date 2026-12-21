# Configuration export and import

An admin can export the customized configuration of one HysHys as a JSON file and import it into another one (a new
install, a Docker demo). The file holds settings only. **Nothing secret is in it**: no client keys, key hashes or
prefixes, no user accounts or password hashes, no sessions, events or debug data. After an import, keys and users are
empty and must be created again.

All three calls are **admin only** (a viewer gets 403) and are part of the admin API (port 8788).

| Call | What |
|---|---|
| `GET /api/config/export` | The file, sent as `hyshys-config-YYYY-MM-DD.json`. |
| `POST /api/config/import/preview` | Validates the file and reports what an import would do. Writes nothing. |
| `POST /api/config/import/apply` | Validates and applies the file in one transaction. |

Import bodies are limited to 5 MB (413 above that).

## Settings page

In the admin UI, **Settings** (Platform menu, admins only, `/settings`) uses these calls. "Export configuration"
downloads the file. For an import, choose a `.json` file (up to 5 MB, checked in the browser) and press "Upload and
preview": the page shows a table per section (added, changed, removed, unchanged, skipped), the change lines and the
warnings, and saves nothing. "Apply import" asks for a confirmation that names the sections it replaces; after it the
summary is shown and the sidebar counts reload. Errors (not a JSON file, the API's 400 reason, 403) appear on the page.

## What is exported

```
{ "format": "hyshys-config", "version": 1, "exported_at": "...", "app_version": "0.6.0",
  "rules": [...], "rule_sets": [...], "client_rule_sets": [...], "relay_routes": [...],
  "settings": { "require_api_key": false, "allowlist": [...] }, "testlab_cases": [...] }
```

- **rules**: built-in and pack rules as `{key, kind, enabled}` (key = spec id for a pack rule, name for a built-in; the
  definition comes with the software). Your own rules (kind `regex` or `keyword`) in full:
  `{kind, name, pattern, label, enabled, stage}`, in priority order. Retired pack rules are left out.
- **rule_sets**: `{name, all_rules, rules: [rule keys]}`. A user rule is referred to by its name; if a user rule has the
  same name as a built-in, the built-in wins, so avoid such names.
- **client_rule_sets**: `{client, rule_set}` (the set by name).
- **upstreams**: `{id, name, base_url, max_concurrent, max_queue, queue_timeout_s, enabled}`. API keys (`api_key` and `api_key_enc`) are never exported or imported; updating an existing upstream preserves its stored encrypted key.
- **model_routes**: `{pattern, upstream_id, rule_set, enabled}` (`rule_set` by name, `null` = follow caller's rule set).
- **relay_routes**: all fields of a route, the rule set by name (`null` = default). `use_client_set` only when the
  database has that column. A route never carries an Authorization value.
- **settings**: the Require API key switch and the allow list.
- **testlab_cases**: the saved cases as the test lab API returns them, without ids and timestamps.

## Import semantics

A section that is **present** in the file **replaces** that section here (items not in the file are removed). A section
that is **absent** is left alone. Everything runs in one transaction: any error changes nothing.

- rules: built-in and pack rules are matched by key and only `enabled` is applied (an unknown key is a warning). User
  rules are matched by name: created, updated, or deleted when missing from the file (they also leave their rule sets).
- rule_sets: matched by name. `default` is never deleted or renamed and keeps `all_rules = 1`. Memberships are rebuilt
  from the keys; a key that does not exist here is a warning and is skipped. A deleted set takes its client
  assignments with it, and routes that used it fall back to the default set.
- client_rule_sets: replaced. A client assigned to a set that does not exist is a warning and is skipped.
- relay_routes: matched by id and validated like the admin API does it (an invalid route, for example `ftp://x`, fails
  the whole import with 400 and the reason). An unknown rule set name becomes `null` with a warning.
- settings: `require_api_key` and `allowlist` are set; unknown settings keys are ignored with a warning.
- testlab_cases: matched by name, replaced.

`format` must be `hyshys-config` and `version` 1 or lower, else 400 `unsupported file`. Unknown top-level keys are
ignored with a warning. Fields that look like secrets (`key_hash`, `key_prefix`, `password_hash`, `password`, `token`,
`authorization`) in an item are ignored with a warning and never written.

Preview and apply answer `{applied, summary, changes, warnings}`: `summary` has `{added, changed, removed, unchanged,
skipped}` per section present in the file; `changes` has lines like
`{"section": "relay_routes", "kind": "changed", "item": "sales-data-api", "detail": "Target URL: a -> b"}`. The preview
runs the same code as apply and rolls it back. The proxy picks up the new data through its normal refresh. Each apply
writes one log line with counts only.

## PowerShell example

```powershell
# Export (when sign-in is on, use a web session from a login and send X-Requested-With on POST)
Invoke-WebRequest http://127.0.0.1:8788/api/config/export -OutFile hyshys-config.json

# Preview, then apply, on the other installation
$h = @{ "X-Requested-With" = "hyshys" }
Invoke-RestMethod -Method Post -Uri http://127.0.0.2:8788/api/config/import/preview -Headers $h `
  -ContentType "application/json" -InFile hyshys-config.json
Invoke-RestMethod -Method Post -Uri http://127.0.0.2:8788/api/config/import/apply -Headers $h `
  -ContentType "application/json" -InFile hyshys-config.json
```

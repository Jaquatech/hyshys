# HysHys + Nordveil demo setup

End-to-end local Docker demo showing [HysHys](https://github.com/Jaquatech/hyshys) masking personal data, secrets, and telecom identifiers **before** they reach an AI provider or [Nordveil](https://github.com/Jaquatech/nordveil) for live reporting, anonymization checks, and data quality verification.

This guide mirrors the companion [Nordveil demo guide](https://github.com/Jaquatech/nordveil/blob/main/docs/DEMO.md) from HysHys's point of view so both repositories work together out of the box with a single config import and HysHys's built-in **Test lab**.

All example records and identifiers in this guide are fictional.

## Overview and data flow

![Data is masked first, then stored and analysed](hyshys-demo-flow.png)

Source systems (or HysHys's **Test lab**) send JSON records to HysHys Relay (`:6112`), which masks sensitive values using the active rule set and forwards the cleaned payload to the Nordveil ingest agent (`:6101`).

![Nordveil overview: define an API, send data, analyse and verify it](nordveil-overview.png)

All ports are bound to `127.0.0.1` (this computer only):

| Service | Host port | Purpose |
|---|---:|---|
| Nordveil core & Web UI | `6100` | APIs, dashboards, reports, anonymization & data quality checks |
| Nordveil agent | `6101` | Ingest gateway (`POST /v1/ingest/<api-slug>`) |
| Nordveil Postgres | `6102` | Metadata, schemas, users, templates |
| Nordveil ClickHouse | `6103` | Received records and analytics |
| **HysHys Admin UI** | **`6110`** | Rules, European packs, profiles, model routing, relay routes, Test lab, DPO reports |
| **HysHys AI proxy (live)** | **`6111`** | OpenAI, Anthropic, and native Ollama proxy with session restore |
| **HysHys Relay** | **`6112`** | One-way JSON relay (`POST /r/<route-id>`) used for Nordveil ingest |
| **HysHys Debug** | **`6113`** | Dry-run Inspector listener (never forwards) |

From inside the HysHys Docker container, Nordveil's ingest agent is reached at `http://host.docker.internal:6101`.

## 1. Start HysHys and Nordveil

### Prerequisites

- Docker Desktop (running)
- Git

### Windows (PowerShell)

Clone both repositories side by side:

```powershell
git clone https://github.com/Jaquatech/hyshys.git
git clone https://github.com/Jaquatech/nordveil.git
```

Start HysHys (generates `.env` with a random `HYSHYS_MASTER_KEY` once for encrypted Model routing keys):

```powershell
cd hyshys
powershell -ExecutionPolicy Bypass -File scripts\dev-init.ps1
docker compose up -d --build
```

Start Nordveil:

```powershell
cd ..\nordveil
powershell -ExecutionPolicy Bypass -File scripts\dev-init.ps1
docker compose -f deploy\docker-compose.yml up -d --build
```

### macOS / Linux (bash)

```bash
git clone https://github.com/Jaquatech/hyshys.git
git clone https://github.com/Jaquatech/nordveil.git

cd hyshys
[ -f .env ] || echo "HYSHYS_MASTER_KEY=$(openssl rand -hex 32)" > .env
docker compose up -d --build

cd ../nordveil
[ -f deploy/.env ] || {
  for k in POSTGRES_PASSWORD CLICKHOUSE_PASSWORD ADMIN_TOKEN INTERNAL_TOKEN ADMIN_PASSWORD; do
    echo "$k=$(openssl rand -hex 24)"
  done
  echo "ADMIN_USER=admin"
} > deploy/.env
docker compose -f deploy/docker-compose.yml up -d --build
```

### First sign-in

- **HysHys (`http://localhost:6110`):** HysHys has **no default password**. On a fresh database, open `http://localhost:6110` and create your first admin account in the browser. It is stored as an `scrypt` hash in SQLite (`users` table).
  - Forgot the password later? Clear the `users` table (`DELETE FROM user_sessions; DELETE FROM users;` inside `/data/hyshys.db`) to re-enable first-time setup without losing rules, routes, or Test lab cases.
- **Nordveil (`http://localhost:6100`):** Sign in as `admin` with `ADMIN_PASSWORD` from Nordveil's `deploy/.env`.

## 2. Import the demo configurations

1. **In Nordveil (`http://localhost:6100`):**
   - Open **Settings > Import configuration** and upload Nordveil's `docs/demo-config.json`.
   - This creates and releases the three demo APIs (`sales-data-api`, `ticket-data-api`, `mobile-connection-data-api`), starter reports, 3 dashboards, and anonymization / data quality templates.
   - Open each API and create a **Client token** (`nv_...`).
2. **In HysHys (`http://localhost:6110`):**
   - Open **Settings** (`/settings`), upload [`docs/demo-config.json`](./demo-config.json), click **Upload and preview**, then **Apply import**.
   - What gets configured in one click:
     - **Rules:** the 12 default built-in detectors plus **Person name**, **`eu.imei`**, **`eu.imsi`**, and **`eu.msisdn`**.
     - **Rule sets:** `default`, `nordveil-ingest` (used by the Relay routes), and `office-fi-shadow` (assigned to `pilot-office-fi` in **Shadow** mode so you can demonstrate report-only rollout).
     - **Relay routes:** `sales`, `tickets`, and `mobile`, targeting `http://host.docker.internal:6101/v1/ingest/<api-slug>` with `use_client_set: true`.
     - **Test lab cases:** **Sales**, **Ticket**, and **Mobile connection**, pre-aligned with Nordveil's Data Quality rules (unique sequence IDs, non-future timestamps, and exact allowed lists).
     - **Model routing starter:** `ollama-local` upstream (`http://host.docker.internal:11434`, bounded FIFO queue) and disabled `llama*` / `qwen*` sample routes ready to enable on `/model-routing`.

> **Tip:** Both demo configs exclude secrets and tokens. Always paste your Nordveil `nv_...` token into Test lab or Postman — it stays in memory only and is never stored.

## 3. Push live masked data from HysHys Test lab

1. Open **Test lab** (`http://localhost:6110/test-lab`).
2. Pick **Sales** (`sales`), **Ticket** (`tickets`), or **Mobile connection** (`mobile`).
3. Paste the matching Nordveil client token (`nv_...`) into the **Target Authorization** field.
4. Click **Preview** to inspect one generated fictional record, then click **Start** to stream the batch through HysHys Relay (`:6112`) into Nordveil (`:6101`).
5. Download the **ground-truth CSV** after the run finishes to compare sent fictional values against Nordveil's stored records.
6. In **Nordveil (`http://localhost:6100`)**:
   - Open the **Sales overview**, **Service desk**, or **Mobile network** dashboard to see live charts and green `<TAG_N>` chips in **Incoming records**.
   - Run the **Sales data** anonymization check (`#/anon`) and **Sales data quality** check (`#/dq`) to verify masking coverage and clean records.

## 4. Show HysHys v0.8.0 features

1. **Playground & Explain panel (`/playground`):** Paste a sample prompt containing European identifiers (for example a German IdNr or Finnish HETU with and without a nearby keyword). Inspect **Explain** to see why each value was accepted (`T0` format/checksum, `T1` keyword + distance, `T2` field name) and which candidates were `"Skipped: needs a keyword nearby"`.
2. **4-step Office Profile wizard & Coverage matrix (`/rule-sets`):** Click **New from profile** to build a country + domain rule set (with the Health special-category warning and `"Shadow: reports only"` default), then open the **Coverage** tab to inspect gaps across countries and categories.
3. **Shadow mode (`/rule-sets`, `/traffic`, `/`):** Inspect `office-fi-shadow` reporting **Would hush** counts without modifying forwarded traffic, then use the column menu **Switch to enforce…** (requires confirmation and writes an `audit_log` entry).
4. **Model routing (`/model-routing`):** Configure local Ollama and cloud upstreams with AES-256-GCM encrypted API keys (using `HYSHYS_MASTER_KEY`), exact/prefix wildcard routes, and fail-closed FIFO queues (`503` when full — zero cloud overflow).
5. **DPO report (`/`):** Click **DPO report** on **Overview** to download metadata-only `.md`, `.csv`, or `.json` evidence with mandatory `"Counts only: no prompt text is stored"` and `"Pseudonymisation, not anonymisation"` sections.

## 5. Manual Postman checks

### Relay mode (`POST` — masks and forwards to Nordveil)

- **URL:** `http://localhost:6112/r/sales`
- **Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <nordveil-client-token>`
- **Body (raw JSON):**

```json
{
  "order_id": "SO-19001",
  "order_date": "2026-12-07T10:15:00+02:00",
  "office": "Helsinki",
  "product": "Gateway",
  "quantity": 3,
  "amount": 1249.50,
  "channel": "web",
  "customer_name": "Matti Esimerkki",
  "customer_email": "matti@example.com",
  "customer_phone": "+358401234567",
  "iban": "FI2112345600000785"
}
```

### Trigger a leak finding in Nordveil (direct, bypassing HysHys)

- **URL:** `http://localhost:6101/v1/ingest/sales-data-api`
- **Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <nordveil-client-token>`
- **Body (raw JSON):**

```json
{
  "order_id": "SO-19001",
  "order_date": "2026-12-07T10:20:00+02:00",
  "office": "Oulu",
  "product": "Sensor",
  "quantity": -1,
  "amount": -5.00,
  "channel": "web",
  "customer_name": "Testi Henkilo",
  "customer_email": "leak.test@example.com",
  "customer_phone": "+358501112233",
  "iban": "FI2112345600000785"
}
```

### AI mode with session restore (`POST` — live proxy)

Relay routes never restore placeholders. Live AI routes restore placeholders when requests share `X-HysHys-Session`.

- **URL:** `http://localhost:6111/v1/chat/completions`
- **Headers:**
  - `Content-Type: application/json`
  - `X-HysHys-Session: demo-1`
- **Body (raw JSON):**

```json
{
  "model": "llama3.2",
  "messages": [
    {
      "role": "user",
      "content": "Draft a short reply confirming receipt of the order for anna@example.com."
    }
  ]
}
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `invalid username or password` on `:6110` | HysHys has no default password. Use the username created on first visit (or delete rows in `users` in `/data/hyshys.db` to reset). Five wrong attempts lock a username for 60 s. |
| `401` with `Target answered 401` | The Nordveil `nv_...` client token is wrong, revoked, or the API is not released. |
| `400` from Nordveil | Payload fields do not match the route's API slug (`sales` -> `sales-data-api`, `tickets` -> `ticket-data-api`, `mobile` -> `mobile-connection-data-api`). |
| Route cards display `8792` | `8792` is the container-internal port. From your host machine send to `6112` (Relay), `6111` (live AI), and `6113` (Debug). |

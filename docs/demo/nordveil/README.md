# HysHys + Nordveil combined demo (Docker)

HysHys and Nordveil are independent projects with non-overlapping host ports. Putting HysHys Relay in front of Nordveil's ingest agent masks personal and telecom identifiers before records are validated and stored in ClickHouse.

![Nordveil architecture](./nordveil-architecture.png)

![Data flow from source system through HysHys relay to Nordveil](./hyshys-nordveil-flow.png)

## Ports (Docker)

| Project | Host port | Service |
|---|---|---|
| Nordveil | `6100` | Core and Web UI (`http://localhost:6100`) |
| Nordveil | `6101` | Ingest agent (`/v1/ingest/<api-name>`, polled from Core every 5 s) |
| Nordveil | `6102` | Postgres (configuration, users, token hashes) |
| Nordveil | `6103` | ClickHouse (received records, analytics) |
| HysHys | `6110` | Admin UI (`http://localhost:6110`) |
| HysHys | `6111` | AI model proxy (live, `/v1/chat/completions`, `/v1/messages`) |
| HysHys | `6112` | Relay listener (`/r/<route-id>`) |
| HysHys | `6113` | Debug listener (dry runs only, never forwards) |

From inside the HysHys container, Nordveil's ingest agent is reached at `http://host.docker.internal:6101`.

## Setup

### 1. Start both stacks

In the Nordveil repository:

```sh
docker compose -f deploy/docker-compose.yml up -d --build
```

In the HysHys repository:

```sh
docker compose up -d --build
```

To point HysHys's live AI proxy (`:6111`) at a local Ollama instance on the same machine:

```sh
HYSHYS_UPSTREAM=http://host.docker.internal:11434 docker compose up -d --build
```

### 2. Configure Nordveil (`http://localhost:6100`)

Create (or import) and **release** the three ingest APIs, then issue a client token for each API (tokens are never stored in exported configs):

| API slug | Route id in HysHys | Fields |
|---|---|---|
| `sales-data-api` | `sales-data-api` | `order_id`, `order_date`, `office`, `product`, `quantity`, `amount`, `customer_name`, `customer_email`, `customer_phone`, `iban` |
| `ticket-api` | `ticket-api` | `ticket_id`, `created_at`, `priority`, `status`, `category`, `team`, `resolution_minutes`, `sla_met`, `requester_name`, `requester_email`, `description` |
| `mobile-connection-api` | `mobile-connection-api` | `event_id`, `start_time`, `connection_type`, `network`, `region`, `duration_seconds`, `data_mb`, `dropped`, `msisdn`, `imsi`, `imei`, `ip_address` |

### 3. Import the HysHys config (`http://localhost:6110`)

1. Open `http://localhost:6110` and create the admin user.
2. Go to **Settings** (`/settings`), upload [`hyshys-config.json`](./hyshys-config.json), click **Upload and preview**, then **Apply import**.
   - This enables the 12 default built-in detectors plus **Person name**, **`eu.imei`**, **`eu.imsi`**, and **`eu.msisdn`**.
   - It creates the `powershell` rule set, the three Relay routes (`sales-data-api`, `ticket-api`, `mobile-connection-api`, all pointing to `http://host.docker.internal:6101/v1/ingest/<slug>` with `require_key: true`), and the three matching Test lab cases (`Sales`, `Ticket`, `Mobile connection`).
   - If your Nordveil API slugs differ, edit each route's **Target URL** under **Relay routes** (`/routes`).

### 4. Create a HysHys client key

All three imported Relay routes have **Require API key** turned on. Go to **Clients** (`/clients`) and create a client key. Copy it somewhere temporary — HysHys stores only its SHA-256 hash.

### 5. Run Test lab (`/test-lab`)

1. Select **Sales**, **Ticket**, or **Mobile connection**.
2. Paste the Nordveil client token for that API and the HysHys client key. Both stay in browser memory only and are never saved.
3. Run a quick test with **Total: 5** first, then run the full batch and download the ground-truth CSV.
4. Check Nordveil's **Records** view and **Verify** checks (anonymization check and data quality check) to confirm personal and telecom values arrived as placeholders (`<NAME_1>`, `<EMAIL_1>`, `<PHONE_1>`, `<IBAN_1>`, `<IPV4_1>`, `<IMEI_1>`, `<IMSI_1>`, `<MSISDN_1>`).

## Manual Postman checks

### Relay mode (`POST`)

- **URL:** `http://localhost:6112/r/sales-data-api`
- **Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <nordveil-token>`
  - `X-HysHys-Key: <hyshys-client-key>`
- **Body (raw JSON):**

```json
{
  "order_id": "SO-10001",
  "order_date": "2026-12-07T10:15:00+02:00",
  "office": "Helsinki",
  "product": "Gateway",
  "quantity": 3,
  "amount": 1249.5,
  "customer_name": "Anna Virtanen",
  "customer_email": "anna@example.com",
  "customer_phone": "+358401234567",
  "iban": "FI2112345600000785"
}
```

### Live AI mode with session restore (`POST`)

Relay routes never restore placeholders. Live AI routes restore placeholders only when requests in the same conversation share the same `X-HysHys-Session` header.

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
| `401` with `key required` in HysHys Traffic | Missing or invalid `X-HysHys-Key`. Check the key created on the **Clients** page. |
| `401` with `Target answered 401` | The Nordveil client token is wrong, expired, or its API is not released. Paste the token only (HysHys adds `Bearer`). |
| `400` from Nordveil | Payload fields do not match the route's API (for example sending Mobile connection data to `sales-data-api`). |
| Top bar / route cards show `8787`, `8790`, `8792` | Those are the container-internal ports. From your host machine use `6111` (live), `6113` (debug), and `6112` (relay). |

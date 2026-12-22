# HysHys real-world use cases

Concrete ways teams run HysHys as a local-first privacy proxy for AI APIs and JSON REST pipelines — standalone or paired with [Nordveil](https://nordveil.ai) for live privacy-verified analytics.

All examples use fictional European data.

## Six core scenarios

### 1. AI coding assistants & internal chat clients
Point Claude Code, OpenAI SDK apps, LangChain, n8n, or internal chat UIs at HysHys (`:8787` locally, `:6111` in Docker). Emails, IBANs, tokens, API keys, and personal IDs are swapped for deterministic placeholders (`<EMAIL_1>`, `<IBAN_1>`) before leaving the machine and restored seamlessly in the reply — including streaming SSE/NDJSON and tool-call arguments.

### 2. Hybrid local + cloud Model routing
Route sensitive internal models (`llama*`, `qwen*`) to a local Ollama or vLLM node and general models to OpenAI or Anthropic from a single endpoint (`/model-routing`). Upstream API keys are encrypted at rest with AES-256-GCM (`HYSHYS_MASTER_KEY`), and local GPU queues fail closed with `503` when full — **never overflowing to cloud**.

### 3. Multi-office Sales & POS ingest (HysHys Relay + Nordveil)
Place HysHys Relay (`:6112/r/sales`) in front of Nordveil's `sales-data-api` (`:6101`). Customer names, emails, phone numbers, and IBANs are masked one-way before ClickHouse storage, while reportable business columns (`office`, `product`, `quantity`, `amount`) remain exact for live dashboards.

### 4. IT Service Desk & free-text ticket triage
Helpdesk tickets mix structured fields with messy prose descriptions containing IPv4 addresses, phone numbers, or national IDs. HysHys masks both dedicated fields and inline matches inside `description` before forwarding to either an AI triage assistant or Nordveil's `ticket-data-api`.

### 5. Telecom & 5G session probes (`eu-telecom` + Nordveil)
Enable the `eu-telecom` pack (`eu.imei`, `eu.imsi`, `eu.msisdn`) on HysHys Relay (`:6112/r/mobile`) to mask subscriber and handset identifiers while preserving 5G/4G throughput, duration, region, and dropped-session metrics in Nordveil.

### 6. Staged European office rollouts & DPO reporting
Use the 4-step **New from profile** wizard and **Coverage matrix** to build country- and domain-specific rule sets across DE, FR, NL, ES, IT, PL, SE, and FI. Roll out in **Shadow mode** first (records `would_hush` counts with zero payload changes), tune false positives with the Playground **Explain** panel, switch to **Enforce** with an audited confirmation, and export metadata-only **DPO reports** (`.md`, `.csv`, `.json`).

---

## Five before / after masking examples

### 1. AI mode round-trip (chat prompt + restored reply)

**Your tool sends:**
```text
Draft a payment reminder for maria.virtanen@example.fi regarding IBAN FI2112345600000785.
```

**AI provider receives:**
```text
Draft a payment reminder for <EMAIL_1> regarding IBAN <IBAN_1>.
```

**Your tool receives back (restored from RAM only):**
```text
Hello maria.virtanen@example.fi, please confirm the transfer to FI2112345600000785.
```

### 2. E-Commerce & POS order webhook (Relay -> Nordveil `sales-data-api`)

**Source system sends to `:6112/r/sales`:**
```json
{
  "order_id": "SO-10482",
  "office": "Helsinki",
  "product": "Gateway",
  "amount": 186.70,
  "customer_name": "Maija Virtanen",
  "customer_email": "maija@example.fi",
  "iban": "FI2112345600000785"
}
```

**Nordveil receives (one-way, no restore):**
```json
{
  "order_id": "SO-10482",
  "office": "Helsinki",
  "product": "Gateway",
  "amount": 186.70,
  "customer_name": "<NAME_1>",
  "customer_email": "<EMAIL_1>",
  "iban": "<IBAN_1>"
}
```

### 3. Service desk ticket with free-text prose (`ticket-data-api`)

**Helpdesk sends to `:6112/r/tickets`:**
```json
{
  "ticket_id": "INC-20001",
  "priority": "P1",
  "team": "Network team",
  "requester_email": "anna@example.fi",
  "description": "VPN fails from 192.0.2.10, call me on +358501234567"
}
```

**Target receives:**
```json
{
  "ticket_id": "INC-20001",
  "priority": "P1",
  "team": "Network team",
  "requester_email": "<EMAIL_1>",
  "description": "VPN fails from <IPV4_1>, call me on <PHONE_1>"
}
```

### 4. 5G mobile network probe (`eu-telecom` -> `mobile-connection-data-api`)

**Probe sends to `:6112/r/mobile`:**
```json
{
  "event_id": "CDR-30001",
  "network": "5G",
  "region": "Pirkanmaa",
  "data_mb": 421.850,
  "msisdn": "+358441234567",
  "imsi": "244120000000001",
  "imei": "490154203237518"
}
```

**Target receives:**
```json
{
  "event_id": "CDR-30001",
  "network": "5G",
  "region": "Pirkanmaa",
  "data_mb": 421.850,
  "msisdn": "<PHONE_1>",
  "imsi": "<IMSI_1>",
  "imei": "<IMEI_1>"
}
```

### 5. Developer secret-leak protection (`pre` + `post` unknown-secret rules)

**Developer pastes into chat:**
```text
Debug checkout on 10.20.0.14 with api_key = "sk-proj-example999999" and DB secret "X9#kL2!mP8@qR4"
```

**AI provider receives:**
```text
Debug checkout on <IPV4_1> with api_key = "<API_KEY_1>" and DB secret "<SECRET_1>"
```

Standard pattern rules run in the `pre` stage; optional `secret_unknown` post-stage rules catch high-entropy strings with nearby key words without overriding earlier matches.

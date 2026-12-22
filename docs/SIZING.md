# HysHys sizing guide

Hardware, latency, memory, and storage recommendations for running HysHys as a local privacy proxy, shared AI gateway, or high-volume JSON Relay in front of analytics platforms such as [Nordveil](https://nordveil.ai).

All benchmark numbers come from [`docs/PERFORMANCE.md`](./PERFORMANCE.md) (measured on Intel Core i7-14700KF, Go, single machine).

## Recommended tiers

| Tier | Workload | CPU / RAM | Disk (SSD / NVMe) | Typical latency added | Notes |
|---|---|---|---|---|---|
| **Laptop & Team Pilot** | Up to **100k** requests / month (developers, AI coding agents, small pilot Relay) | 1–2 vCPU / 512 MB–1 GB RAM | 5–10 GB (~10–50 MB DB) | **< 1 ms** (2–8 KB prompt or JSON) | Single Docker host or native binary alongside a laptop IDE or local Ollama. |
| **Recommended — Multi-Office & Relay Gateway** | Up to **10M** requests / month (shared team AI proxy, Nordveil Relay streams, shadow rollouts) | 2–4 vCPU / 2–4 GB RAM | 20–40 GB (~0.5–3 GB DB, 90-day retention) | **< 1–3 ms** typical; **~59 ms/MB** sparse | Room for multiple European country packs, Test lab bursts, and concurrent streaming clients. |
| **High Scale — Shared AI Hub & Telecom Relay** | **50M–100M+** requests / month (telecom CDR probes, multi-office hubs, heavy JSON batches) | 4–8 vCPU / 8–16 GB RAM | 50–100 GB (~5–25 GB DB, 90-day retention) | **~59 ms/MB** sparse / **~69 ms/MB** dense | Parallel candidate scanning activates automatically at 32 KiB+; scale horizontally behind a load balancer if needed (session header affinity for AI mode). |

## Engine latency and pack overhead

From [`docs/PERFORMANCE.md`](./PERFORMANCE.md):

- **Typical prompts and JSON records (2–8 KB):** well under **1 ms** on modern x86_64 or Apple Silicon cores.
- **Large clean text (no sensitive values):** ~**1.15 ms** for 1 MB (~909 MB/s) and ~**5.4 ms** for 5 MB (~973 MB/s).
- **Large text with matches (1 MB):**
  - Sparse (1 PII line per 10 KB): ~**59 ms** (~17.8 MB/s)
  - Dense (1 PII line per 200 bytes): ~**69 ms** (~15.1 MB/s)
- **Country & EU packs:** compiled pack rules use byte-run windowing (`Rule.Windows`), keeping overhead small on clean payloads. Only enable the countries and domains an office actually needs.
- **Post-stage unknown secret rules (off by default):**
  - `secret_unknown` (keyword-gated): ~**21 ms** per 1 MB of prose.
  - `secret_unknown_any` (ungated): ~**53 ms** per 1 MB of prose (uses the embedded `o200k_base` tokenizer).

## SQLite WAL storage and retention

HysHys stores **metadata only** on the live and Relay paths — never prompt text, JSON payloads, or replaced values:

- **`events` + `event_rules`:** roughly **250–500 bytes** per request including indexes. At 10M requests over 90 days, expect **~2.5–5 GB** on disk (smaller with fewer rule hits per event).
- **`EventQueue` batching:** live events are buffered in a 1,000-event in-memory queue and flushed in transactions of up to 100 events, keeping request latency decoupled from disk writes.
- **`debug_events` (Inspector):** stores original and cleaned text **only** for explicit dry-run traffic on `:6113` or Relay routes marked `dry_run: true`. Automatically purged after `HYSHYS_DEBUG_RETENTION_HOURS` (default **24 hours**).
- **Event retention:** controlled by `HYSHYS_EVENT_RETENTION_DAYS` (default **90 days**), pruned hourly in batches of 5,000.

## Memory and session store

- **Proxy binary baseline:** ~30–60 MB RSS with all embedded rule packs compiled.
- **Admin UI (Node 24 + Fastify):** ~80–150 MB RSS.
- **Session placeholder map (AI mode only):** held strictly in RAM and capped at **10,000 active sessions** (30-minute idle expiry). When full, expired sessions are evicted first, then the oldest expiry. Relay mode creates **no** persistent sessions.

## Local LLM concurrency queues (Model routing)

When routing sensitive models to local GPU servers (Ollama, vLLM, llama.cpp), configure per-upstream bounds on `/model-routing`:

- **`max_concurrent`:** match the GPU's parallel slot count (typically `1`–`4` for a single 16–24 GB card).
- **`max_queue`:** FIFO waiting room (e.g. `8`–`32` requests).
- **`queue_timeout_s`:** fail-closed deadline (e.g. `30`–`120` s). If the queue is full or times out, HysHys returns **HTTP 503** (`rejected`) and **never overflows sensitive prompts to a cloud provider**.

## Co-hosting with Nordveil

When running HysHys and Nordveil on the same Docker host (see [`docs/DEMO.md`](./DEMO.md)), size for Nordveil's ClickHouse + Postgres requirements first and add HysHys's footprint on top:

- **Pilot (1M records):** 2–4 vCPU, 6–8 GB RAM total.
- **Recommended (10M records):** 4–8 vCPU, 12–20 GB RAM total.
- **High scale (100M records):** 12–24 vCPU, 40–80 GB RAM total, ClickHouse on dedicated NVMe.

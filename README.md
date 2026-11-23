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

1. Run `scripts\setup-windows.ps1` in PowerShell (installs Go, Node LTS, Git, GitHub CLI via winget).
2. Open a new terminal, then:

```powershell
# proxy
go run ./cmd/hyshys          # live :8787, debug :8790, GET /healthz on both

# admin API (separate terminal)
cd ui
npm install
npm run dev                  # listens on :8788, GET /api/health
```

Config via environment: `HYSHYS_ADDR` (live, default `127.0.0.1:8787`), `HYSHYS_DEBUG_ADDR` (default `127.0.0.1:8790`),
`HYSHYS_UPSTREAM` (default `https://api.openai.com`), `HYSHYS_DB` (default `hyshys.db`).

## License

MIT

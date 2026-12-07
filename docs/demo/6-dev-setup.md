# HysHys dev environment (Windows)

## Tools
Git, GitHub CLI, Go (1.23 or newer), Node.js (22 or newer). `.\scripts\setup-windows.ps1` installs the missing ones.
Ollama for local models.

## Get the code
```powershell
gh auth login
gh repo clone Jaquatech/hyshys
cd hyshys
Copy-Item .env.example .env      # set HYSHYS_UPSTREAM=http://localhost:11434
ollama pull qwen3:4b-instruct
```
Keep keys only in `.env` (ignored by git).

## Run
```powershell
.\scripts\run-proxy.ps1                 # proxy: live 8787, debug 8790
npm --prefix ui install; npm --prefix ui run build
npm --prefix ui/web install; npm --prefix ui/web run build
npm --prefix ui start                   # admin UI: http://127.0.0.1:8788
```

## Check
```powershell
go test ./...
npm --prefix ui test
Invoke-RestMethod http://127.0.0.1:8787/version
```

## Where things are
| Path | What |
|---|---|
| `cmd/hyshys/` | Proxy entry point |
| `internal/` | Rules engine, sessions, upstream client |
| `ui/`, `ui/web/` | Admin API (Fastify) and web UI (React) |
| `db/schema.sql` | Shared SQLite schema |
| `docs/` | Design, performance and model test notes |

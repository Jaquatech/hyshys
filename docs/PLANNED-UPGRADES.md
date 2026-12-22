# Planned upgrades

HysHys keeps its dependencies current with security and patch updates. The major-version upgrades below were
reviewed and deliberately deferred. Each one has breaking changes, and the current versions have no published
security advisories, so they are not urgent. Each will be its own migration with its own tests.

## Deferred major upgrades

| Area | Current | Target | Why it waits |
|---|---|---|---|
| React | 18 | 19 | Breaking changes to rendering, refs and effects in the admin UI. |
| Vite | 7 | 8 | Build tool major version. Plugin and config changes needed. |
| TypeScript | 6 | 7 | Compiler major version. Type-checking changes across the UI. |
| lucide-react | 0.x | 1.x | Icon library major version. Icon names and props may change. |
| react-markdown | 9 | 10 | Markdown rendering major version. Plugin API changes. |
| @fastify/static | 8 | 11 | Static file plugin for the admin API. Requires a matching Fastify upgrade. |

## Other planned work

- **HSTS header on the landing page.** Send `Strict-Transport-Security` to force HTTPS in browsers. This is
  optional for now, because HTTPS is already handled at the edge.

## How to pick these up

1. Upgrade one package at a time, starting with the smallest surface.
2. Run the full Go and UI test suites, `npm audit`, `govulncheck` and the Docker builds.
3. Record the change under `[Unreleased]` in `CHANGELOG.md`.

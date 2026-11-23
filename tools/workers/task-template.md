---
id: 1a-short-name
group: 1a
title: "Task 1a-a: one line on what the PR does"
role: coder
kind: feature   # feature | bug | chore
model: haiku
max_turns: 120
timeout_min: 60
paths:
  - cmd/
  - internal/
  - db/
  - ui/src/
  - ui/package.json
  - go.mod
  - go.sum
  - docs/
  - AGENTS.md
setup: []   # optional: commands run before the worker, e.g. - go get modernc.org/sqlite@v1.34.5
verify:   # each must exit 0; gofmt is checked by the worker and CI, not here (gofmt -l exits 0 even when it lists files)
  - go vet ./...
  - go build ./...
  - go test ./...
  # ui tasks only: add 'npm --prefix ui ci --no-audit --no-fund' to setup, then this verify line:
  # - npm --prefix ui run build
---
## Goal
One paragraph: what the user can do after this task.

## Behaviour
Precise rules, names, endpoints (method, path, request/response), config variables and placeholder formats.
Haiku implements exactly this list, so decide here what a stronger model would otherwise decide itself.

## Tests
Exact cases: input -> expected output (table-driven Go tests).

## Regression guard
Only for `kind: bug` (required there): the bug in one line, and the test that fails without the fix.

## Out of scope
What not to touch.

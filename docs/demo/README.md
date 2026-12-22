# HysHys demo, 17.12.2026 (HysHys 0.7.0)

All data is made up. **Nothing here has been run yet.** Rehearse before the demo.

## Combined HysHys + Nordveil demo (Docker)

For the Docker-based Relay + Test lab + Nordveil demo (matching [Jaquatech/nordveil `docs/DEMO.md`](https://github.com/Jaquatech/nordveil/blob/main/docs/DEMO.md), with importable configuration, three API routes, Test lab cases, sizing guide, and use cases), see [`docs/DEMO.md`](../DEMO.md), [`docs/demo-config.json`](../demo-config.json), [`docs/SIZING.md`](../SIZING.md), and [`docs/USE-CASES.md`](../USE-CASES.md).

## Preparation
1. Ollama running, `ollama pull qwen3:4b-instruct`.
2. `.\docs\demo\scripts\start-demo.ps1 -BuildUi` (later without `-BuildUi`). Stop any running proxy and UI first.

   | Window | Live | Debug | Upstream |
   |---|---|---|---|
   | Local | 8787 | 8790 | Ollama 11434 |
   | Cloud | 8797 | 8791 | api.anthropic.com |
   | Admin UI | 8788 | | |

3. Rules page, switch on: Person name, Organization, both Unknown secret rules, and the pack rules
   Tax ID (DE, IdNr), VAT (DE), Personal ID (ES, DNI), Personal ID (IT), Personal ID (NL).
4. Rule sets page, create (clients must match exactly, without API keys):

   | Set | Client | Rules |
   |---|---|---|
   | demo-hr | `demo-hr` | Person name, email, phone, IBAN, password assignment, Tax ID (DE), Personal ID (ES) |
   | demo-erp | `demo-erp` | Organization, email, IBAN, IPv4, API key, VAT (DE) |

5. Postman: import `HysHys-demo.postman_collection.json`; put your Anthropic key in the variable `anthropic_key`
   (current value only; never export or share it).
6. Send each request once to warm up. Take backup screenshots.

## Run order (about 20 minutes)
Debug requests answer `{"status":"ok"}`; show what would leave in **Inspector**.
The Inspector and Playground use the local instance (8790).

| # | Show | Use | Point to make |
|---|---|---|---|
| 1 | Cloud model: chat, then file | Postman folder 1, `1-api-model/` | Cloud sees placeholders, you see real values |
| 2 | Ollama: chat, streaming, file | folder 2, `2-ollama/` | Same API, nothing leaves the machine |
| 3 | Two routes, two rule sets | folder 3, `3-routing/` | Same HysHys, different cleaning per use |
| 4 | Playground: pre and post rules | `4-playground/sample.txt` | Pre rules first; post rules catch unknown secrets; commit hash stays |
| 5 | Slides | `5-slides/HysHys-demo.pptx` | Architecture, ports, URLs, routing, performance |
| 6 | Dev setup | `6-dev-setup.md` | How to run it yourself |

Folder 1 and route B use the cloud debug port 8791. Both proxies share one database, so Inspector should list them too; check this in rehearsal.

## About routing
HysHys `v0.8.0` includes database-backed **Model routing** (`/model-routing`) with AES-256-GCM encrypted upstream keys and bounded fail-closed queues for local models. The older local script setup below uses two proxy instances where the **port** picks the model server and the **client header** picks the rules. XML and JSON travel as text inside the chat message; a raw XML body is not accepted.

## Files
- Any other text file: `.\scripts\send-file.ps1 -Path .\2-ollama\ticket.txt` (run from `docs\demo`). Attachments are not cleaned; the text must be in the message.

## Load test (for the performance slides)
```powershell
.\docs\demo\loadtest\run-loadtest.ps1            # clean-only and local
.\docs\demo\loadtest\run-loadtest.ps1 -Cloud     # also cloud; set $env:ANTHROPIC_API_KEY_HYSHYS first
```
Writes `loadtest\results.csv`. It sends one request at a time, so it measures latency, not capacity.
A small local model cuts a 50 KB prompt to its context size, so compare local large results with care.

## Limits of the test data
Person names are found for Finnish and English first names (Anna, Maria, Emma, Lucas ...). Organisations need a suffix
such as GmbH, AG, BV or Ltd (not SA, SAS or S.p.A.). Country ID rules need a key word such as "tax ID" nearby.
HysHys hides identifiers, not meaning, and detection can miss values.

# HysHys admin UI redesign

Open `hyshys-admin-mockup.html` in a browser. It is a clickable mockup of every view: the sidebar and `Ctrl K` switch views,
the Playground cleans text live, a Traffic row opens its details, and the toggles work. All data in it is fictional.
`current-*.png` are screenshots of today's UI with seeded fictional data; `mockup-*.png` show the new design.

The `ui-*.md` files in this folder are implementation tasks in the dispatcher format. Run them in order: ui01 first,
then the rest in parallel.

## 1. What is wrong today

The current UI works and is well tested (507 web tests). What it lacks:

1. **Generic look.** Near-black with one acid-green accent, the default dark-dashboard style. Nothing says "privacy".
2. **No context.** Pages say what they show ("Dashboard", "Log"), not what it means for the user's data. The Overview never
   answers the main question: *did anything sensitive leave this machine?*
3. **Engineering names.** "Debug", "Tester" and "Log" describe the implementation. Users think in terms of "try a prompt",
   "check a tool before going live" and "what happened".
4. **Repeated chrome.** The header repeats the page title. Proxy health is hidden at the bottom of the sidebar.
5. **No first-run path.** Nothing explains how to point a tool at HysHys. Clients can only be created, not connected.
6. **Risky settings are not visible.** "Require API key: off", a client on a reduced rule set and rules that failed to build
   are all easy to miss.

## 2. Design system ("frosted glass")

The product idea is that sensitive values are hidden behind frosted glass. The UI uses that idea directly: placeholders are frosted
lilac **tokens**, raw values get a coral underline, and restored values are mint. One bold element (the Overview live flow) carries
the identity. Everything else is quiet.

### Colour tokens (replace the Aurora tokens in `ui/web/src/index.css`)

| Token | Hex | Use |
|---|---|---|
| `--ink` | `#0E1024` | App background (midnight, slightly violet; not neutral black) |
| `--ink-2` | `#14173A` | Raised solid surfaces (dialogs, menus) |
| `--glass` / `--glass-2` | `rgba(255,255,255,.045)` / `.075` | Panels, hover |
| `--line` / `--line-2` | `rgba(185,168,255,.14)` / `.26` | Borders, dividers, focus outline base |
| `--text` / `--text-2` / `--text-3` | `#ECEBFA` / `#A9A8C9` / `#76769A` | Primary, secondary, tertiary text (all ≥ 4.5:1 on `--ink` except `--text-3`, which is used only for ≥ 12.5 px meta) |
| `--hush` | `#B9A8FF` | Brand, placeholders, selection, primary button |
| `--hush-deep` | `#7C66F0` | Switch on, glows |
| `--safe` | `#7FE3C4` | OK, answered, restored, key present |
| `--raw` | `#FF7A88` | Real values in a dry run, errors, 5xx |
| `--warn` | `#FFC46B` | 4xx, header-only clients, attention |
| `--sky` | `#7CC8FF` | Secondary series in charts |

Background: two soft radial glows (violet top right, mint bottom left) on `--ink`, fixed. Panels use a vertical white gradient of
5.5% → 2% with `backdrop-filter: blur(14px)` and a 1 px `--line` border. **No drop shadows on panels**, only on the primary
button and dialogs.

Keep `lib/highlight-colors.ts` as the single source for highlight colours, but move its six colours to the new palette (lilac, sky,
mint, amber, pink `#FF9FD0`, coral) and keep the contrast tests.

### Type

- **Geist** (UI) and **Geist Mono** (code only: patterns, placeholders, ports, key prefixes). Bundle them locally with the
  `geist` npm package (OFL); there is still no CDN at runtime.
- Scale: page title 28/1.15 semibold, −0.025em; panel title 15 semibold; body 14/1.5; meta 12.5. Tabular numbers everywhere
  (`font-feature-settings: "tnum"`).
- No all-caps labels. Sidebar group names are sentence case in `--text-3`.

### Components to add or change (`components/ui/`)

| Component | Notes |
|---|---|
| `Token` | The frosted placeholder chip (`<EMAIL_1>`). Used in Playground, Inspector, Traffic details, rule editor. |
| `RawValue` | Coral underline span. Only where raw text is legitimately shown (Playground, Inspector). |
| `PageHeader` | Title, one-sentence purpose (required prop), right-side actions. Every page uses it. |
| `Panel` | Replaces `Card`: title, subtitle (one sentence of context), optional right action. |
| `StatusPill` | Dot + text, for listeners and upstream in the top bar. |
| `Switch` | Lilac when on. |
| `CommandMenu` | `Ctrl/⌘ K`: pages, rules, clients, actions ("Create key", "Try a prompt"). |
| `Sparkline`, `StackedBars`, `FlowMap` | Pure SVG, no chart library (keeps the bundle small, as today). |

Motion: the Overview flow animation is the only ambient motion. It stops when the tab is hidden, when another view is open, and when
`prefers-reduced-motion` is set. Tokens in the Playground output un-blur once when they first appear. Nothing else animates by itself.

## 3. Information architecture

| Group | Today | New name | Why |
|---|---|---|---|
| Monitor | Dashboard | **Overview** | Answers "what left this machine" |
| | Log | **Traffic** | It is the request stream, not a log file |
| Protect | Rules | Rules | grouped by kind |
| | Rule sets | Rule sets | matrix view |
| | Tester | **Playground** | "Try a prompt" |
| | Debug | **Inspector** | "Check a tool before going live" |
| | – | **Relay routes** (Soon) | Pass-through mode, see the roadmap |
| Platform | Clients | Clients | cards with connect actions |
| | – | **Connect a client** | First-run guide |
| | Users | Users (Soon) | |
| | Version | **System** | versions, listeners, storage, retention |
| | Documentation | Docs | |

Keep the old paths as redirects (`/log` → `/traffic`, `/tester` → `/playground`, `/debug` → `/inspector`, `/version` → `/system`),
so bookmarks keep working.

**Top bar** (sticky, glass): `Live :8787`, `Debug :8790` and `Upstream <host>` status pills (from `/api/version` and
`/api/rules/status`, polled with the existing health hook), command menu, global time window (1 h / 24 h / 7 d / 30 d, kept in the URL
`?w=`, and used by Overview, Traffic and the client cards). The repeated section header goes away.

## 4. Views

Every view opens with a `PageHeader` whose sentence says what the page is for **in terms of the user's data**. The copy in the
mockup is the copy to ship.

### Overview
- **Live flow** (the signature element): clients on the left, the HysHys shield in the middle, upstreams on the right. The data is
  `/api/stats` grouped by client and upstream for the window. Dots animate at a rate proportional to real traffic (cap 3/s). Each dot
  is coral before the shield and lilac after it; replies return in mint. Under the shield: the rule count and the p50 time HysHys added.
- **Ribbon** under the flow: Requests, Values hushed, **Sent unredacted (rule errors)**, Failed requests, Added by HysHys
  (p50). Show a delta against the previous window.
  *Needs API:* `proxy_ms` per event (time spent in HysHys, excluding upstream). Add this to `events` (fx-task in the roadmap).
- **What was hushed**: one stacked bar plus rows grouped into People and contact / Network / Secrets / Money / Your rules. Group
  by label with a fixed map in `lib/label-groups.ts`.
- **Requests over time**: bars (requests) and a line (values hushed).
- **Needs attention**: generated from data: clients with ≥ 5% errors, "Require API key" off while keys exist, clients on a non-default set,
  rule build errors (fx07), proxy version mismatch. Each item links to the page that fixes it. When there is nothing to show:
  "Nothing needs your attention."
- **Clients**: name, rule set, requests, hushed, key or header.
- Empty state (no events yet): replace the flow with the three-step Connect guide.

### Traffic (was Log)
Keep today's behaviour (live polling, histogram, filters, side panel, URL state). Changes: plain-language result names ("Answered",
"Provider refused (4xx)", "Provider failed (5xx)", "Refused by HysHys"), the side panel shows the hushed placeholders as tokens (labels from
`event_rules`, numbered per label), rule set, time HysHys added, and **Mode** (`AI` or `Relay`, from `events.mode`). Add Export CSV
(client side, current filter, metadata only).

### Rules
Group by kind (same map as the Overview). Each row has a 12-bucket sparkline of hits (new endpoint
`GET /api/rules/hits?window=24h&buckets=12`), a switch, the placeholder example and a kind badge. Editor: built-ins are read-only
with "Copy as my rule"; custom rules get a live "Try it" box (the existing QuickTest, restyled), a "Hushed in 24 h" stat and "Used by
rule sets" chips.

### Rule sets
Replace the three columns with a **matrix**: rules are rows, sets are columns, client chips sit in the column header. `default` is a column
of locked ticks with the tooltip "default always has every rule". Ticking a cell edits the set (the same dirty/Save flow as today, with
Save in a sticky bar when there are changes). The sentence under the matrix explains that a set can only remove protection.

### Playground (was Tester)
Two equal panes: "Your text" (raw values underlined in coral) and "What the provider receives" (tokens). A rule set picker
(new: the tester API takes `rule_set_id`). Matches table under them. Keep draft rules (in a collapsible panel) and the timing data.

### Inspector (was Debug)
An amber bar at the top: "Contains real prompt text … deleted automatically after 24 hours" (use the real retention). Side-by-side
diff with coral raw values and lilac tokens. Under the diff, an "Not hushed" hint when there are capitalised words in a user message
that matched no rule (a cheap heuristic that pushes users to write a keyword rule; label it as a hint).

### Clients
Cards instead of a table: avatar colour (stable hash of the name), "Proxy key" or "Header only" badge, rule set, key prefix and last use,
24 h sparkline, actions (New key / Revoke / Create key / Change rule set). The Require API key card says how many clients would break.

### Connect a client (new)
Three numbered steps (a real sequence): name, key (shown once), base URL snippet with tabs (Python, Node, curl, env vars:
`OPENAI_BASE_URL`, `OPENAI_API_KEY`). It then waits for the first event from that client (poll `/api/events?client=`)
and turns green when it arrives. It also offers the debug URL as a safe first try.

### Sign-in (later, with Users)
Centred stacked logo (`research/brand/hyshys-logo-stacked-transparent.png`) above a glass card: username, password, "Sign in with your organization (SSO)". One sentence explains why sign-in exists (dry runs contain real prompt text). See `mockup-login.png`; in the mockup it opens from Users → "Preview the sign-in screen".

### System (was Version)
Listeners with uptime, upstream, storage size, retention values (debug, traffic log, sessions), versions and changelog tabs, third-party
licences.

## 5. Accessibility and quality floor
- All text ≥ 4.5:1 except `--text-3` meta (≥ 3:1, never alone carrying meaning). Status is never colour-only: a dot plus a word.
- Visible focus ring (`--hush`, 2 px). Every icon-only button has `aria-label`. Rows are keyboard-operable.
- Responsive: sidebar collapses to icons below 1024 px and becomes a top sheet below 820 px; grids go to one column below 1100 px.
- `prefers-reduced-motion`: no flow dots, no token un-blur.
- Bundle: lazy pages (fx10), Geist woff2 subset only for Latin, no chart library.

## 6. Order of work
| Task | Scope |
|---|---|
| `ui01-design-tokens-shell.md` | Tokens, fonts, Panel/PageHeader/Token/StatusPill, new sidebar and top bar, route renames and redirects, command menu |
| `ui02-overview.md` | Overview incl. FlowMap, ribbon, hushed-by-kind, attention list (+ small stats API additions) |
| `ui03-traffic-inspector.md` | Traffic restyle and copy, Inspector diff and banner |
| `ui04-rules-rule-sets.md` | Rules grouping and sparklines (+ hits API), rule set matrix |
| `ui05-playground.md` | Two-pane Playground, rule set picker (+ tester API `rule_set_id`) |
| `ui06-clients-connect-system.md` | Client cards, Connect guide, System page |

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## URL-to-App Routing Table

Every live URL path maps to one app. **When you paste a URL and describe a modification, look up the route here first — do not ask which files to edit unless the requirement itself is ambiguous.**

| URL Path (relative) | App Name | Directory / Entry Files | Supabase Schema / Key RPCs | Test Files / Commands |
|---|---|---|---|---|
| `/` (root) | **Master Ledger (Legacy)** | `/index.html` — single HTML file with embedded CSS/JS, reads from Google Apps Script (`DATA_URL`) | — (no Supabase; uses Apps Script backend) | — |
| `/app/` | **Indent Management** | `/app/index.html`, `/app/config.js`, `/app/js/app.js`, `/app/js/store.js` | `supabase/schema.sql` — `place_indent`, `approve_indent`, `deliver_indent`, `acknowledge_delivery`, `get_monthly_statement`, `reset_indent_history` | `node --test 'tests/ledger_web/*.test.mjs'` (shared ledger tests), `python -m pytest tests/test_ledger_schema.py` |
| `/decant/` | **Tanker Decanting** | `/decant/index.html`, `/decant/config.js`, `/decant/js/app.js`, `/decant/js/wizard.js`, `/decant/js/core.js`, `/decant/js/store.js` | `supabase/decant-schema.sql` — `dec_add_owner`, `dec_tank_state`, `dec_invoices`, `dec_sessions`, `dec_history`, `dec_purge_old`, storage bucket `dec-shots` | `node --test 'tests/decant_web/*.test.mjs'`, `python -m pytest tests/test_decant.py tests/test_decant_schema.py tests/test_decant_web.py tests/test_invoice.py` |
| `/ledger/` | **Vriddhi Ledger** | `/ledger/index.html`, `/ledger/config.js`, `/ledger/js/app.js`, `/ledger/js/master.js`, `/ledger/js/store.js`, `/ledger/js/daybook.js`, `/ledger/js/po.js`, `/ledger/js/render.js`, `/ledger/js/statements.js`, `/ledger/js/quote.js`, `/ledger/js/formula.js` | `supabase/ledger-schema.sql` — `ledger_import_master`, `ledger_po_data`, `ledger_dashboard`, `ledger_daybook_rows`, `ledger_balance_before`, `ledger_add_member`, `ledger_whoami`, `ledger_tanker_list` | `node --test 'tests/ledger_web/*.test.mjs'`, `python -m pytest tests/test_ledger_web.py tests/test_ledger_schema.py` |
| `/fleet/` | **Shree Shyam Fleet** | `/fleet/index.html`, `/fleet/config.js`, `/fleet/js/app.js`, `/fleet/js/parse.js`, `/fleet/js/analyse.js`, `/fleet/js/store.js`, `/fleet/js/ssfcstmt.js`, `/fleet/js/ssfcrecon.js` | `supabase/fleet-schema.sql` — `fleet_add_member`, `fleet_assert_member`, `fleet_uploads`, `fleet_settings`, `ssfc_recon` functions | `node --test 'tests/fleet_web/*.test.mjs'`, `python -m pytest tests/test_fleet_schema.py` |
| `/tally/` | **Tally Voucher App** | `/tally/index.html`, `/tally/config.js`, `/tally/bridge.js`, `/tally/billing.js`, `/tally/slips.js`, `/tally/daybook.js`, `/tally/ledger-po.js`, `/tally/theme.js`, `/tally/report-export.js` | `supabase/tally-schema.sql` — `tally_voucher_queue`, `tally_customer_prices`, `tally_edit_history_voucher`, `tally_bridge_begin_write`, `tally_bridge_finish`, `tally_ledger` (edge function `tally-ledger`) | `node --check tally/bridge.js tally/report-export.js`, `python -m pytest tests/test_tally_bridge.py tests/test_tally_bridge_schema.py tests/test_tally_prices_schema.py tests/test_tally_bridge_browser.py` |
| `/payments/` | **Payments PWA** | `/payments/index.html`, `/payments/config.js`, `/payments/invoice_upload.js`, `/payments/consignment_pdf.js` | `supabase/payments-schema.sql` — `pay_credit_queue`, `pay_credit_aliases`, `pay_consignment_notes`, `pay_agent_events`, `pay_fuel_invoices` | `node --test 'tests/payments_web/*.test.mjs'`, `python -m pytest tests/test_payments_schema.py tests/test_payments_web.py` |
| `/loading/` | **Loading Log** | `/loading/index.html`, `/loading/config.js`, `/loading/slip.js` | `supabase/loading-schema.sql` — `loading_events`, `loading_vehicles`, `loading_tanker_fill`, `loading_roles`, `loading_admin` (edge function), `pg_cron` hourly purge | `node --test 'tests/loading_web/*.test.mjs'`, `python -m pytest tests/test_loading_schema.py` |
| `/tank-stock/` (port 8443 on Oracle server) | **Tank Stock Server** | `/tank_stock/static/index.html`, `/tank_stock/service.py`, `/tank_stock/phone.py`, `/tank_stock/decant.py`, `/tank_stock/auto.py`, `/tank_stock/decantation.py` | Reads **decant project** (`decant/config.js`) — `dec_tank_state`, `dec_invoices`, `dec_sessions`, `dec_config`, `dec_live`, storage `dec-shots` | `python -m pytest tests/test_tank_stock.py tests/test_tank_stock_service.py tests/test_tank_stock_auto.py tests/test_tank_stock_decantation.py tests/test_tank_stock_navigate.py tests/test_tank_stock_pumps.py` |
| `/tally-bridge/` (Windows installer) | **Tally Prime Bridge** | `/tally_bridge/` — Python package, `build_windows.ps1` installer | `supabase/tally-bridge.sql` — `tally_bridge_voucher_guid`, `tally_bridge_begin_write`, `tally_bridge_browse`, `tally_bridge_config`, `tally_bridge_control` | `python -m pytest tests/test_tally_bridge.py tests/test_tally_bridge_schema.py tests/test_tally_bridge_browser.py` |
| `/decamp/` | **Decamp** (family card game, not business) | `/decamp/index.html`, `/decamp/style.css`, `/decamp/config.js`, `/decamp/js/engine.js` (rules), `/decamp/js/room.js` (dealer/guest), `/decamp/js/net.js`, `/decamp/js/app.js` | — (no Supabase; encrypted messages over public MQTT relays) | `node --test 'tests/decamp_web/*.test.mjs'` |
| `/pdf/` | **PDF Toolkit** | `/pdf/index.html`, `/pdf/js/app.js`, `/pdf/vendor/` (vendored libraries) | — (fully static, no backend) | — |
| `/android-tv/` | **Decant on Android TV** | `/android-tv/` — Android app (separate build) | Reads **decant project** | — |
| `/apps_script/` | **Google Apps Script** | `/apps_script/` — `Code.gs` for IOCL Challan → Google Drive | — | — |

**Notes:**
- All PWAs (`/app/`, `/decant/`, `/ledger/`, `/fleet/`, `/tally/`, `/payments/`, `/loading/`) are served statically from the repo root (GitHub Pages "Deploy from a branch" on `main`).
- The root `index.html` (Master Ledger) is **legacy** — the canonical ledger is `/ledger/`.
- Tank Stock runs on the Oracle server (India) at `https://<tailscale-name>:8443/` and is also embedded in `/decant/`'s Monitor tab.
- Each app has its **own Supabase project** — never reuse across apps.

---

## Default URL Modification Workflow

**Whenever I paste a URL (full domain or relative path) and describe a modification/feature:**

1. **Extract the URL path** and look up the exact app, entry files, backend RPCs, and tests from the **URL-to-App Routing Table above** — do not ask which files to edit unless the feature requirement itself is ambiguous.
2. **Create a new feature branch** `feat/<route-slug>-<short-description>` from `main` before editing; **never commit directly to `main`**.
3. **Implement the changes** following the architecture patterns and reminders in this CLAUDE.md (static PWA pattern, Supabase RPCs for mutations, RLS, realtime, idempotency guards, etc.).
4. **Run the relevant Python/Node unit and schema tests** for that app and fix any failures.
5. **Commit, push the branch, and open a Pull Request** via `gh pr create` with a concise summary and test checklist, then output the PR URL.

---

## Repository Overview

This is a **multi-app monorepo** for Vriddhi Fuels, a fuel business in India. It contains several independent Progressive Web Apps (PWAs) and backend agents that run on GitHub Actions / Oracle Cloud, all sharing a common design language (glassmorphism, orange/navy palette).

Each app has its **own Supabase project** (Postgres + Auth + RLS + Realtime + Storage) — they don't share databases. Apps communicate via file uploads (Excel/PDF) and occasionally read each other's data via edge functions.

### Apps & Agents (each in its own subfolder)

| Path | App / Agent | Purpose | Supabase Project |
|------|-------------|---------|------------------|
| `/` (root) | **Master Ledger** | Original ledger app (now legacy; see `/ledger/`) | — |
| `/app/` | **Indent Management** | Customer/employee/admin PWA for fuel indents | Own project |
| `/decant/` | **Tanker Decanting** | Phone app for decanting trucks into tanks | Own project |
| `/ledger/` | **Vriddhi Ledger** | Master Ledger in the cloud (Phase 1–3) | Own project |
| `/fleet/` | **Shree Shyam Fleet** | Trip Register for 10 bulkers on SSFC contract | Own project |
| `/tally/` | **Tally Voucher App** | Create sales vouchers → XML for Tally Prime import | Own project |
| `/payments/` | **Payments PWA** | No-terminal front-end for Gmail→Master Paid agent | Own project |
| `/loading/` | **Loading Log** | Tanker loading log at the pump | Own project |
| `/tank_stock/` | **Tank Stock Agent** | Reads IOCL automation PC via Oracle server | Reads decant project |
| `/agent/` | **Gmail→Master Paid Agent** | Cloud agent (GitHub Actions) + Mac materializer | Writes to payments project |
| `/local_agent/` | **Mac Payment Logger** | Daemon that writes approved payments to Excel | Reads payments project |
| `/iocl_portal/` | **IOCL e-Mitra PAD** | Scrapes balance from IOCL portal | Writes to payments project |
| `/xtrapower/` | **XtraPower CCMS Monitor** | Monitors XtraPower credit portal | Standalone |
| `/tally_bridge/` | **Tally Prime Bridge** | Windows installer + bridge for Tally data | — |
| `/bank_tally/` | **Bank→Tally** | Bank statements → Tally vouchers | — |
| `/fleet_tally/` | **Fleet→Tally** | Fleet data → Tally journals | — |
| `/iocl_tally/` | **IOCL→Tally** | IOCL PAD → Tally import XML | — |
| `/consign/` | **Consignment PDFs** | Generates consignment note PDFs | — |
| `/pdf/` | **PDF Toolkit** | PDF utilities | — |
| `/android-tv/` | **Decant on Android TV** | Decanting app for Android TV | — |
| `/apps_script/` | **Google Apps Script** | IOCL Challan → Google Drive | — |

---

## Development Workflow

### Prerequisites (one-time setup)

```bash
# macOS
brew install node uv

# Install graphify (knowledge graph tool)
uv tool install "graphifyy[sql]"
graphify hook install

# Install Ponytail plugin for Claude Code (ruleset)
# First time opening repo: Claude Code offers to install
# Otherwise: /plugin marketplace add DietrichGebert/ponytail && /plugin install ponytail@ponytail

# Update graph after pulling or large edits
graphify update .
```

### Common Commands

#### Testing (run from repo root)

```bash
# Python tests (most agents, schema tests)
pip install -r requirements.txt
python -m pytest -q                          # All tests
python -m pytest tests/test_ledger_schema.py -q
python -m pytest tests/test_local_agent.py -q
python -m pytest tests/test_tank_stock.py -q

# Node.js tests (web apps)
node --test 'tests/ledger_web/*.test.mjs'    # Ledger web tests
node --test 'tests/fleet_web/*.test.mjs'     # Fleet web tests
node --test 'tests/decant_web/*.test.mjs'    # Decant web tests
node --test 'tests/payments_web/*.test.mjs'  # Payments web tests
```

#### Graphify (knowledge graph)

```bash
# Query the graph before exploring code
graphify query "How does the payment agent match bank credits to customers?"

# Find relationships between two concepts
graphify path "AutoDecant" "decant/js/app.js"

# Explain a concept
graphify explain "tally_bridge_voucher_guid"

# Read a section from markdown files in the graph
graphify section "One-time setup"

# After code changes, rebuild the graph (AST-only, no API cost)
graphify update .
```

#### Code Review (Ponytail)

```bash
# Review current branch before PR
/ponytail-review

# Full repo audit
/ponytail-audit
```

---

## Architecture & Key Patterns

### 1. Multi-App Static PWA Pattern

Every app under `/app/`, `/decant/`, `/ledger/`, `/fleet/`, `/tally/`, `/payments/`, `/loading/` follows the same structure:

```
<app>/
├── index.html          # Single-page app (HTML + CSS + inline JS bootstrap)
├── config.js           # Supabase URL + anon key (commit this, never secrets)
├── manifest.webmanifest
├── sw.js               # Service worker (app-shell cache, offline)
├── js/
│   ├── app.js          # Main screen logic
│   ├── store.js        # Supabase RPC calls (all mutations via SECURITY DEFINER functions)
│   └── ...             # Feature modules
└── README.md           # Full documentation
```

**Key principles:**
- **All mutations go through Supabase RPCs** (`SECURITY DEFINER` functions) — clients get SELECT-only table access
- **RLS (Row Level Security)** enforces data isolation (customers see only their data, etc.)
- **Realtime subscriptions** for live updates across devices
- **No build step** — pure ES modules, libraries from CDN (esm.sh, cdnjs, cdn.sheetjs.com)
- **Installable PWA** — service worker caches app shell, works offline

### 2. Cloud Agent + Local Materializer Pattern

Used by `/agent/` (Gmail→Master Paid) and `/iocl_portal/` (IOCL PAD balance):

```
Cloud (GitHub Actions)                    Local (Mac)
┌─────────────────────┐                  ┌─────────────────────┐
│ agent/run.py        │── queue.json ──► │ materialize.py      │
│ (parse, match, queue)│  (committed)    │ (review → .xlsx)    │
└─────────────────────┘                  └─────────────────────┘
        │                                         │
        ▼                                         ▼
   Supabase (mirror)                         Master Ledger.xlsm
```

- **Idempotency**: Two guards — `state/seen.json` (cloud high-water mark) + `entry_id` hash (Mac local seen-store)
- **Aliases**: Learned name mappings saved to `state/aliases.json` (cloud) / `pay_credit_aliases` (Supabase)
- **Cron**: Every 20 min (GitHub Actions), Mac runs on demand or via `local_agent/` daemon

### 3. Tank Stock Architecture (Oracle Server + Phone)

```
Phone (decant app)                          Oracle Server (India)
┌─────────────────────────┐                 ┌─────────────────────────┐
│ Monitor tab             │── Tailscale ──► │ tank_stock/service.py   │
│ (send/start/stop)       │   (port 8443)   │ (headless Chrome +      │
└─────────────────────────┘                 │  FuelTrans live data)   │
                                            └─────────────────────────┘
                                                   │
                                                   ▼
                                            IOCL PC (Lubuntu)
                                            SSH tunnel → FuelTrans
```

- **Live data**: FuelTrans socket.io `tankStatusPkt` packets (exact figures, no OCR guessing)
- **Screenshots**: Proof pictures only, read for card detection + dip chart validation
- **Automatic decantation**: `auto.py` + `decantation.py` runs full decantation workflow server-side

### 4. Supabase Schema Management

Each app has its own schema file in `/supabase/`:

| Schema | App | Notes |
|--------|-----|-------|
| `schema.sql` | `/app/` (Indent) | Base schema + `admin-create-user` edge function |
| `ledger-schema.sql` | `/ledger/` | Large, phase-gated (re-run for each phase) |
| `fleet-schema.sql` | `/fleet/` | Trip register, SSFC recon, loans |
| `tally-schema.sql` | `/tally/` | Voucher queue, customer prices, billing |
| `payments-schema.sql` | `/payments/` | Credit queue, aliases, consignment notes |
| `decant-schema.sql` | `/decant/` | Tank state, invoices, decantations, shots |
| `loading-schema.sql` | `/loading/` | Trips, fuel logs, tanker fills |
| `tally-bridge.sql` | Tally Bridge | Voucher state machine, cloud sync |

**Always re-run the schema after pulling changes** — they're written to be idempotent.

### 5. Excel/PDF Integration

- **Master Ledger.xlsm** — Source of truth for customers, POs, payments (Master Paid sheet)
- **Tanker Billing.xlsm** — Quotations, Proforma Invoices, Credit Notes (read by Ledger app)
- **Trip Register.xlsx** — Fleet trip data (uploaded to Fleet app)
- **E-DSR.xlsx / Stock Register.xlsm / DIP Chart.xlsm** — Pump stock data (Register tab in Ledger)
- **PDF Generation**: jsPDF + JSZip (cdnjs) for bills, slips, statements, consignment notes
- **Excel Export**: SheetJS (cdn.sheetjs.com) for `.xlsx` downloads

---

## Key Files to Know

### Configuration (edit these, commit them)

| File | Purpose |
|------|---------|
| `app/config.js` | Indent app Supabase config |
| `decant/config.js` | Decant app Supabase config |
| `ledger/config.js` | Ledger app Supabase config |
| `fleet/config.js` | Fleet app Supabase config |
| `tally/config.js` | Tally app Supabase config |
| `payments/config.js` | Payments app Supabase config |
| `loading/config.js` | Loading app Supabase config |
| `agent/config.py` | Bank parser profiles (ICICI/HDFC regexes) |
| `tank_stock/phone.py` | Tank stock server config (decant project URL) |

### Core Logic (read before modifying)

| File | Purpose |
|------|---------|
| `agent/run.py` | Cloud agent orchestrator (Gmail→queue) |
| `agent/matcher.py` | Fuzzy customer name matcher (ported from pay/) |
| `materialize.py` | Mac: queue → .xlsx for Master Paid |
| `local_agent/mac_agent.py` | Mac daemon: writes to Excel via xlwings |
| `local_agent/poster.py` | Pure post logic (unit tested with fake writer) |
| `tank_stock/auto.py` | Automatic decantation orchestration |
| `tank_stock/decantation.py` | Decantation state machine |
| `tank_stock/service.py` | Oracle server: headless Chrome + FuelTrans |
| `decant/js/core.js` | Decant rules: chambers, planning, variation |
| `decant/js/automation.js` | Screenshot reading + validation |
| `ledger/js/master.js` | Master Ledger reader (sales, payments, POs) |
| `ledger/js/po.js` | PO allocation rule from Bulk sheets |
| `fleet/js/parse.js` | Trip Register workbook parser |
| `fleet/js/analyse.js` | Fleet figures: diesel recon, SSFC, costs |
| `tally/bridge.js` | Tally bridge: voucher queue, XML export |
| `tally/js/vba.js` | Reads macros from Tanker Billing workbook |
| `tally/js/formula.js` | Spreadsheet engine for workbook formulas |

### GitHub Actions Workflows

| Workflow | Schedule | Purpose |
|----------|----------|---------|
| `.github/workflows/payment-agent.yml` | `*/20 * * * *` | Gmail → queue (cloud half) |
| `.github/workflows/iocl-pad-balance.yml` | `7 */3 * * *` + 00:30–02:00 IST | IOCL PAD balance → Payments |
| `.github/workflows/tally-bridge.yml` | Push/PR to tally paths | Tests + Windows installer build |

---

## Testing Strategy

1. **Unit tests for pure logic** (matchers, parsers, date/serial math, financial calculations)
2. **Schema tests** against throwaway local Postgres (`test_*_schema.py`)
3. **Web tests** via `node --test` for JS modules (`tests/*_web/`)
4. **Browser tests** with Playwright for Tally bridge (`test_tally_bridge_browser.py`)
5. **Integration tests** with fake I/O (xlwings, Supabase, Gmail) — see `test_local_agent.py`, `test_run.py`

**Run tests before committing** — especially for money/parsing/branching logic.

---

## Common Tasks

### Add a new bank parser profile

Edit `agent/config.py` — add a new `ParserProfile` with regexes for amount, date, remitter. Test with `python -m pytest tests/test_parser.py -q`.

### Add a new Supabase RPC

1. Add function to the app's schema file in `/supabase/`
2. Add TypeScript types if needed
3. Call from `js/store.js` via `supabase.rpc('function_name', params)`
4. Re-run schema in Supabase SQL Editor
5. Test with `node --test 'tests/*_web/*.test.mjs'`

### Modify decantation rules

Core rules in `decant/js/core.js` (chamber planning, variation calc, density check). Also `tank_stock/decantation.py` for server-side automatic decantation. **Both must stay in sync**.

### Update Tally voucher XML format

Edit `tally/daybook.js` (export) and `tally/bridge.js` (voucher creation). Verify against real Tally export — tests in `tests/test_tally_bridge.py`.

### Add a new app

1. Create folder with `index.html`, `config.js`, `manifest.webmanifest`, `sw.js`, `js/`
2. Create `/supabase/<app>-schema.sql`
3. Follow the glassmorphism theme (CSS variables in `:root`, dark mode via `@media`)
4. Use `esm.sh` for `@supabase/supabase-js`, `cdn.sheetjs.com` for SheetJS
5. Write README.md with setup, daily use, file list
6. Add tests in `tests/<app>_web/`

---

## Important Reminders

- **Never commit secrets** — `.env`, `credentials.json`, `.claude/settings.local.json`, service role keys
- **Config files with anon keys ARE committed** — they're meant to be public
- **Supabase anon key in `config.js` is safe** — RLS limits access
- **Run `graphify update .` after significant edits** — keeps knowledge graph current
- **Re-run schema SQL after pulling** — each app's README says when
- **Test on real device** — PWAs behave differently installed vs browser (iOS print/share, service worker)
- **Ponytail review before PR** — `/ponytail-review` catches common issues

---

## Useful References

- `graphify-out/GRAPH_REPORT.md` — Full architecture report (god nodes, communities, import cycles)
- Each app's `README.md` — Complete setup, daily use, file map, test commands
- `supabase/*.sql` — Authoritative schema + RPCs + RLS
- `.github/workflows/*.yml` — Deployment + cron configuration
## PR Creation Formatting Rule
- When running `gh pr create`, NEVER pass backticks (`\``) or multi-line Markdown inside `--body "..."` on the command line (backticks trigger bash safety scanner prompts).
- Always write the PR description to a temporary file (e.g., `/tmp/pr_body.md`) using the Write tool and run `gh pr create --title "..." --body-file /tmp/pr_body.md`.

## Two-Model Vision-to-550B Rule (Screenshot + URL + Intent)
1. When a prompt includes screenshots alongside the app URL and desired changes, use `nvidia/nemotron-3.5-super-vl-120b-a12b` first to inspect the screenshots, map the URL/route from the URL-to-App Routing Table, match visual details against the requested changes, and output a complete, self-contained **Coding Handoff Brief** containing:
   - Target URL / route and app directory/entry files
   - Exact changes requested by the user
   - Visual findings and marked/affected UI elements from the screenshots
   - Relevant files, Supabase schemas/RPCs, and test commands
2. Instruct the user to run `/clear` and paste the **Coding Handoff Brief** to execute branching, code changes, tests, and PR creation cleanly without carrying image payloads into the 550B text model.
3. If the user asks to proceed directly without `/clear` after an image turn, stay on `nvidia/nemotron-3.5-super-vl-120b-a12b` so image history never triggers a `400` error on the 550B model.

## Repo Architecture & Token-Saving Rule (Graphify)
- Before searching or reading multiple source files to map structure, imports, or dependencies, ALWAYS read `graphify-out/GRAPH_REPORT.md` and query/inspect `graphify-out/graph.json` first instead of broad file-tree or grep scans.
- Use the `.claude/skills/graphify` skill when updating or querying the graph, and include the exact affected files and dependency links in the **Coding Handoff Brief**.

## UI & Interaction Polish Rule (Emil Kowalski Design Skills)
- Whenever modifying UI components, tabs, buttons, layouts, or transitions, use the `emil-design-eng` and `ask-emil` skills from `~/.claude/skills/` to keep interactions crisp, accessible, and layout-shift-free.

<div align="center">
  <img src="src/app/icon.svg" alt="DropDB" width="64" height="64" />
  <h1>DropDB</h1>
  <p>
    <strong>Drop any <code>.sqlite</code>, <code>.db</code>, or <code>.csv</code> into your browser and turn it into a local-first interactive workbench.</strong><br />
    Zero chat walls. Zero uploaded files. Zero rows sent to a server.
  </p>

  <p>
    <a href="#privacy-first-architecture"><img src="https://img.shields.io/badge/SQLite-sql.js%20WASM-111216?style=flat&logo=sqlite&logoColor=white" alt="sql.js WASM" /></a>
    <a href="#architecture"><img src="https://img.shields.io/badge/Generative%20UI-OpenUI%20Lang-111216?style=flat" alt="OpenUI Lang" /></a>
    <a href="#privacy-first-architecture"><img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Rows-1b4332?style=flat" alt="100% Local Rows" /></a>
  </p>

  <p>
    <a href="#key-capabilities">Capabilities</a> ·
    <a href="#privacy-first-architecture">Privacy Model</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#quick-start">Quick Start</a>
  </p>
</div>

<p align="center">
  <img src="public/product-overview.png" alt="DropDB workbench showing messy_crm.sqlite with KPI figures, ARR by plan chart, and editable enterprise accounts table" width="100%" />
</p>

---

## Overview

**DropDB** is a local-first database workbench built for the **Burn the Chat · OpenUI Buildathon** (*Application* track).

Drop a SQLite database or CSV file and DropDB inspects its schema inside a browser Web Worker, streams a tailored four-tab interface (**Overview**, **Explorer**, **Cleanup**, **Schema**) via OpenUI Lang, and hydrates every chart, KPI, table, filter, and cleanup diff by executing SQL **locally in WebAssembly**.

Instead of conversing with a chatbot about your data, the interface itself *is* the workspace — live, cross-filterable, editable, and exportable without a single row ever leaving your machine.

---

## Key Capabilities

- **Drop-to-Workbench Ingestion** — Open `.sqlite`, `.sqlite3`, `.db`, or `.csv` files up to **100 MB** directly in the browser (`sql.js` WASM + PapaParse) with automatic CSV type inference, quoted/spaced identifier support, and three bundled sample databases ready in one click.
- **Streaming Generative UI (`@openuidev/react-lang`)** — `POST /api/workbench` streams an OpenUI Lang program composed of 8 custom components (`Workspace`, `FilterBar`, `KpiCard`, `SqlChart`, `SqlTable`, `MutationCard`, `SchemaMap`, `SqlDrawer`). Multi-chart layouts automatically arrange into aligned equal-height chart bands above full-width tables.
- **Sub-20 ms Local Cross-Filtering** — Clicking any bar, toggling a filter chip, picking a date range, or searching re-runs parameterized SQLite queries in the worker with zero LLM round-trip.
- **Safe Cleanup Mutations & Snapshot Undo** — Proposed `UPDATE` / `DELETE` statements dry-run inside `SAVEPOINT … ROLLBACK` to preview a `Before | After` diff and affected row count before touching data. Destructive actions require hold-to-confirm, and every applied change snapshots the database (`Uint8Array`) for step-by-step **Undo**, **Restore**, **Undo latest**, or **Discard all**.
- **Inline Editing, SQL Inspector & Export** — Edit cells directly in tables (`UPDATE … WHERE rowid = …`), inspect or rewrite any widget's backing SQL live in the bottom dock, and export a real modified binary `.sqlite` (`db.export()`) or filtered `.csv`.
- **In-Place Reshaping & One-Retry SQL Repair** — Use the Action Bar to add charts, adjust metrics, or scan for anomalies without resetting your session. If a generated SQL query fails locally, DropDB sends `{ error, badSql, schemaSummary }` to `/api/sql-fix` once, validates the patch, and retries safely.
- **Keyless / Offline Mode** — Works with zero API keys. When no LLM provider is configured or reachable, DropDB falls back to `buildFallbackProgram()`, a deterministic local workbench with full querying, filtering, editing, undo, and export.

---

## Privacy-First Architecture

DropDB enforces a strict local-rows boundary at three layers:

1. **All parsing and execution stay in the browser.** Files are opened inside a dedicated Web Worker ([`src/workers/sqlite.worker.ts`](src/workers/sqlite.worker.ts)) running `sql.js` (SQLite compiled to WASM) and PapaParse over a typed RPC bridge (`openDb`, `importCsv`, `getSchemaSummary`, `execQuery`, `dryRunMutation`, `applyMutation`, `restoreSnapshot`, `exportDb`).
2. **Only schema metadata and aggregate statistics cross the network.** `getSchemaSummary()` reads `sqlite_master` DDL, `PRAGMA table_info`, and `PRAGMA foreign_key_list`:

   | Field | Sent to `/api/*` | Notes |
   | --- | --- | --- |
   | `ddl` | Yes | Literal `CREATE TABLE` statement |
   | `rowCount` | Yes | `COUNT(*)` per table |
   | `nullCount`, `distinctCount` | Yes | Aggregate column counts |
   | `min`, `max` | Yes | Numeric and temporal columns only (`null` for free text) |
   | `topValues` | Capped (≤ 5) | Only emitted for low-cardinality columns (`distinctCount <= 15`) |
   | Raw rows, emails, PII, file bytes | **Never** | Always stay inside browser memory |

3. **Server routes actively reject row-shaped payloads.** Zod request schemas in [`src/lib/openui/schema.ts`](src/lib/openui/schema.ts) enforce `.strict()` on every object, and `findForbiddenRowKey()` walks the request tree before validation—rejecting any body containing `rows`, `data`, `records`, `rawRows`, `sampleRows`, or `values` with `400 Bad Request`. Users can inspect the exact JSON payload anytime via **What's sent to AI**.

---

## Architecture

```mermaid
flowchart LR
    File["Dropped .sqlite / .db / .csv"] --> Worker["Web Worker\n(sql.js WASM + PapaParse)"]
    Worker -- "DDL + row counts + column stats\n(zero raw rows)" --> Api["Next.js Route Handlers\n/api/workbench · /api/sql-fix"]
    Api -- "Schema-only prompt" --> Llm["LLM Provider\nNebius Token Factory / OpenUI Cloud"]
    Llm -- "Streamed OpenUI Lang" --> Renderer["OpenUI Renderer\n8 Workbench Components"]
    Renderer -- "Local SQL + :params,\nSAVEPOINT dry runs" --> Worker
    Worker -- "db.export() / CSV" --> Export["Updated .sqlite / .csv"]
```

The renderer never receives table data from the server—only components parameterized with SQL strings and `:param` bindings, keeping every workbench live and reusable across any matching database.

---

## Sample Databases

Three ready-to-explore databases ship in [`public/samples/`](public/samples/):

| Sample | File | Tables | Highlights |
| --- | --- | --- | --- |
| **Messy SaaS CRM** | `messy_crm.sqlite` | `accounts`, `contacts`, `invoices` | Duplicate emails, `NULL` ARR, mixed casing, orphan contacts, safe cleanup & undo |
| **E-commerce store** | `ecommerce.sqlite` | `customers`, `products`, `orders`, `order_items` | Multi-table joins, revenue charts, status & channel cross-filtering |
| **Personal finance** | `finances.sqlite` | `accounts`, `categories`, `budgets`, `transactions` | Private local analysis across budgets, spending categories, and uncategorized rows |

---

## Quick Start

### Prerequisites

- **Node.js 20.9+**

### Install & Run

```bash
git clone https://github.com/K4nes/DropDB.git
cd DropDB
npm install
cp .env.example .env.local
npm run dev
```

Open [`http://localhost:3000`](http://localhost:3000) and drop any `.sqlite`, `.db`, or `.csv` file—or open one of the bundled samples.

> **Note:** `public/sql-wasm.wasm` is committed so the worker boots immediately. Run `npm run copy:wasm` after upgrading `sql.js`.

### Environment Variables

Configure `.env.local` (copied from [`.env.example`](.env.example)):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `LLM_PROVIDER` | No | `nebius` | `nebius` (OpenAI-compatible) or `openui` (OpenUI Cloud) |
| `NEBIUS_API_KEY` | For `nebius` | — | Nebius Token Factory API key |
| `NEBIUS_BASE_URL` | No | `https://api.tokenfactory.us-north1.nebius.com/v1/` | OpenAI-compatible base URL |
| `NEBIUS_MODEL` | No | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | Model ID |
| `OPENUI_BASE_URL` | For `openui` | — | OpenUI Cloud endpoint |
| `OPENUI_MODEL` | For `openui` | — | OpenUI model ID |
| `OPENUI_API_KEY` | For `openui` | — | OpenUI Cloud API key |

Leaving API keys empty runs DropDB in **offline / keyless mode** (`/api/workbench` responds `503` with `X-DropDB-Provider: fallback`, and the client renders the deterministic local workbench). Only AI reshaping and SQL self-repair require a configured provider.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js development server (Turbopack) |
| `npm run build` | Build production bundle |
| `npm run start` | Serve production build |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint |
| `npm run copy:wasm` | Copy `sql-wasm.wasm` from `node_modules/sql.js/dist` to `public/` |

---

## Project Structure

```text
.
├── public/
│   ├── logo.svg                  # Standalone monochrome SVG brand mark
│   ├── product-overview.png      # 2× retina workbench preview
│   ├── sql-wasm.wasm             # SQLite WebAssembly binary
│   └── samples/                  # Bundled .sqlite sample databases
├── src/
│   ├── app/
│   │   ├── api/workbench/        # Schema-only OpenUI Lang streaming route
│   │   ├── api/sql-fix/          # One-retry SQL repair route
│   │   ├── workbench/            # /workbench route and layout
│   │   ├── globals.css           # Tailwind 4 theme mappings & component utilities
│   │   ├── icon.svg              # App icon / favicon
│   │   └── page.tsx              # Landing drop route
│   ├── components/
│   │   ├── landing/              # DropLanding & SampleDeepLink
│   │   ├── openui/               # 8 OpenUI components + library registry
│   │   ├── shell/                # PageShell, Topbar, LogoMark / LogoLockup
│   │   ├── ui/                   # Base Button & Select primitives
│   │   └── workbench/            # Overview, Explorer, Cleanup, Schema, IntentCanvas, ActionBar
│   ├── hooks/                    # useLocalSql reactive query & self-heal hook
│   ├── lib/
│   │   ├── db/                   # Sample catalog & fixture builders
│   │   ├── openui/               # Prompt, strict request schemas, streaming, fallback, repair
│   │   ├── sqlite/               # Worker RPC client, loader, CSV import, introspection, spec builder
│   │   ├── export.ts             # Binary .sqlite & CSV downloads
│   │   └── format.ts             # Number, currency, percent, and date/year formatters
│   ├── store/workbench.ts        # Zustand store (session, filters, mutations, snapshots)
│   └── workers/sqlite.worker.ts  # Dedicated sql.js + PapaParse Web Worker
├── docs/DESIGN.md                # Obsidian Studio visual & interaction system notes
└── tokens.css                    # Single source of truth for OKLCH design tokens
```

---

## License

Licensed under the [MIT License](LICENSE).

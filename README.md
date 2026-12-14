# DropDB

**Drop any `.sqlite`, `.db`, or `.csv` into your browser and watch it become a local-first interactive workbench — zero chat walls, zero rows sent to a server.**

Burn The Chat · OpenUI Buildathon — **Application** track.

Design tokens: [tokens.css](tokens.css)

---

## What it does

Drop a database file. DropDB reads its schema, streams a tailored four-tab workbench (`Overview`,
`Explorer`, `Cleanup`, `Schema`), and hydrates every widget with SQL it runs **in your browser**.

There is no chat transcript. Every widget is a live query result: charts, KPI cards, tables, filter
chips, and cleanup cards all bind to SQL, and all of them re-run locally when you click, filter, sort,
or edit.

Nothing in the app uploads a file. The server never receives a row.

---

## Privacy-first architecture

The boundary is enforced in three places.

**1. Parsing and querying stay in the browser.** Uploaded SQLite and CSV files are opened by
`sql.js` (SQLite compiled to WebAssembly) inside a dedicated Web Worker
(`src/workers/sqlite.worker.ts`). CSV files are parsed by PapaParse in that same worker and bulk
inserted into an in-memory table. The worker exposes one typed RPC surface: `openDb`, `importCsv`,
`getSchemaSummary`, `execQuery`, `dryRunMutation`, `applyMutation`, `restoreSnapshot`, `exportDb`.

**2. Only schema and aggregates cross the network.** `getSchemaSummary()` reads `sqlite_master` DDL,
`PRAGMA table_info`, and `PRAGMA foreign_key_list`, then computes per table and per column:

| Field | Contents |
| --- | --- |
| `ddl` | The literal `CREATE TABLE` statement |
| `rowCount` | `COUNT(*)` per table |
| `nullCount`, `distinctCount` | Aggregate counts per column |
| `min`, `max` | Numeric, date, and ISO-date columns only; free text collapses to `null` |
| `topValues` | At most 5 values, only when `distinctCount <= 15` |

Those summaries are the only payloads sent to `/api/workbench` and `/api/sql-fix`. Zero raw rows,
zero samples, zero emails.

**3. The server refuses row-shaped payloads.** The request schemas in `src/lib/openui/schema.ts`
apply `.strict()` to every object, and `findForbiddenRowKey()` walks the entire request body before
validation. A payload containing `rows`, `data`, `records`, `rawRows`, `sampleRows`, or `values`
anywhere in the tree is rejected with `400 Bad Request` naming the offending path. `topValues` is the
single allowed exception, and it is capped at 5 entries.

The SQL repair path follows the same rule: it sends `{ error, badSql, schemaSummary }` and nothing
else.

---

## Architecture

```mermaid
flowchart LR
    File["Dropped .sqlite / .db / .csv"] --> Worker["Web Worker (sql.js WASM + PapaParse)"]
    Worker -- "DDL + row counts + column stats (zero raw rows)" --> Api["Next.js route handlers (/api/workbench, /api/sql-fix)"]
    Api -- "schema-only prompt" --> Llm["LLM provider (Nebius Token Factory / OpenUI Cloud)"]
    Llm -- "streamed OpenUI Lang program" --> Renderer["OpenUI renderer (8 workbench components)"]
    Renderer -- "local SQL + :params, filters, SAVEPOINT dry runs" --> Worker
    Worker -- "db.export()" --> Export["Binary .sqlite / filtered .csv"]
```

The renderer never receives data. It receives components whose props are SQL strings and `:param`
names, so a workbench stays valid for any database with that schema.

---

## Key capabilities

**Drop to workbench.** `.sqlite`, `.sqlite3`, `.db`, and `.csv`, up to 100 MB
(`src/lib/sqlite/loader.ts`), with CSV type inference and quoted/spaced identifier support. Three bundled databases are one click away.

**Streaming generative UI.** `POST /api/workbench` streams an OpenUI Lang program from Nebius Token
Factory or OpenUI Cloud (`@openuidev/react-lang`). Eight custom components are registered in
`src/components/openui/registry.tsx`: `Workspace`, `FilterBar`, `KpiCard`, `SqlChart`, `SqlTable`,
`MutationCard`, `SchemaMap`, `SqlDrawer`. When the provider is unconfigured, offline, or failing,
`buildFallbackProgram()` renders a deterministic workbench from the schema alone.

**Sub-20 ms cross-filtering.** Clicking a chart mark, toggling a filter chip, choosing a date range,
or typing a search re-queries SQLite in the worker. No LLM round-trip, no spinner.

**Safe cleanup mutations with undo.** Every proposed write runs inside `SAVEPOINT … ROLLBACK` first
and shows a `Before | After` diff with an affected-row count. High-risk actions use hold-to-confirm.
Applying a change stores a `Uint8Array` snapshot of the whole database, so the `Session Bar` can
`Undo`, `Restore`, `Undo latest`, or `Discard all`. Cells edit inline through real
`UPDATE … WHERE rowid = …` statements. Export writes a real binary `.sqlite` via `db.export()`, or a
filtered `.csv`.

**In-place reshaping and one-retry SQL repair.** The Action Bar sends
`{ schemaSummary, currentProgram, instruction }` to `/api/workbench`, so natural language adds views
or rearranges the canvas without leaving it. If a generated statement fails locally, DropDB sends the
error, the statement, and the schema to `/api/sql-fix` exactly once, validates the patched SQL, and
retries. A second failure shows a calm inline state instead of looping.

---

## Sample databases

| File | Tables | What it demonstrates |
| --- | --- | --- |
| `public/samples/messy_crm.sqlite` | `accounts`, `contacts`, `invoices` | Duplicate emails, `NULL` ARR, mixed casing, orphan contacts — cleanup and rollback |
| `public/samples/ecommerce.sqlite` | `customers`, `products`, `orders`, `order_items` | Joins, revenue trends, status and channel filters |
| `public/samples/finances.sqlite` | `accounts`, `categories`, `budgets`, `transactions` | Monthly budgets, category spend, uncategorized rows |

---

## Tech stack

| Layer | Package | Version |
| --- | --- | --- |
| Framework | `next` | 16.5.1 |
| UI runtime | `react`, `react-dom` | 19.3.1 |
| Generative UI | `@openuidev/react-lang` | ^1.3.0 |
| OpenUI companion UI | `@openuidev/react-ui` | ^0.20.3 |
| Local SQLite | `sql.js` | ^1.17.0 |
| CSV parsing | `papaparse` | ^5.7.2 |
| Charts | `recharts` | ^3.11.3 |
| Data grid | `@tanstack/react-table` | ^8.21.3 |
| Client state | `zustand` | ^4.5.7 |
| Request validation | `zod` | ^4.6.7 |
| Icons | `lucide-react` | ^1.91.0 |
| Styling | `tailwindcss`, `@tailwindcss/turbopack` | 4.3.3 |
| Language | `typescript` | ^5 |
| Lint | `eslint`, `eslint-config-next` | ^10, 16.5.1 |

`next.config.ts` enables `cacheComponents`, `partialPrefetching`, a Turbopack CSS rule for Tailwind 4,
and explicit response headers for `/sql-wasm.wasm` (`application/wasm`, immutable) and `/samples/*`
(`application/vnd.sqlite3`).

---

## Local setup

Requires Node.js 20.9 or newer (`next` engines).

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000` and drop `public/samples/messy_crm.sqlite`, or pick a sample card.

`public/sql-wasm.wasm` is committed, so the worker loads `/sql-wasm.wasm` immediately. Run
`npm run copy:wasm` after upgrading `sql.js` to refresh that file.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js in development |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run copy:wasm` | Copy `sql-wasm.wasm` from `node_modules/sql.js/dist` into `public/` |

### Environment variables

Copy `.env.example` to `.env.local`. The file is gitignored; `.env.example` is the committed
template.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `LLM_PROVIDER` | no | `nebius` | `nebius` or `openui`; any other value resolves to Nebius |
| `NEBIUS_API_KEY` | yes for `nebius` | — | Token Factory API key |
| `NEBIUS_BASE_URL` | no | `https://api.tokenfactory.us-north1.nebius.com/v1/` | OpenAI-compatible base URL |
| `NEBIUS_MODEL` | no | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | Model id |
| `OPENUI_BASE_URL` | yes for `openui` | — | OpenUI Cloud endpoint |
| `OPENUI_MODEL` | yes for `openui` | — | OpenUI model id |
| `OPENUI_API_KEY` | yes for `openui` | — | OpenUI Cloud key |

Provider selection lives in `src/app/api/workbench/route.ts` and `src/app/api/sql-fix/route.ts`.
`LLM_PROVIDER=openui` needs all three `OPENUI_*` values; if any is empty the route answers `503`.

### Offline and keyless mode

DropDB works without an API key. When no provider is configured, or the upstream call fails,
`/api/workbench` responds `503` with `X-DropDB-Provider: fallback` and the client renders
`buildFallbackProgram()` — a deterministic workbench built from the schema summary. Every local
feature still works: filtering, charts, tables, cell edits, cleanup dry runs, undo, and export. SQL
self-healing is the only capability that needs a provider.

---

## Checks

```bash
npx tsc --noEmit
npm run lint
npm run build
```

---

## Deploying to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Keep the detected framework preset **Next.js**. No `vercel.json` is required.
4. Add environment variables for **Production** and **Preview**:
   - `LLM_PROVIDER=nebius` and `NEBIUS_API_KEY=…` (optional: `NEBIUS_BASE_URL`, `NEBIUS_MODEL`), or
   - `LLM_PROVIDER=openui` and all three of `OPENUI_BASE_URL`, `OPENUI_MODEL`, `OPENUI_API_KEY`.
5. Deploy. After changing any environment variable, redeploy so route handlers pick it up.
6. Open the deployment and load a sample database to confirm the workbench renders.

`public/sql-wasm.wasm` ships as a static asset, so no cross-origin isolation headers are needed.

---

## Project layout

```
src/app/                 Routes: page shell, /api/workbench, /api/sql-fix
src/components/openui/   The 8 registered workbench components and registry
src/components/workbench/ Views: Overview, Explorer, Cleanup, Schema, ActionBar
src/lib/sqlite/          Worker client, loader, CSV ingestion, introspection, types
src/lib/openui/          Prompt, request schema, stream client, fallback builder, repair
src/lib/db/              In-memory sample fixtures and workbench specs
src/store/workbench.ts   Zustand store: filters, sessions, mutations, snapshots
src/workers/             sql.js Web Worker
public/samples/          Bundled .sqlite databases
```

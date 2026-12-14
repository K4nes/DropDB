# AGENTS.md — DropDB

Instructions for coding agents working in this repository.

---

## Project Overview

**DropDB** is a local-first SQLite and CSV workbench built with **Next.js 16**, **React 19**, **Tailwind CSS 4**, **Zustand**, **`sql.js` (SQLite WASM)**, and **OpenUI Lang (`@openuidev/react-lang`)**.

Users drop a `.sqlite`, `.db`, or `.csv` file (up to 100 MB) in the browser; a Web Worker parses and queries it locally while `/api/workbench` streams a schema-derived OpenUI Lang program that renders interactive KPIs, charts, editable tables, cleanup dry-runs, and schema inspection.

---

## Architecture Map

| Path | Responsibility |
| --- | --- |
| `src/workers/sqlite.worker.ts` | Dedicated Web Worker running `sql.js` WASM + PapaParse (`openDb`, `importCsv`, `getSchemaSummary`, `execQuery`, `dryRunMutation`, `applyMutation`, `restoreSnapshot`, `exportDb`). |
| `src/lib/sqlite/` | Typed worker client (`client.ts`), file loader (`loader.ts`), CSV ingestion (`csv.ts`), schema introspection (`introspect.ts`), session persistence (`persistence.ts`), and deterministic workbench spec builder (`workbench-spec.ts`). |
| `src/lib/openui/` | OpenUI Lang prompt (`prompt.ts`), strict request validation + forbidden-key guard (`schema.ts`), streaming client (`stream.ts`), deterministic offline fallback (`fallback.ts`), and SQL repair validator (`repair.ts`). |
| `src/app/api/workbench/route.ts` | Streams OpenUI Lang from Nebius Token Factory (`LLM_PROVIDER=nebius`, default) or OpenUI Cloud (`LLM_PROVIDER=openui`); returns `503` with `X-DropDB-Provider: fallback` when unconfigured. |
| `src/app/api/sql-fix/route.ts` | One-retry schema-only SQL repair endpoint (`{ error, badSql, schemaSummary }`). |
| `src/components/openui/registry.tsx` | Registers the 8 OpenUI components (`Workspace`, `FilterBar`, `KpiCard`, `SqlChart`, `SqlTable`, `MutationCard`, `SchemaMap`, `SqlDrawer`) and manages adaptive chart/table layouts. |
| `src/components/workbench/` | Route views and workspace chrome (`OverviewView`, `ExplorerView`, `CleanupView`, `SchemaView`, `IntentCanvas`, `ActionBar`, `DatasetHeader`, `SchemaPayloadModal`). |
| `src/components/shell/` | `PageShell`, `Topbar`, and reusable brand SVG system (`LogoMark`, `LogoLockup`, `DROPDB_MARK_PATHS`). |
| `src/store/workbench.ts` | Zustand store for worker lifecycle, active filters, OpenUI streaming state, SQL overrides, mutation history, and `Uint8Array` undo snapshots. |
| `tokens.css` & `src/app/globals.css` | Single OKLCH design-token source (`tokens.css`) mapped into Tailwind 4 `@theme inline` (`globals.css`). |

---

## Non-Negotiable Invariants

1. **Zero raw rows leave the browser.**
   - Never send uploaded file bytes, table rows, sample rows, emails, or user PII to `/api/workbench`, `/api/sql-fix`, or any external endpoint.
   - Preserve `.strict()` Zod schemas and `findForbiddenRowKey()` in `src/lib/openui/schema.ts` (only `topValues` capped at ≤ 5 for low-cardinality columns is permitted).
2. **Local-first SQL execution.**
   - All reads, cross-filters, sorting, cell edits (`UPDATE … WHERE rowid = …`), `SAVEPOINT … ROLLBACK` dry runs, snapshot undo/restore, and `.sqlite`/`.csv` exports must execute in `src/workers/sqlite.worker.ts`. Never round-trip filtering through the server.
3. **OpenUI components receive SQL, never data.**
   - Widgets registered in `src/components/openui/registry.tsx` receive SQL strings and `:param` bindings, then execute locally via `useLocalSql`.
   - Always keep keyless/offline mode (`buildFallbackProgram()`) working end to end without an API key.
4. **Next.js 16 configuration constraints.**
   - `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. Do **not** add `export const dynamic = "force-dynamic"` to route handlers (rejected under Cache Components).
   - `public/sql-wasm.wasm` is a committed static asset; run `npm run copy:wasm` if upgrading `sql.js`.
   - Use `preload` instead of deprecated `priority` on `next/image`. For dark-mode UI screenshots like `public/product-overview.png`, prefer static import + `unoptimized` so text isn't smeared by lossy downscaling.
5. **Formatting & data-grid correctness.**
   - Bare 4-digit years (e.g. `"2006"`, `release_year`) must stay `"2006"`—never format them as `"Jan 1, 2006"` or treat `year` columns as calendar date filters (`src/lib/format.ts`, `introspect.ts`, `csv.ts`, `workbench-spec.ts`).
   - Primary/foreign keys (`id`, `*_id`) render left-aligned `mono` without comma grouping.
   - Numeric readouts and cells use `.num` (`tabular-nums`).

---

## Design Engineering & UI Rules

Reference [`docs/DESIGN.md`](docs/DESIGN.md) and [`tokens.css`](tokens.css) before changing visual primitives:

- **Group with space, not decorative dividers:** Do not add vertical hairline separators (`.vsep`), middle dots (`·`), stacked header + `thead` double borders, or gratuitous `ArrowRight` / `ArrowUpRight` icons on buttons or cards.
- **Adaptive OpenUI canvas (`WorkspaceWidget`):**
  - `1 chart + table(s)`: side-by-side `4fr / 8fr` with `items-stretch` (no dead vertical gap under short charts).
  - `2+ charts + table(s)`: group all charts into one equal-height band (`2-col` for 2/4 charts, `3-col` for 3/5+ charts) and render tables full-width underneath so wide dropped-DB tables aren't truncated.
- **Brand mark reuse:** Use `LogoMark` or `LogoLockup` from `src/components/shell/LogoMark.tsx` (pure negative-space `currentColor` paths, zero `<mask>`/`<defs>` IDs, zero background-color overlay rects). Keep `src/app/icon.svg` and `public/logo.svg` in sync if mark geometry changes.
- **Accessibility & motion:** Preserve `prefers-reduced-motion` handling, `:focus-visible` outlines, keyboard navigation in `Select` / `SqlDrawer` / `SchemaPayloadModal`, and hold-to-confirm safety on high-risk `MutationCard` actions.

---

## Commands & Verification

```bash
npm run dev        # Start Next.js dev server on http://localhost:3000
npm run typecheck  # TypeScript check (tsc --noEmit)
npm run lint       # ESLint check
npm run build      # Production build (avoid running concurrently with an active `next dev` using .next)
npm run copy:wasm  # Refresh public/sql-wasm.wasm after upgrading sql.js
```

Before concluding any code change:
- Run `npm run typecheck` and `npm run lint` and confirm zero errors and zero warnings.
- For UI changes, verify rendered output on desktop (`1440×900`) and mobile (`390×844`) with zero console/page errors.

---

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

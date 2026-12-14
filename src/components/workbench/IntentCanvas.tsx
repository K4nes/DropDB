"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { SchemaMap, schemaToCards } from "@/components/openui/SchemaMap";
import { Button } from "@/components/ui/button";
import { SchemaPayloadModal } from "@/components/workbench/SchemaPayloadModal";
import { useLocalSql } from "@/hooks/useLocalSql";
import { cn, fmtNumber } from "@/lib/format";
import { quoteIdent } from "@/lib/sqlite/introspect";
import { buildIntentLenses } from "@/lib/sqlite/workbench-spec";
import { useWorkbench } from "@/store/workbench";

const AUTO_BUILD_PROMPT =
  "Build an executive overview of the primary tables, key metrics, breakdown chart, and recent records";

const PREVIEW_ROW_LIMIT = 5;
const PREVIEW_COLUMN_LIMIT = 6;

function pluralize(count: number, noun: string): string {
  return count === 1 ? noun : `${noun}s`;
}

/** SQL `null` stays visibly different from the string "null", so empty cells read as empty. */
function previewValue(value: string | number | null | undefined): ReactNode {
  if (value === null || value === undefined) {
    return (
      <span className="rounded-cap bg-[var(--bg-subtle-fill)] px-1.5 py-[1px] font-mono type-micro text-[var(--text-muted)]">
        null
      </span>
    );
  }
  if (typeof value === "number") return <span className="num">{String(value)}</span>;
  return value;
}

export function IntentCanvas() {
  const router = useRouter();
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const workerSchema = useWorkbench((state) => state.workerSchema);
  const workbenchSpec = useWorkbench((state) => state.workbenchSpec);
  const workerError = useWorkbench((state) => state.workerError);
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const sampleId = useWorkbench((state) => state.sampleId);
  const generateFromIntent = useWorkbench((state) => state.generateFromIntent);
  const setTab = useWorkbench((state) => state.setTab);
  const setActiveTable = useWorkbench((state) => state.setActiveTable);
  const goHome = useWorkbench((state) => state.goHome);

  const [value, setValue] = useState("");
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);

  // Hooks run before the early returns so the preview never changes hook order.
  const previewTable = workbenchSpec?.primaryTable || workerSchema?.tables[0]?.name || "";
  const preview = useLocalSql(
    previewTable === "" ? null : `SELECT * FROM ${quoteIdent(previewTable)} LIMIT ${PREVIEW_ROW_LIMIT}`,
  );
  const previewColumns = preview.columns.slice(0, PREVIEW_COLUMN_LIMIT);
  const previewRows = preview.data.slice(0, PREVIEW_ROW_LIMIT);
  const showPreview =
    previewTable !== "" && previewColumns.length > 0 && previewRows.length > 0;

  if (workerStatus === "error") {
    return (
      <section className="panel rounded-card px-5 py-8">
        <p role="alert" className="type-compact text-[var(--danger)]">
          {workerError ?? "This database could not be opened."}
        </p>
        <Button
          tone="secondary"
          size="md"
          className="mt-4"
          onClick={() => {
            goHome();
            router.push("/");
          }}
        >
          Back to landing
        </Button>
      </section>
    );
  }

  if (workerStatus === "loading" || workerSchema === null) {
    return (
      <section
        aria-busy="true"
        className="panel rounded-card px-5 py-10 text-center"
      >
        <p role="status" className="type-compact text-[var(--text-muted)]">
          Opening database locally…
        </p>
      </section>
    );
  }

  const cards = schemaToCards(workerSchema);
  const lenses = buildIntentLenses(workerSchema, fileLabel ?? "database.sqlite", sampleId);

  return (
    <div className="space-y-6">
      <div className="panel flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel px-3.5 py-2.5">
        <span className="max-w-full truncate font-mono type-compact text-[var(--text-primary)]">
          {fileLabel ?? "database.sqlite"}
        </span>
        <span className="vsep" aria-hidden />
        <span className="num font-mono type-micro text-[var(--text-secondary)]">
          {fmtNumber(workerSchema.tables.length)} {pluralize(workerSchema.tables.length, "table")}
        </span>
        <span className="vsep" aria-hidden />
        <span className="num font-mono type-micro text-[var(--text-secondary)]">
          {fmtNumber(workerSchema.totalRows)} {pluralize(workerSchema.totalRows, "row")}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button tone="ghost" size="sm" onClick={() => setSchemaModalOpen(true)}>
            What&apos;s sent to AI
          </Button>
          <Button tone="ghost" size="sm" onClick={() => setTab("explorer")}>
            Browse tables
          </Button>
        </div>
      </div>

      <div>
        <h1 className="text-[1.5rem] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--text-primary)] sm:text-[1.75rem]">
          What do you want to explore?
        </h1>
        <p className="mt-1.5 type-body text-[var(--text-secondary)]">
          Pick a starting view or describe what you need. Queries run locally on your data.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim() === "") return;
          void generateFromIntent(value);
        }}
        className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
      >
        <div className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-panel border border-transparent bg-[var(--bg-surface)] px-3.5 shadow-[var(--shadow-surface)] focus-within:shadow-[0_0_0_2px_var(--accent)]">
          <Sparkles size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-label="Describe what you want to explore"
            placeholder="Chart revenue by country, or find duplicate emails…"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-[0.875rem] sm:leading-[1.45]"
          />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button type="submit" tone="primary" size="md" disabled={value.trim() === ""}>
            Build workbench
          </Button>
          <Button
            type="button"
            tone="secondary"
            size="md"
            onClick={() => void generateFromIntent(AUTO_BUILD_PROMPT, { targetTab: "overview" })}
          >
            Auto-build overview
          </Button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {lenses.map((lens) => (
          <button
            key={lens.id}
            type="button"
            onClick={() => void generateFromIntent(lens.prompt, { targetTab: lens.targetTab })}
            className="press group flex flex-col items-start rounded-card border border-transparent bg-[var(--bg-surface)] p-4 text-left shadow-[var(--shadow-surface)] hover:bg-[var(--bg-elevated)] hover:shadow-[var(--shadow-border-hover)]"
          >
            <span className="type-body font-medium text-[var(--text-primary)]">{lens.title}</span>
            <span className="mt-1.5 type-compact leading-[1.45] text-[var(--text-secondary)]">
              {lens.description}
            </span>
            <span className="mt-3 inline-flex items-center gap-1 type-micro text-[var(--text-muted)] transition-colors duration-150 group-hover:text-[var(--text-secondary)]">
              {lens.targetTab === "cleanup" ? "Scan" : "Build"}
              <ArrowUpRight size={12} strokeWidth={2} aria-hidden />
            </span>
          </button>
        ))}
      </div>

      {showPreview ? (
        <section className="panel overflow-hidden rounded-card">
          <header className="flex min-h-[42px] items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="type-compact font-medium text-[var(--text-primary)]">Sample rows</span>
              <span className="vsep" aria-hidden />
              <span className="truncate font-mono type-micro text-[var(--text-muted)]">
                {previewTable}
              </span>
            </div>
            <Button
              tone="ghost"
              size="sm"
              onClick={() => {
                setActiveTable(previewTable);
                setTab("explorer");
              }}
            >
              Open in Explorer
            </Button>
          </header>

          <div className="scroll-slim overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-hairline)]">
                  {previewColumns.map((column) => (
                    <th
                      key={column}
                      scope="col"
                      className="whitespace-nowrap px-4 py-1.5 type-micro font-normal text-[var(--text-muted)]"
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewRows.map((row, index) => (
                  <tr
                    key={`${index}:${previewTable}`}
                    className="border-b border-[var(--border-hairline)] last:border-b-0"
                  >
                    {previewColumns.map((column, columnIndex) => (
                      <td
                        key={column}
                        className={cn(
                          "max-w-[220px] truncate whitespace-nowrap px-4 py-1.5 type-compact text-[var(--text-secondary)]",
                          columnIndex === 0 && "font-medium text-[var(--text-primary)]",
                        )}
                      >
                        {previewValue(row[column])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.columns.length > PREVIEW_COLUMN_LIMIT ? (
            <p className="border-t border-[var(--border-hairline)] px-4 py-2 type-micro text-[var(--text-muted)]">
              Showing {PREVIEW_COLUMN_LIMIT} of {preview.columns.length} columns
            </p>
          ) : null}
        </section>
      ) : null}

      {cards.length > 0 ? (
        <div className="space-y-3">
          <h2 className="type-compact font-medium text-[var(--text-secondary)]">Tables in this database</h2>
          <SchemaMap
            cards={cards}
            active=""
            onSelect={(table) => {
              setActiveTable(table);
              setTab("explorer");
            }}
          />
        </div>
      ) : null}

      <SchemaPayloadModal
        open={schemaModalOpen}
        onClose={() => setSchemaModalOpen(false)}
      />
    </div>
  );
}

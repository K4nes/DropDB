"use client";

import { useState } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import { SchemaMap, schemaToCards } from "@/components/openui/SchemaMap";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { useWorkbench } from "@/store/workbench";

export function SchemaView() {
  const spec = useWorkbench((state) => state.workbenchSpec);
  const schema = useWorkbench((state) => state.workerSchema);
  const status = useWorkbench((state) => state.workerStatus);
  const activeTable = useWorkbench((state) => state.activeTable);
  const setActiveTable = useWorkbench((state) => state.setActiveTable);
  const [copied, setCopied] = useState(false);

  const cards = schemaToCards(schema);
  const table = activeTable || spec?.explorer.defaultTable || cards[0]?.name || "";
  const active = schema?.tables.find((entry) => entry.name === table) ?? schema?.tables[0];
  const relations =
    schema?.tables.flatMap((entry) =>
      entry.foreignKeys.map((key) => ({
        id: `${entry.name}.${key.column}`,
        from: `${entry.name}.${key.column}`,
        to: `${key.refTable}.${key.refColumn}`,
      })),
    ) ?? [];

  function copyDdl() {
    if (!active) return;
    void navigator.clipboard?.writeText(active.ddl).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_400);
  }

  return (
    <div className="space-y-6">
      {cards.length > 0 ? (
        <SchemaMap cards={cards} active={table} onSelect={setActiveTable} />
      ) : (
        <section className="panel rounded-card px-4 py-6">
          <p className="type-compact text-[var(--text-muted)]">
            {status === "ready" ? "This database has no tables yet." : "Reading the database schema…"}
          </p>
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
        <section className="panel overflow-hidden rounded-card">
          <header className="flex min-h-[46px] items-center px-4 py-2">
            <h2 className="type-heading font-medium tracking-[-0.01em] text-[var(--text-primary)]">
              Relations
            </h2>
          </header>
          <div className="space-y-2.5 border-t border-[var(--border-hairline)] px-4 py-3.5">
            {relations.map((relation) => (
              <div key={relation.id} className="flex items-center gap-2 font-mono type-micro">
                <span className="truncate text-[var(--text-secondary)]" title={relation.from}>
                  {relation.from}
                </span>
                <ArrowRight
                  size={12}
                  strokeWidth={2}
                  aria-hidden
                  className="shrink-0 text-[var(--text-disabled)]"
                />
                <span className="truncate text-[var(--text-muted)]" title={relation.to}>
                  {relation.to}
                </span>
              </div>
            ))}
            {relations.length === 0 ? (
              <p className="type-micro text-[var(--text-muted)]">No foreign keys in this database</p>
            ) : null}
          </div>
        </section>

        <section className="panel overflow-hidden rounded-card">
          <header className="flex min-h-[46px] flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2">
            <h2 className="min-w-0 truncate type-heading font-medium tracking-[-0.01em] text-[var(--text-primary)]">
              {active ? `CREATE TABLE ${active.name}` : "Table DDL"}
            </h2>
            <div className="ml-auto">
              <Button tone="ghost" size="sm" onClick={copyDdl} disabled={!active}>
                <span key={copied ? "copied" : "copy"} className="blur-swap inline-flex items-center gap-1.5">
                  {copied ? (
                    <Check size={12} strokeWidth={2.2} aria-hidden className="text-[var(--safe)]" />
                  ) : (
                    <Copy size={12} strokeWidth={2} aria-hidden />
                  )}
                  {copied ? "Copied" : "Copy SQL"}
                </span>
              </Button>
            </div>
          </header>
          <pre
            className={cn(
              "scroll-slim overflow-auto border-t border-[var(--border-hairline)] px-4 py-3.5",
              "sql-code font-mono type-compact leading-[1.65] text-[var(--text-secondary)]",
            )}
          >
            {active?.ddl ?? ""}
          </pre>
        </section>
      </div>
    </div>
  );
}

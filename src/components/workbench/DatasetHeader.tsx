"use client";

import { fmtNumber } from "@/lib/format";
import { useWorkbench } from "@/store/workbench";

/**
 * States what is loaded before the page asks anything of you, as one plain sentence
 * instead of a row of label/value fragments.
 */
export function DatasetHeader({ title }: { title: string }) {
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const schema = useWorkbench((state) => state.workerSchema);
  const tables = schema?.tables.length ?? 0;
  const rows = schema?.totalRows ?? 0;

  return (
    <header className="pb-5">
      <h1 className="truncate text-[1.25rem] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)]">
        {title}
      </h1>
      <p className="mt-1 type-compact text-[var(--text-muted)]">
        <span className="font-mono text-[var(--text-secondary)]">{fileLabel ?? "database"}</span> has{" "}
        <span className="num">{fmtNumber(tables)}</span> {tables === 1 ? "table" : "tables"} and{" "}
        <span className="num">{fmtNumber(rows)}</span> {rows === 1 ? "row" : "rows"}, queried in your
        browser.
      </p>
    </header>
  );
}

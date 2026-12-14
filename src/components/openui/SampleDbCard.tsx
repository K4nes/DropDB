"use client";

import type { SampleMeta } from "@/lib/db/types";

/** One sample database as a quiet full-width row: hover fill is the affordance, not an arrow. */
export function SampleDbCard({ sample, onSelect }: { sample: SampleMeta; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-center gap-4 rounded-panel px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--bg-surface)] focus-visible:bg-[var(--bg-surface)]"
    >
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate type-body font-medium text-[var(--text-primary)]">{sample.name}</span>
          <span className="hidden shrink-0 font-mono type-micro text-[var(--text-muted)] sm:inline">
            {sample.file}
          </span>
        </span>
        <span className="mt-0.5 block type-compact text-[var(--text-muted)]">{sample.description}</span>
      </span>
      <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
        {sample.rowsLabel} rows
      </span>
    </button>
  );
}

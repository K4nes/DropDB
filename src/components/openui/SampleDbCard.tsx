"use client";

import { ArrowUpRight } from "lucide-react";
import type { SampleMeta } from "@/lib/db/types";

export function SampleDbCard({ sample, onSelect }: { sample: SampleMeta; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="press group flex flex-col items-start rounded-card border border-transparent bg-[var(--bg-surface)] p-4 text-left shadow-[var(--shadow-surface)] hover:bg-[var(--bg-elevated)] hover:shadow-[var(--shadow-border-hover)]"
    >
      <span className="flex w-full items-baseline justify-between gap-3">
        <span className="truncate type-body font-medium text-[var(--text-primary)]">{sample.name}</span>
        <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
          {sample.rowsLabel}
        </span>
      </span>
      <span className="mt-1 truncate font-mono type-micro text-[var(--text-muted)]">{sample.file}</span>
      <span className="mt-3 type-compact leading-[1.45] text-[var(--text-secondary)]">
        {sample.description}
      </span>
      <span className="mt-3 inline-flex items-center gap-1 type-micro text-[var(--text-muted)] transition-colors duration-150 group-hover:text-[var(--text-secondary)]">
        Open
        <ArrowUpRight size={11} strokeWidth={2} aria-hidden />
      </span>
    </button>
  );
}

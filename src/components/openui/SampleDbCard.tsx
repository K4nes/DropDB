"use client";

import { ArrowUpRight } from "lucide-react";
import type { SampleMeta } from "@/lib/db/types";

export function SampleDbCard({ sample, onSelect }: { sample: SampleMeta; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="press group flex w-full items-baseline gap-4 border-t border-[var(--border-hairline)] py-3 text-left last:border-b"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2.5">
          <span className="truncate type-body font-medium text-[var(--text-primary)]">
            {sample.name}
          </span>
          <span className="shrink-0 font-mono type-micro text-[var(--text-muted)]">
            {sample.file}
          </span>
        </span>
        <span className="mt-1 block type-micro text-[var(--text-muted)]">{sample.description}</span>
      </span>
      <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
        {sample.rowsLabel}
      </span>
      <ArrowUpRight
        size={13}
        strokeWidth={1.75}
        aria-hidden
        className="shrink-0 text-[var(--text-disabled)] transition-colors duration-150 group-hover:text-[var(--text-primary)]"
      />
    </button>
  );
}
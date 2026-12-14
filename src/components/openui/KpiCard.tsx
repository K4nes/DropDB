"use client";

import { Code2, TrendingDown, TrendingUp } from "lucide-react";
import { cn, fmtPercent } from "@/lib/format";

export interface KpiCardProps {
  label: string;
  value: string;
  delta?: number | null;
  subtext?: string;
  sql: string;
  align?: "left" | "right";
  healing?: boolean;
  error?: string | null;
  onOpen: () => void;
  onInspectSql?: () => void;
}

export function KpiCard({
  label,
  value,
  delta = null,
  subtext,
  sql,
  align = "left",
  healing = false,
  error = null,
  onOpen,
  onInspectSql,
}: KpiCardProps) {
  const needsAttention = !healing && Boolean(error);
  const statusText = healing ? "Adjusting query…" : needsAttention ? "Query needs attention" : null;
  const openInspector = needsAttention && onInspectSql !== undefined ? onInspectSql : onOpen;

  return (
    <button
      type="button"
      onClick={openInspector}
      aria-busy={healing || undefined}
      aria-label={`${label}, ${value}. ${
        needsAttention ? "Query needs attention. Inspect SQL" : healing ? "Adjusting query" : "Open SQL inspector"
      }`}
      className="kpi group relative block w-full text-left"
    >
      <span className="flex items-center gap-1.5 type-compact text-[var(--text-secondary)]">
        {label}
        <Code2
          size={12}
          strokeWidth={1.75}
          aria-hidden
          className="shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
        />
      </span>

      <span className="num mt-2.5 block type-metric font-semibold leading-[1.05] tracking-[-0.035em] text-[var(--text-primary)]">
        {value}
      </span>

      <span className="mt-2 flex h-[18px] items-center gap-1.5 type-micro">
        {statusText !== null ? (
          <span className="truncate text-[var(--text-muted)]">{statusText}</span>
        ) : delta !== null ? (
          <>
            {delta >= 0 ? (
              <TrendingUp size={12} strokeWidth={2} aria-hidden className="text-[var(--safe)]" />
            ) : (
              <TrendingDown size={12} strokeWidth={2} aria-hidden className="text-[var(--danger)]" />
            )}
            <span className={cn("num", delta >= 0 ? "text-[var(--safe)]" : "text-[var(--danger)]")}>
              {fmtPercent(delta)}
            </span>
            <span className="hidden text-[var(--text-muted)] sm:inline">vs previous period</span>
          </>
        ) : (
          <span className="truncate text-[var(--text-muted)]">{subtext}</span>
        )}
      </span>

      <span
        aria-hidden
        className={cn(
          "kpi-tip pointer-events-none absolute top-[calc(100%+10px)] z-30 hidden w-[300px] rounded-panel border border-transparent bg-[var(--bg-elevated)] px-3 py-2.5 text-left shadow-[var(--shadow-popover)] sm:block",
          align === "right" ? "right-0" : "left-0",
        )}
      >
        <pre className="sql-code whitespace-pre-wrap font-mono type-micro leading-[1.65] text-[var(--text-secondary)]">
          {sql}
        </pre>
      </span>
    </button>
  );
}

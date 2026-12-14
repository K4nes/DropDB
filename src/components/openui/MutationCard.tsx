"use client";

import { useId, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import type { DryRunResult, SqlRow } from "@/lib/sqlite/types";
import type { SqlMutationSpec } from "@/lib/sqlite/workbench-spec";

export interface MutationCardProps {
  spec: SqlMutationSpec;
  dryRun: DryRunResult | null;
  dryRunError?: string | null;
  applied: boolean;
  appliedDetail?: string;
  mutating: boolean;
  onApply: () => void;
  onUndo: () => void;
  onViewSql: () => void;
}

const RISK_LABEL = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
} as const;

const RISK_TONE = {
  low: "text-[var(--text-secondary)]",
  medium: "text-[var(--warn)]",
  high: "text-[var(--danger)]",
} as const;

function isMoney(key: string): boolean {
  return /arr|amount|total|price|usd|revenue|spend|balance|fee/i.test(key);
}

function isDate(key: string): boolean {
  return /_at$|date|time/i.test(key);
}

function renderValue(key: string, value: string | number | null | undefined) {
  if (value === null || value === undefined) {
    return <span className="font-mono type-micro text-[var(--text-muted)]">null</span>;
  }
  const numericValue = Number(value);
  if (isMoney(key) && Number.isFinite(numericValue)) {
    return <span className="num">{fmtMoney(numericValue)}</span>;
  }
  if (isDate(key)) return <span className="whitespace-nowrap">{fmtDate(String(value))}</span>;
  if (typeof value === "number" && Number.isFinite(value)) {
    return <span className="num">{fmtNumber(value)}</span>;
  }
  return <span className="block truncate">{String(value)}</span>;
}

/** Stable identity for diffing dry-run rows, even for tables without a primary key. */
function rowKey(row: SqlRow): string {
  const candidate = row.__rowid ?? row.id;
  if (typeof candidate === "number" || typeof candidate === "string") return `id:${candidate}`;
  return `row:${JSON.stringify(row)}`;
}

export function MutationCard({
  spec,
  dryRun,
  dryRunError = null,
  applied,
  appliedDetail,
  mutating,
  onApply,
  onUndo,
  onViewSql,
}: MutationCardProps) {
  const affected = dryRun?.affectedRows ?? null;
  const impactLabel =
    affected === null ? "—" : spec.diff === "removed" ? `-${fmtNumber(affected)} rows` : `${fmtNumber(affected)} rows`;
  const holdLabel =
    affected === null
      ? spec.holdVerb === "delete"
        ? "Hold to delete"
        : "Hold to apply"
      : `${spec.holdVerb === "delete" ? "Hold to delete" : "Hold to apply"} ${fmtNumber(affected)} ${spec.holdNoun ?? "rows"}`;
  const stateLabel = appliedDetail ?? impactLabel;

  const beforeRows = dryRun?.beforeSample ?? [];
  const afterRows = dryRun?.afterSample ?? [];
  const afterKeys = new Set(afterRows.map(rowKey));
  // Sample rows arrive in milliseconds, so the human-readable diff leads without any click.
  const showDiff = !applied && beforeRows.length > 0 && spec.columns.length > 0;
  const [sqlExpanded, setSqlExpanded] = useState<boolean | null>(null);
  const showSql = sqlExpanded ?? (!showDiff || dryRunError !== null);
  const showPending = !applied && dryRun === null && dryRunError === null;
  const sqlId = useId();
  const hasBody = showPending || dryRunError !== null || showDiff || showSql;
  const actionsDisabled = mutating || (affected === null && !applied);

  return (
    <article className="panel overflow-hidden rounded-card">
      <header className="flex flex-wrap items-start gap-3 px-4 py-3.5 sm:gap-6">
        <div className="min-w-0 flex-1">
          <h3 className="type-body font-medium tracking-[-0.005em] text-[var(--text-primary)]">
            {spec.title}
          </h3>
          <p className="mt-1 type-micro leading-[1.45] text-[var(--text-muted)]">{spec.description}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2 pt-0.5 type-micro">
          {applied ? (
            <>
              <span className="inline-flex items-center gap-1 text-[var(--safe)]">
                <Check size={12} strokeWidth={2.2} aria-hidden />
                Applied
              </span>
              <span className="vsep" aria-hidden />
              <span className="num font-mono text-[var(--text-secondary)]">{stateLabel}</span>
            </>
          ) : (
            <>
              <span className={cn("inline-flex items-center gap-1", RISK_TONE[spec.risk])}>
                <AlertTriangle size={12} strokeWidth={2.2} aria-hidden />
                {RISK_LABEL[spec.risk]}
              </span>
              <span className="vsep" aria-hidden />
              <span className="num font-mono text-[var(--text-secondary)]">{impactLabel}</span>
            </>
          )}
        </div>
      </header>

      <div className={cn("px-4 pb-3.5", !hasBody && "hidden")}>
        {showPending ? (
          <p className="type-micro text-[var(--text-muted)]">Checking the affected rows…</p>
        ) : null}

        {dryRunError !== null ? (
          <p role="alert" className="type-micro text-[var(--danger)]">
            {dryRunError}
          </p>
        ) : null}

        {showDiff ? (
          <div
            className={cn(
              "grid grid-cols-1 items-start gap-2",
              dryRunError !== null ? "mt-2" : "mt-0",
              afterRows.length > 0 && "lg:grid-cols-2",
            )}
          >
            <DiffPanel
              label="Before"
              rows={beforeRows.map((row) => ({
                row,
                removed: spec.diff === "removed" && !afterKeys.has(rowKey(row)),
              }))}
              columns={spec.columns}
              showState={spec.diff === "removed"}
            />
            {afterRows.length > 0 ? (
              <DiffPanel
                label="After"
                rows={afterRows.map((row) => ({ row, removed: false }))}
                columns={spec.columns}
                showState={spec.diff === "removed"}
              />
            ) : null}
          </div>
        ) : null}

        {showSql ? (
          <pre
            id={sqlId}
            className={cn(
              "sql-code scroll-slim overflow-x-auto rounded-panel bg-[var(--bg-canvas)] px-3 py-2 font-mono type-compact leading-[1.65] text-[var(--text-secondary)]",
              (showDiff || showPending || dryRunError !== null) && "mt-2",
            )}
          >
            {spec.sql}
          </pre>
        ) : null}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            tone="ghost"
            size="sm"
            aria-expanded={showSql}
            aria-controls={showSql ? sqlId : undefined}
            onClick={() => setSqlExpanded(!showSql)}
          >
            {showSql ? "Hide SQL" : "Show SQL"}
          </Button>
          <Button tone="ghost" size="sm" onClick={onViewSql}>
            Inspect SQL
          </Button>
        </div>
        {applied ? (
          <Button tone="secondary" size="sm" onClick={onUndo} disabled={mutating}>
            Undo
          </Button>
        ) : spec.action === "hold" ? (
          <Button
            tone="danger"
            size="sm"
            disabled={actionsDisabled}
            hold={{ label: holdLabel, onConfirm: onApply }}
            aria-label={holdLabel}
          >
            {holdLabel}
          </Button>
        ) : (
          <Button tone="secondary" size="sm" onClick={onApply} disabled={actionsDisabled}>
            Apply change
          </Button>
        )}
      </footer>
    </article>
  );
}

interface DiffRow {
  row: SqlRow;
  removed: boolean;
}

function DiffPanel({
  label,
  rows,
  columns,
  showState,
  emptyLabel = "Nothing to show",
}: {
  label: string;
  rows: DiffRow[];
  columns: string[];
  showState: boolean;
  emptyLabel?: string;
}) {
  const shown = rows.slice(0, 4);

  return (
    <div className="overflow-hidden rounded-panel bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between px-2.5 pb-1 pt-2 type-micro text-[var(--text-muted)]">
        <span>{label}</span>
        <span className="num font-mono">{fmtNumber(shown.length)}</span>
      </div>
      <div className="scroll-slim overflow-x-auto">
        <table className="w-full min-w-[360px] table-fixed border-collapse">
          <colgroup>
            {columns.map((column) => (
              <col key={column} style={{ width: isMoney(column) ? "24%" : "38%" }} />
            ))}
            {showState ? <col style={{ width: "58px" }} /> : null}
          </colgroup>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, columns.length + (showState ? 1 : 0))}
                  className="h-[26px] px-2.5 type-micro text-[var(--text-muted)]"
                >
                  {emptyLabel}
                </td>
              </tr>
            ) : (
              shown.map((entry, index) => (
                <tr key={`${label}-${index}`} className="border-t border-[var(--border-hairline)]">
                  {columns.map((column) => (
                    <td
                      key={column}
                      title={entry.row[column] === null ? "null" : String(entry.row[column])}
                      className={cn(
                        "h-[26px] overflow-hidden px-2.5 type-cell text-[var(--text-secondary)]",
                        isMoney(column) && "num text-right whitespace-nowrap",
                        entry.removed && "text-[var(--text-muted)]",
                      )}
                    >
                      {renderValue(column, entry.row[column])}
                    </td>
                  ))}
                  {showState ? (
                    <td className="h-[26px] pr-2 text-right type-micro">
                      <span className={entry.removed ? "text-[var(--warn)]" : "text-[var(--text-muted)]"}>
                        {entry.removed ? "Removed" : "Kept"}
                      </span>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSqliteClient } from "@/lib/sqlite/client";
import type { SqlParams, SqlRow } from "@/lib/sqlite/types";
import { buildFilterParams } from "@/lib/sqlite/workbench-spec";
import { cn, fmtNumber } from "@/lib/format";
import { useWorkbench } from "@/store/workbench";

const LINE_HEIGHT = 1.45;
const PREVIEW_LIMIT = 50;

function formatPreviewValue(value: string | number | null | undefined): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    return Number.isInteger(value) ? fmtNumber(value) : String(Math.round(value * 100) / 100);
  }
  return value;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "That query could not run.";
}

/** Fills any `:placeholder` the query references so an edited statement still compiles. */
function withParamDefaults(sql: string, params: SqlParams): SqlParams {
  const next: SqlParams = { ...params };
  for (const match of sql.matchAll(/:([a-z_][\w]*)/gi)) {
    const name = match[1];
    if (!(`:${name}` in next) && !(name in next)) next[`:${name}`] = null;
  }
  return next;
}

interface PreviewSnapshot {
  key: string;
  columns: string[];
  rows: SqlRow[];
  rowCount: number;
  error: string | null;
}

export function SqlDrawer() {
  const drawer = useWorkbench((state) => state.drawer);
  const lastDrawer = useWorkbench((state) => state.lastDrawer);
  const closeDrawer = useWorkbench((state) => state.closeDrawer);
  const saveWidgetSql = useWorkbench((state) => state.saveWidgetSql);
  const spec = useWorkbench((state) => state.workbenchSpec);
  const filters = useWorkbench((state) => state.filters);
  const dbRevision = useWorkbench((state) => state.dbRevision);

  const [draft, setDraft] = useState<{ key: string; sql: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState("");
  const [runToken, setRunToken] = useState(0);
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sqlRef = useRef("");
  const triggerRef = useRef<HTMLElement | null>(null);
  const announceTimer = useRef<number | null>(null);
  const titleId = useId();

  const target = drawer ?? lastDrawer;
  const open = drawer !== null;
  const draftKey = drawer ? `${drawer.widgetId}|${drawer.sql}` : "";
  const sql = draft && draft.key === draftKey ? draft.sql : (drawer?.sql ?? lastDrawer?.sql ?? "");
  const saveLabel = target?.isChart ? "Save to chart" : "Save SQL";

  const params = useMemo(() => {
    if (!spec) return {} as SqlParams;
    const bound = buildFilterParams(spec, filters);
    // LLM-generated SQL often names the parameter after the column, so bind both forms.
    const dimension = spec.filterSpec.dimension;
    const status = spec.filterSpec.status;
    if (dimension !== null && filters.dimension !== null) bound[`:${dimension.column}`] = filters.dimension;
    if (status !== null && filters.status !== "") bound[`:${status.column}`] = filters.status;
    return bound;
  }, [spec, filters]);
  const paramsKey = JSON.stringify(params);
  const runKey = `${target?.widgetId ?? ""}|${runToken}|${paramsKey}|${dbRevision}`;

  const announce = useCallback((message: string) => {
    setStatus("");
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => setStatus(message), 60);
  }, []);

  useEffect(() => {
    sqlRef.current = sql;
  }, [sql]);

  useEffect(() => {
    return () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
      textareaRef.current?.setSelectionRange(0, 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      triggerRef.current?.focus({ preventScroll: true });
      triggerRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeDrawer();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeDrawer, open]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1_400);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    const text = sqlRef.current;

    getSqliteClient()
      .execQuery(text, withParamDefaults(text, params))
      .then((result) => {
        if (cancelled) return;
        setSnapshot({
          key: runKey,
          columns: result.columns,
          rows: result.rows.slice(0, PREVIEW_LIMIT),
          rowCount: result.rowCount,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setSnapshot({ key: runKey, columns: [], rows: [], rowCount: 0, error: messageOf(error) });
      });

    return () => {
      cancelled = true;
    };
  }, [open, runKey, target, params]);

  const sameWidget = snapshot !== null && target !== null && snapshot.key.startsWith(`${target.widgetId}|`);
  const preview = snapshot?.key === runKey ? snapshot : sameWidget ? snapshot : null;
  const columns = preview?.columns ?? [];
  const rows = preview?.rows ?? [];
  const rowCount = preview?.rowCount ?? 0;
  const queryError = preview?.error ?? null;
  const lines = useMemo(() => sql.split("\n"), [sql]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 h-[300px] max-h-[65dvh] overflow-hidden">
      <section
        role="dialog"
        aria-labelledby={titleId}
        aria-hidden={!open}
        inert={!open}
        data-open={open ? "true" : "false"}
        className="dock pointer-events-auto flex h-full flex-col border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-dock)]"
        style={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border-hairline)] px-4 py-1.5">
          <span id={titleId} className="shrink-0 type-compact font-medium text-[var(--text-primary)]">
            SQL inspector
          </span>
          <span className="vsep hidden sm:block" aria-hidden />
          <span className="min-w-0 truncate font-mono type-micro text-[var(--text-muted)]">
            {target?.title ?? ""}
          </span>

          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              tone="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(sql).catch(() => undefined);
                setCopied(true);
                announce("SQL copied");
              }}
            >
              <span key={copied ? "copied" : "copy"} className="blur-swap inline-flex items-center gap-1.5">
                {copied ? (
                  <Check size={12} strokeWidth={2.2} aria-hidden className="text-[var(--safe)]" />
                ) : (
                  <Copy size={12} strokeWidth={2} aria-hidden />
                )}
                {copied ? "Copied" : "Copy SQL"}
              </span>
            </Button>
            <Button tone="secondary" size="sm" onClick={() => setRunToken((token) => token + 1)}>
              Preview
            </Button>
            <Button
              tone="primary"
              size="sm"
              onClick={() => {
                if (!target) return;
                setSaved(true);
                announce("Query saved");
                window.setTimeout(() => {
                  saveWidgetSql(target.widgetId, sql);
                  setSaved(false);
                }, 420);
              }}
            >
              <span key={saved ? "saved" : "idle"} className="blur-swap inline-flex items-center gap-1.5">
                {saved ? <Check size={12} strokeWidth={2.4} aria-hidden /> : null}
                {saved ? "Saved" : saveLabel}
              </span>
            </Button>
            <Button tone="ghost" size="sm" square aria-label="Close SQL inspector" onClick={closeDrawer}>
              <X size={14} strokeWidth={2} aria-hidden />
            </Button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
          <div className="flex min-h-0 border-b border-[var(--border-hairline)] md:border-b-0 md:border-r">
            <div
              ref={gutterRef}
              aria-hidden
              className="w-9 shrink-0 select-none overflow-hidden py-2.5 pr-2.5 text-right font-mono text-base text-[var(--text-disabled)] sm:text-[0.8125rem]"
              style={{ lineHeight: LINE_HEIGHT }}
            >
              {lines.map((_, index) => (
                <div key={index}>{index + 1}</div>
              ))}
            </div>
            <textarea
              ref={textareaRef}
              value={sql}
              onChange={(event) => setDraft({ key: draftKey, sql: event.target.value })}
              onScroll={(event) => {
                if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
              }}
              spellCheck={false}
              wrap="off"
              aria-label="SQL query"
              className="sql-code scroll-slim min-h-0 flex-1 resize-none bg-transparent px-1 py-2.5 pr-4 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] sm:text-[0.8125rem]"
              style={{ lineHeight: LINE_HEIGHT }}
            />
          </div>

          <div className="flex min-h-0 flex-col">
            <div className="flex h-8 shrink-0 items-center gap-2 px-4 type-micro text-[var(--text-muted)]">
              <span>Preview</span>
              <span className="num font-mono type-micro">
                {fmtNumber(rowCount)} {rowCount === 1 ? "row" : "rows"}
              </span>
            </div>
            <div className="scroll-slim min-h-0 flex-1 overflow-auto px-4 pb-3">
              {queryError ? (
                <p role="alert" className="type-micro text-[var(--danger)]">
                  {queryError}
                </p>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr>
                      {columns.map((column) => (
                        <th
                          key={column}
                          scope="col"
                          className="whitespace-nowrap border-b border-[var(--border-hairline)] pb-1.5 pr-4 font-mono type-micro font-normal text-[var(--text-muted)]"
                        >
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={index}>
                        {columns.map((column) => (
                          <td
                            key={column}
                            title={formatPreviewValue(row[column])}
                            className={cn(
                              "max-w-[240px] truncate border-b border-[var(--border-hairline)] py-1.5 pr-4 font-mono type-micro",
                              row[column] === null
                                ? "text-[var(--text-muted)]"
                                : "text-[var(--text-secondary)]",
                            )}
                          >
                            {formatPreviewValue(row[column])}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {rows.length === 0 && !queryError ? (
                      <tr>
                        <td
                          colSpan={Math.max(1, columns.length)}
                          className="py-2 type-compact text-[var(--text-muted)]"
                        >
                          Query returned no rows
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <span role="status" className="sr-only">
          {status}
        </span>
      </section>
    </div>
  );
}

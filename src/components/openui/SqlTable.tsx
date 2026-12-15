"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { AlertTriangle, ChevronDown, ChevronUp, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

export type CellFormat = "text" | "mono" | "currency" | "number" | "date";

export type RowValue = string | number | null;
export type DataRow = Record<string, RowValue>;

export interface TableColumn {
  key: string;
  label: string;
  format: CellFormat;
  align?: "left" | "right";
  editable?: boolean;
  width?: string;
  strong?: boolean;
}

export interface IssueTone {
  key: string;
  tones: Record<string, "warn" | "danger">;
  defaultTone?: "warn" | "danger";
}

export interface SqlTableProps {
  title: string;
  tableName?: string;
  data: DataRow[];
  columns: TableColumn[];
  pageSize?: number;
  /** Real table row count; shown when the grid is a bounded preview of a larger table. */
  totalRows?: number;
  editable?: boolean;
  actions?: ReactNode;
  onEdit?: (rowId: number, column: string, value: string | number | null) => void;
  onResetFilters?: () => void;
  emptyLabel?: string;
  loading?: boolean;
  error?: string | null;
  healing?: boolean;
  onInspectSql?: () => void;
  issue?: IssueTone;
  /** Primary-key column used for edits; falls back to `id`, then the row index. */
  rowIdKey?: string;
}

function cellKey(row: DataRow, rowIdKey: string, index: number): string {
  const value = row[rowIdKey] ?? row.id;
  return value === null || value === undefined ? String(index) : String(value);
}

function rowId(row: DataRow, rowIdKey: string, index: number): number {
  const value = Number(row[rowIdKey] ?? row.id);
  return Number.isFinite(value) ? value : index;
}

function formatCell(value: RowValue, column: TableColumn): ReactNode {
  if (value === null || value === undefined) {
    return (
      <span className="inline-flex rounded-cap bg-[var(--bg-subtle-fill)] px-1.5 py-[1px] font-mono type-micro text-[var(--text-muted)]">
        null
      </span>
    );
  }
  if (column.format === "currency" || column.format === "number") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return String(value);
    return column.format === "currency" ? fmtMoney(parsed) : fmtNumber(parsed);
  }
  if (column.format === "date") return fmtDate(String(value));
  return String(value);
}

/** Identifier columns read left aligned and mono, even when the column is flagged right. */
function isKeyColumn(column: TableColumn): boolean {
  return column.format === "mono" || column.key === "id" || column.key.endsWith("_id");
}

/** Width floor per column so wide tables scroll instead of collapsing into slivers. */
function columnFloor(width: string | undefined): number {
  if (width === undefined) return 120;
  const parsed = Number.parseFloat(width);
  if (!Number.isFinite(parsed)) return 120;
  return width.endsWith("px") ? Math.max(96, parsed) : 120;
}

export function SqlTable({
  title,
  tableName = "",
  data,
  columns,
  pageSize = 8,
  totalRows,
  editable = false,
  actions,
  onEdit,
  onResetFilters,
  emptyLabel = "No rows for these filters",
  loading = false,
  error = null,
  healing = false,
  onInspectSql,
  issue,
  rowIdKey = "__rowid",
}: SqlTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollCue = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    syncScrollCue();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncScrollCue);
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncScrollCue, columns.length, data.length]);

  const tableColumns = useMemo<ColumnDef<DataRow>[]>(
    () =>
      columns.map((column) => ({
        id: column.key,
        enableSorting: true,
        accessorFn: (row: DataRow) => row[column.key],
      })),
    [columns],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- headless table model is intentionally not memoized
  const table = useReactTable({
    data,
    columns: tableColumns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: true,
  });

  const pageRows = table.getRowModel().rows;
  const total = data.length;
  const start = total === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1;
  const end = Math.min(total, (pagination.pageIndex + 1) * pagination.pageSize);
  const columnCount = Math.max(1, columns.length);
  const shownTotal = totalRows ?? total;
  const truncated = totalRows !== undefined && totalRows > total;
  const minWidth =
    columns.length > 8
      ? Math.max(540, columns.reduce((sum, column) => sum + columnFloor(column.width), 0))
      : 540;
  const footerLabel =
    total === 0
      ? "0 rows"
      : truncated
        ? `${fmtNumber(start)}–${fmtNumber(end)} of ${fmtNumber(total)} (${fmtNumber(totalRows)} total)`
        : `${fmtNumber(start)}–${fmtNumber(end)} of ${fmtNumber(total)}`;

  return (
    <section
      className="panel flex h-full flex-col overflow-hidden rounded-card"
      data-table={tableName}
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 px-5 pb-2 pt-4">
        <h2
          className="min-w-0 truncate type-heading font-medium text-[var(--text-primary)]"
          title={title}
        >
          {title}
        </h2>
        <span className="num font-mono type-micro text-[var(--text-muted)]">
          {fmtNumber(shownTotal)} rows
        </span>
        {actions ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={syncScrollCue}
          className="scroll-slim h-full overflow-x-auto"
        >
          <table className="w-full table-fixed border-collapse text-left" style={{ minWidth }}>
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-[var(--border-hairline)]">
              {columns.map((column) => {
                const sorted = table.getColumn(column.key)?.getIsSorted();
                const rightAligned = column.align === "right" && !isKeyColumn(column);
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                    className={cn(
                      "h-8 px-3 type-micro font-medium text-[var(--text-muted)]",
                      rightAligned && "text-right",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => table.getColumn(column.key)?.toggleSorting(sorted === "asc")}
                      className={cn(
                        "-my-1 inline-flex h-8 max-w-full items-center gap-1 hover:text-[var(--text-secondary)]",
                        rightAligned && "flex-row-reverse",
                      )}
                    >
                      <span className="truncate">{column.label}</span>
                      {sorted === "asc" ? (
                        <ChevronUp size={12} strokeWidth={2.4} aria-hidden />
                      ) : sorted === "desc" ? (
                        <ChevronDown size={12} strokeWidth={2.4} aria-hidden />
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {healing ? (
              <tr>
                <td colSpan={columnCount} className="px-4 py-8 text-center">
                  <span role="status" className="type-compact text-[var(--text-muted)]">
                    Adjusting query…
                  </span>
                </td>
              </tr>
            ) : error ? (
              <tr>
                <td colSpan={columnCount} className="px-4 py-8 text-center">
                  <span className="inline-flex flex-col items-center gap-3">
                    <span role="alert" className="type-compact text-[var(--danger)]">
                      {error}
                    </span>
                    {onInspectSql ? (
                      <Button tone="ghost" size="sm" onClick={onInspectSql}>
                        Inspect SQL
                      </Button>
                    ) : null}
                  </span>
                </td>
              </tr>
            ) : pageRows.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="px-4 py-8 text-center">
                  <span className="inline-flex flex-col items-center gap-2.5 type-compact text-[var(--text-muted)]">
                    <span>{loading ? "Loading rows…" : emptyLabel}</span>
                    {!loading && onResetFilters ? (
                      <Button tone="ghost" size="sm" onClick={onResetFilters}>
                        Clear filters
                      </Button>
                    ) : null}
                  </span>
                </td>
              </tr>
            ) : (
              pageRows.map((row, index) => {
                const original = row.original;
                const key = cellKey(original, rowIdKey, index);
                return (
                  <tr
                    key={key}
                    className="border-b border-[var(--border-hairline)] last:border-b-0 hover:bg-[var(--bg-row-hover)]"
                  >
                    {columns.map((column) => {
                      const value = original[column.key];
                      const isIssue = issue?.key === column.key;
                      const keyColumn = isKeyColumn(column);
                      const numericColumn =
                        !keyColumn && (column.format === "currency" || column.format === "number");
                      return (
                        <td
                          key={column.key}
                          className={cn(
                            "h-9 overflow-hidden px-3 type-cell text-[var(--text-secondary)]",
                            !keyColumn && column.align === "right" && "num text-right",
                            column.strong && "font-medium text-[var(--text-primary)]",
                            column.format === "mono" && "font-mono type-micro",
                            keyColumn && "font-mono",
                          )}
                        >
                          {isIssue ? (
                            typeof value === "string" && value.trim() !== "" ? (
                              <span
                                title={value}
                                className={cn(
                                  "inline-flex max-w-full items-center gap-1 type-micro",
                                  (issue?.tones[value] ?? issue?.defaultTone) === "danger"
                                    ? "text-[var(--danger)]"
                                    : "text-[var(--warn)]",
                                )}
                              >
                                <AlertTriangle size={12} strokeWidth={2.2} aria-hidden />
                                <span className="truncate">{value}</span>
                              </span>
                            ) : (
                              <span className="text-[var(--text-disabled)]">—</span>
                            )
                          ) : editable && column.editable && onEdit ? (
                            <EditableCell
                              row={original}
                              column={column}
                              onCommit={(next) => onEdit(rowId(original, rowIdKey, index), column.key, next)}
                            />
                          ) : numericColumn ? (
                            <span className={cn("num", column.align === "right" && "block text-right")}>
                              {formatCell(value, column)}
                            </span>
                          ) : (
                            <span
                              title={value === null ? "null" : String(value)}
                              className="block truncate"
                            >
                              {keyColumn && value !== null && value !== undefined
                                ? String(value)
                                : formatCell(value, column)}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
        {canScrollRight ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--bg-surface)] to-transparent"
          />
        ) : null}
      </div>

      <footer className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-[var(--border-hairline)] px-5">
        <span className="num font-mono type-micro text-[var(--text-muted)]">{footerLabel}</span>
        <div className="flex items-center gap-1.5">
          <Button
            tone="ghost"
            size="sm"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
          >
            Previous
          </Button>
          <Button
            tone="ghost"
            size="sm"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
          >
            Next
          </Button>
        </div>
      </footer>
    </section>
  );
}

interface EditableCellProps {
  row: DataRow;
  column: TableColumn;
  onCommit: (value: string | number | null) => void;
}

function EditableCell({ row, column, onCommit }: EditableCellProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const raw = row[column.key];
  const keyColumn = isKeyColumn(column);
  const numericColumn = !keyColumn && (column.format === "currency" || column.format === "number");

  function begin() {
    setDraft(raw === null ? "" : String(raw));
    setEditing(true);
  }

  function commit() {
    const trimmed = draft.trim();
    if ((raw === null || raw === undefined) && trimmed === "") {
      setEditing(false);
      return;
    }
    let next: string | number | null = trimmed;
    if (column.format === "currency" || column.format === "number") {
      if (trimmed === "") next = null;
      else {
        const parsed = Number(trimmed.replace(/[$,]/g, ""));
        if (!Number.isFinite(parsed)) {
          setEditing(false);
          return;
        }
        next = parsed;
      }
    }
    const unchanged =
      raw === null || raw === undefined
        ? next === null
        : next === raw || String(next) === String(raw);
    if (!unchanged) onCommit(next);
    setEditing(false);
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        aria-label={`Edit ${column.label}`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setEditing(false);
          }
        }}
        className={cn(
          "h-[28px] w-full rounded-cap bg-[var(--bg-canvas)] px-1.5 type-compact text-[var(--text-primary)] outline-none focus-visible:shadow-[var(--shadow-focus)]",
          keyColumn && "font-mono",
          numericColumn && "num text-right font-mono",
        )}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={begin}
      aria-label={`Edit ${column.label}`}
      className="group/cell -mx-3 flex h-[30px] w-[calc(100%+24px)] items-center justify-between gap-1.5 rounded-cap px-3 text-left hover:bg-[var(--bg-subtle-fill)] focus-visible:bg-[var(--bg-subtle-fill)]"
    >
      <span
        title={raw === null ? "null" : String(raw)}
        className={cn(
          "min-w-0 flex-1 truncate",
          !keyColumn && column.align === "right" && "text-right",
        )}
      >
        {formatCell(raw, column)}
      </span>
      <Pencil
        size={11}
        strokeWidth={1.75}
        aria-hidden
        className="shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100"
      />
    </button>
  );
}

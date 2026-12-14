"use client";

import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useLocalSql } from "@/hooks/useLocalSql";
import { RANGE_OPTIONS, type RangeKey } from "@/lib/db/types";
import type { WorkerSchemaSummary } from "@/lib/sqlite/types";
import { useWorkbench } from "@/store/workbench";

export interface FilterBarOverrides {
  dimensionColumn?: string;
  dimensionLabel?: string;
  dimensionParam?: string;
  statusColumn?: string;
  statusLabel?: string;
  dateColumn?: string;
  searchPlaceholder?: string;
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function humanize(name: string): string {
  const spaced = name
    .replace(/^:/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  if (spaced === "") return "Filter";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function findColumnTable(
  schema: WorkerSchemaSummary | null,
  columnName: string,
  preferredTable: string,
): string | null {
  if (!schema || columnName.trim() === "") return null;
  const target = columnName.trim().toLowerCase();
  const preferred = schema.tables.find((table) => table.name.toLowerCase() === preferredTable.toLowerCase());
  if (preferred?.columns.some((column) => column.name.toLowerCase() === target)) {
    return preferred.name;
  }
  const fallback = schema.tables.find((table) =>
    table.columns.some((column) => column.name.toLowerCase() === target),
  );
  return fallback?.name ?? null;
}

function distinctValues(rows: Record<string, string | number | null>[], columns: string[]): string[] {
  if (columns.length === 0) return [];
  const key = columns[0];
  const seen = new Set<string>();
  for (const row of rows) {
    const value = row[key];
    if (value === null || value === undefined || value === "") continue;
    seen.add(String(value));
  }
  return [...seen];
}

function nonEmpty(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function FilterBar({ overrides }: { overrides?: FilterBarOverrides } = {}) {
  const spec = useWorkbench((state) => state.workbenchSpec);
  const schema = useWorkbench((state) => state.workerSchema);
  const filters = useWorkbench((state) => state.filters);
  const setFilter = useWorkbench((state) => state.setFilter);
  const toggleDimension = useWorkbench((state) => state.toggleDimension);
  const resetFilters = useWorkbench((state) => state.resetFilters);
  const setQuery = useWorkbench((state) => state.setQuery);

  const filterSpec = spec?.filterSpec;
  const overrideStatusCol = nonEmpty(overrides?.statusColumn);
  const overrideDateCol = nonEmpty(overrides?.dateColumn);
  const overrideDimLabel = nonEmpty(overrides?.dimensionLabel);
  const overrideDimCol = nonEmpty(overrides?.dimensionColumn);
  const overrideSearch = nonEmpty(overrides?.searchPlaceholder);

  const statusTable = overrideStatusCol
    ? findColumnTable(schema, overrideStatusCol, spec?.primaryTable ?? "")
    : null;
  const statusOptionsSql =
    overrideStatusCol && statusTable
      ? `SELECT DISTINCT ${quoteIdent(overrideStatusCol)} AS value FROM ${quoteIdent(statusTable)} WHERE ${quoteIdent(overrideStatusCol)} IS NOT NULL ORDER BY 1 LIMIT 50`
      : (filterSpec?.status?.optionsSql ?? null);

  const hasStatus = Boolean(overrideStatusCol && statusTable) || Boolean(filterSpec?.status);
  const statusLabel =
    nonEmpty(overrides?.statusLabel) ??
    (overrideStatusCol ? humanize(overrideStatusCol) : (filterSpec?.status?.label ?? "Status"));

  const hasDate = Boolean(overrideDateCol) || Boolean(filterSpec?.date);
  const defaultRange: RangeKey = filterSpec?.defaultRange ?? "all";

  const statusQuery = useLocalSql(statusOptionsSql, undefined, {
    enabled: Boolean(statusOptionsSql),
  });

  if (!spec) return null;

  const statusValues =
    statusOptionsSql && statusQuery.columns.length > 0
      ? distinctValues(statusQuery.data, statusQuery.columns)
      : (filterSpec?.status?.values ?? []);
  const statusOptions = [
    { value: "", label: "All" },
    ...statusValues.map((value) => ({ value, label: value })),
  ];
  const rangeOptions = RANGE_OPTIONS.map((option) => ({ value: option.value, label: option.label }));

  const chipLabel =
    nonEmpty(filters.dimensionLabel ?? undefined) ??
    overrideDimLabel ??
    (overrideDimCol ? humanize(overrideDimCol) : null) ??
    filterSpec?.dimension?.label ??
    "Filter";

  const isFiltered =
    filters.dimension !== null ||
    (hasStatus && filters.status !== "") ||
    (hasDate && filters.range !== defaultRange) ||
    filters.query !== "";

  const searchPlaceholder =
    overrideSearch ?? filterSpec?.search.placeholder ?? `Search ${spec.primaryTable}…`;

  return (
    <section
      aria-label="Filters"
      className="flex min-h-11 h-auto flex-wrap items-center gap-2 rounded-panel border border-transparent bg-[var(--bg-surface)] px-2.5 py-1.5 shadow-[var(--shadow-surface)]"
    >
      {filters.dimension !== null ? (
        <span className="flex h-[26px] items-stretch overflow-hidden rounded-inner bg-[var(--bg-elevated)] shadow-[var(--accent-ring)]">
          <span className="flex items-center px-2 type-micro text-[var(--text-muted)]">
            {chipLabel}
          </span>
          <span className="my-1 w-px bg-[var(--border-hairline)]" aria-hidden />
          <span className="flex items-center px-2 type-compact font-medium text-[var(--accent-text)]">
            {filters.dimension}
          </span>
          <span className="my-1 w-px bg-[var(--border-hairline)]" aria-hidden />
          <button
            type="button"
            aria-label={`Clear ${chipLabel.toLowerCase()} filter`}
            onClick={() => toggleDimension(filters.dimension ?? "")}
            className="press flex w-[26px] items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={13} strokeWidth={2} aria-hidden />
          </button>
        </span>
      ) : null}

      {hasStatus ? (
        <Select
          ariaLabel={`${statusLabel} filter`}
          label={`${statusLabel}:`}
          value={filters.status}
          options={statusOptions}
          onChange={(value) => setFilter({ status: value })}
        />
      ) : null}

      {hasDate ? (
        <Select
          ariaLabel="Date range"
          value={filters.range}
          options={rangeOptions}
          onChange={(value) => setFilter({ range: value as RangeKey })}
        />
      ) : null}

      <Button tone="ghost" size="sm" onClick={resetFilters} disabled={!isFiltered}>
        Reset
      </Button>

      <div className="relative w-full sm:ml-auto sm:w-auto">
        <Search
          size={13}
          strokeWidth={2}
          aria-hidden
          className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
        />
        <input
          value={filters.query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          className="h-[26px] w-full rounded-inner border border-[var(--border-input)] bg-[var(--bg-canvas)] pl-7 pr-7 text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] hover:border-[var(--border-input-hover)] focus-visible:border-transparent focus-visible:shadow-[0_0_0_2px_var(--accent)] sm:w-[216px] sm:text-[0.8125rem] sm:leading-[1.45]"
        />
        {filters.query !== "" ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="press absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-cap text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X size={12} strokeWidth={2.2} aria-hidden />
          </button>
        ) : null}
      </div>
    </section>
  );
}

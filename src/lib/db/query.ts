import { DAY_MS, NOW_MS } from "./seed";
import type {
  DataMap,
  DataRow,
  FilterSpec,
  KpiSpec,
  MutationContext,
  RangeKey,
} from "./types";

export interface ActiveFilters {
  dimension: string | null;
  dimensionParam?: string | null;
  dimensionLabel?: string | null;
  status: string;
  range: RangeKey;
  query: string;
}

export const DEFAULT_FILTERS: ActiveFilters = {
  dimension: null,
  dimensionParam: null,
  dimensionLabel: null,
  status: "",
  range: "all",
  query: "",
};

export interface DateWindow {
  from: number | null;
  to: number;
}

const RANGE_DAYS: Record<Exclude<RangeKey, "all">, number> = {
  "30d": 30,
  "6m": 182,
  "12m": 365,
};

export function rangeWindow(range: RangeKey, offsetPeriods = 0): DateWindow {
  if (range === "all") return { from: null, to: NOW_MS };
  const span = RANGE_DAYS[range] * DAY_MS;
  const to = NOW_MS - offsetPeriods * span;
  return { from: to - span, to };
}

function matchesQuery(row: DataRow, query: string): boolean {
  for (const value of Object.values(row)) {
    if (typeof value === "string" && value.toLowerCase().includes(query)) return true;
  }
  return false;
}

export function filterRows(
  rows: DataRow[],
  filters: ActiveFilters,
  spec: FilterSpec,
  window: DateWindow,
): DataRow[] {
  const query = filters.query.trim().toLowerCase();
  const dimensionColumn = spec.dimension.column;
  const statusColumn = spec.status.column;
  const dateColumn = spec.date.column;

  return rows.filter((row) => {
    if (filters.dimension !== null && row[dimensionColumn] !== filters.dimension) return false;
    if (filters.status !== "" && row[statusColumn] !== filters.status) return false;
    if (filters.query.trim() !== "" && !matchesQuery(row, query)) return false;
    if (window.from !== null) {
      const value = row[dateColumn];
      if (typeof value !== "string") return false;
      const stamp = Date.parse(value);
      if (Number.isNaN(stamp) || stamp < window.from || stamp > window.to) return false;
    }
    return true;
  });
}

export function duplicateValues(rows: DataRow[], column: string): Set<string> {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const value = row[column];
    if (value === null || value === "") continue;
    const key = String(value).trim().toLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [key, count] of seen) if (count > 1) duplicates.add(key);
  return duplicates;
}

export function extraRowsForDuplicates(rows: DataRow[], column: string | undefined): number {
  if (!column) return 0;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = row[column];
    if (value === null || value === "") continue;
    const key = String(value).trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let extra = 0;
  for (const count of counts.values()) if (count > 1) extra += count - 1;
  return extra;
}

export function aggregate(rows: DataRow[], spec: KpiSpec): number {
  if (spec.where) return aggregate(rows.filter(spec.where), { ...spec, where: undefined });
  if (spec.agg === "count") return rows.length;
  if (spec.agg === "dupes") return extraRowsForDuplicates(rows, spec.column);

  const column = spec.column;
  if (!column) return 0;

  if (spec.agg === "nulls") {
    return rows.reduce((total, row) => (row[column] === null || row[column] === "" ? total + 1 : total), 0);
  }

  if (spec.agg === "avg") {
    const values = rows
      .map((row) => row[column])
      .filter((value): value is number => typeof value === "number");
    if (values.length === 0) return 0;
    return values.reduce((total, value) => total + value, 0) / values.length;
  }

  return rows.reduce((total, row) => {
    const value = row[column];
    return typeof value === "number" ? total + value : total;
  }, 0);
}

export function deltaPercent(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

export interface ChartDatum {
  label: string;
  value: number;
}

export function groupSum(rows: DataRow[], dimension: string, value: string): ChartDatum[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const label = row[dimension];
    if (typeof label !== "string" || label === "") continue;
    const amount = row[value];
    totals.set(label, (totals.get(label) ?? 0) + (typeof amount === "number" ? amount : 0));
  }
  return [...totals.entries()]
    .map(([label, total]) => ({ label, value: total }))
    .sort((a, b) => b.value - a.value);
}

export function mutationContext(data: DataMap, primaryTable: string): MutationContext {
  const cache = new Map<string, Set<string>>();
  const accountRows = data.accounts ?? data[primaryTable] ?? [];
  return {
    accountIds: new Set(accountRows.map((row) => Number(row.id))),
    duplicateValues: (column: string) => {
      const cached = cache.get(column);
      if (cached) return cached;
      const rows = data.accounts ?? [];
      const next = duplicateValues(rows, column);
      cache.set(column, next);
      return next;
    },
  };
}

export function totalRows(data: DataMap): number {
  let total = 0;
  for (const rows of Object.values(data)) total += rows.length;
  return total;
}

"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/openui/FilterBar";
import { KpiCard } from "@/components/openui/KpiCard";
import { SqlChart, type ChartDatum } from "@/components/openui/SqlChart";
import { SqlTable, type TableColumn } from "@/components/openui/SqlTable";
import { ActionBar } from "@/components/workbench/ActionBar";
import { DatasetHeader } from "@/components/workbench/DatasetHeader";
import { useLocalSql } from "@/hooks/useLocalSql";
import { exportTableCsv } from "@/lib/export";
import { fmtCompactMoney, fmtNumber } from "@/lib/format";
import type { SqlParams, SqlRow } from "@/lib/sqlite/types";
import {
  buildFilterParams,
  buildRangeBounds,
  type SqlColumnSpec,
  type SqlFormat,
  type SqlKpiSpec,
} from "@/lib/sqlite/workbench-spec";
import { useWorkbench } from "@/store/workbench";

export function numeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function firstMetric(rows: SqlRow[], columns: string[]): number | null {
  const row = rows[0];
  if (!row) return null;
  for (const key of columns) {
    const value = numeric(row[key]);
    if (value !== null) return value;
  }
  return null;
}

export function formatKpi(value: number | null, format: SqlKpiSpec["format"]): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (format === "currency") return fmtCompactMoney(value);
  if (format === "percent") return `${Math.round(value * 10) / 10}%`;
  return fmtNumber(Math.round(value));
}

export function withParamDefaults(sql: string, params: SqlParams): SqlParams {
  const next: SqlParams = { ...params };
  for (const match of sql.matchAll(/:([a-z_][\w]*)/gi)) {
    const name = match[1];
    if (!(`:${name}` in next) && !(name in next)) next[`:${name}`] = null;
  }
  return next;
}

export function toChartData(rows: SqlRow[], xKey: string, yKey: string): ChartDatum[] {
  const sample = rows[0];
  if (!sample) return [];
  const keys = Object.keys(sample);
  const labelKey = keys.includes(xKey)
    ? xKey
    : (keys.find((key) => typeof sample[key] === "string") ?? keys[0]);
  const valueKey = keys.includes(yKey)
    ? yKey
    : (keys.find((key) => numeric(sample[key]) !== null) ?? keys[1] ?? keys[0]);

  return rows.map((row) => {
    const label = row[labelKey];
    const value = numeric(row[valueKey]);
    return {
      label: label === null || label === undefined ? "—" : String(label),
      value: value ?? 0,
    };
  });
}

const PRIORITY_TEXT_RE = /title|name|company|email|description|address|summary|merchant|customer|label/i;
const SHORT_TEXT_RE = /rating|status|state|flag|type|category|kind|class|level/i;
const ID_KEY_RE = /^(__rowid|id|.+_id)$/i;
const YEAR_KEY_RE = /(^|_)year$/i;
const COMPACT_NUMBER_RE = /^(length|count|qty|quantity|.+_count|.+_length)$/i;
const STRONG_KEY_RE = /title|name|company|merchant|customer|email|label/i;
const LONG_TEXT_SAMPLE = 18;
const PIXEL_BUDGET = 1100;
const MIN_COLUMN_PX = 120;
const MIN_HEADER_SHARE = 6;
const MAX_HEADER_SHARE = 16;

export function formatFromValues(key: string, rows: SqlRow[]): SqlFormat {
  if (key === "id" || key === "__rowid" || /_id$/i.test(key)) return "mono";
  // A bare year is a label, not a calendar date: "2006" must not become "Jan 1, 2006".
  if (YEAR_KEY_RE.test(key)) return "mono";
  const sample = rows.find((row) => row[key] !== null && row[key] !== undefined)?.[key];
  if (/_at$|date|time|month/i.test(key)) return "date";
  if (typeof sample === "number") {
    return /amount|total|price|revenue|arr|spend|value|cost|balance/i.test(key) ? "currency" : "number";
  }
  return "text";
}

function humanizeKey(key: string): string {
  return key.replace(/_/g, " ").replace(/^./, (character) => character.toUpperCase());
}

function longestSample(rows: SqlRow[], key: string): number {
  let longest = 0;
  for (const row of rows.slice(0, 25)) {
    const value = row[key];
    if (typeof value === "string" && value.length > longest) longest = value.length;
  }
  return longest;
}

/** Relative width for one column: readable text earns space, ids and years give it up. */
function columnWeight(key: string, format: SqlFormat, rows: SqlRow[]): number {
  if (YEAR_KEY_RE.test(key)) return 0.8;
  if (ID_KEY_RE.test(key) || format === "mono") return 0.7;
  if (format === "date" || format === "currency") return 1;
  if (format === "number") return COMPACT_NUMBER_RE.test(key) ? 0.85 : 1;
  if (SHORT_TEXT_RE.test(key)) return 1;
  const priority = PRIORITY_TEXT_RE.test(key);
  const long = longestSample(rows, key) >= LONG_TEXT_SAMPLE;
  if (priority || long) return 2.1 + (priority ? 0.15 : 0) + (long ? 0.15 : 0);
  return 1.3;
}

/** Share of the table a header needs so labels like "Replacement cost" stay readable. */
function headerShare(label: string): number {
  return Math.min(MAX_HEADER_SHARE, Math.max(MIN_HEADER_SHARE, label.length * 0.62 + 2.8));
}

/** Content shares, with columns below their header floor paid for by columns that have slack. */
function contentShares(weights: number[], labels: string[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const shares = weights.map((weight) => (weight / total) * 100);
  const floors = labels.map(headerShare);

  for (let pass = 0; pass < 4; pass += 1) {
    const deficit = shares.reduce((sum, share, index) => sum + Math.max(0, floors[index] - share), 0);
    const surplus = shares.reduce((sum, share, index) => sum + Math.max(0, share - floors[index]), 0);
    if (deficit <= 0.05 || surplus <= 0.05) break;
    const paid = Math.min(deficit, surplus);
    for (let index = 0; index < shares.length; index += 1) {
      const raise = Math.max(0, floors[index] - shares[index]) / deficit;
      const give = Math.max(0, shares[index] - floors[index]) / surplus;
      shares[index] += raise * paid - give * paid;
    }
  }

  return shares;
}

function resolveWidths(weights: number[], labels: string[]): string[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  if (weights.length > 8) {
    // Wide tables scroll, so an absolute floor beats a sliver of a percentage.
    return weights.map(
      (weight) => `${Math.max(MIN_COLUMN_PX, Math.round((weight / total) * PIXEL_BUDGET))}px`,
    );
  }

  const rounded = contentShares(weights, labels).map((share) => Math.round(share * 10) / 10);
  const last = rounded.length - 1;
  if (last >= 0) {
    // Fold rounding drift into the last column so the colgroup still sums to 100%.
    const drift = 100 - rounded.reduce((sum, share) => sum + share, 0);
    rounded[last] = Math.round((rounded[last] + drift) * 10) / 10;
  }
  return rounded.map((share) => `${share}%`);
}

export function deriveColumns(returned: string[], rows: SqlRow[], specColumns: SqlColumnSpec[]): TableColumn[] {
  const specByKey = new Map(specColumns.map((column) => [column.key, column]));
  const visible = returned.filter((key) => key !== "__rowid");
  const resolved = visible.map((key) => {
    const match = specByKey.get(key);
    return {
      key,
      match,
      format: match?.format ?? formatFromValues(key, rows),
      label: match?.label ?? humanizeKey(key),
    };
  });

  const widths = resolveWidths(
    resolved.map((entry) => columnWeight(entry.key, entry.format, rows)),
    resolved.map((entry) => entry.label),
  );
  const specHasStrong = resolved.some((entry) => entry.match?.strong === true);
  const strongKey = specHasStrong
    ? null
    : ((resolved.find((entry) => entry.format === "text" && STRONG_KEY_RE.test(entry.key)) ??
        resolved.find((entry) => entry.format === "text"))?.key ?? null);

  return resolved.map((entry, index) => ({
    key: entry.key,
    label: entry.label,
    format: entry.format,
    align:
      entry.match?.align ??
      (entry.format === "number" || entry.format === "currency" ? ("right" as const) : undefined),
    editable: entry.match?.editable,
    strong: entry.match?.strong ?? entry.key === strongKey,
    width: widths[index],
  }));
}

interface LiveKpiCardProps {
  spec: SqlKpiSpec;
  params: SqlParams;
  prevParams: SqlParams;
  showDelta: boolean;
  align: "left" | "right";
  primaryTable: string;
}

function LiveKpiCard({ spec, params, prevParams, showDelta, align, primaryTable }: LiveKpiCardProps) {
  const savedSql = useWorkbench((state) => state.savedSql);
  const openDrawer = useWorkbench((state) => state.openDrawer);
  const widgetId = `kpi-${spec.id}`;
  const sql = savedSql[widgetId] ?? spec.sql;

  const current = useLocalSql(sql, withParamDefaults(sql, params));
  const previous = useLocalSql(spec.prevSql ?? null, withParamDefaults(spec.prevSql ?? "", prevParams), {
    enabled: Boolean(spec.prevSql) && showDelta,
  });

  const value = firstMetric(current.data, current.columns);
  const previousValue = firstMetric(previous.data, previous.columns);
  const delta =
    showDelta && value !== null && previousValue !== null && previousValue !== 0
      ? ((value - previousValue) / Math.abs(previousValue)) * 100
      : null;

  return (
    <KpiCard
      label={spec.label}
      value={formatKpi(value, spec.format)}
      delta={delta}
      subtext={current.error ? "This metric could not be read" : spec.subtext}
      sql={sql}
      align={align}
      onOpen={() =>
        openDrawer({ widgetId, title: spec.label, sql, table: primaryTable, isChart: false })
      }
    />
  );
}

function SpecGate({ children }: { children: ReactNode }) {
  return (
    <section className="panel rounded-card px-4 py-10 text-center">
      {children}
    </section>
  );
}

export function OverviewView() {
  const spec = useWorkbench((state) => state.workbenchSpec);
  const filters = useWorkbench((state) => state.filters);
  const savedSql = useWorkbench((state) => state.savedSql);
  const openDrawer = useWorkbench((state) => state.openDrawer);
  const toggleDimension = useWorkbench((state) => state.toggleDimension);
  const editCell = useWorkbench((state) => state.editCell);
  const resetFilters = useWorkbench((state) => state.resetFilters);

  const params = spec ? buildFilterParams(spec, filters) : {};
  const chartParams = spec ? buildFilterParams(spec, filters, { omitDimension: true }) : {};
  const bounds = buildRangeBounds(filters.range);
  const prevParams = { ...params, ...bounds };
  const showDelta = filters.range !== "all" && bounds.prevFrom !== null;

  const chartId = spec ? `chart-${spec.chart.id}` : "";
  const chartSql = spec ? (savedSql[chartId] ?? spec.chart.sql) : "";
  const chartQuery = useLocalSql(chartSql, withParamDefaults(chartSql, chartParams));

  const tableId = spec ? `table-${spec.overviewTable.id}` : "";
  const tableSql = spec ? (savedSql[tableId] ?? spec.overviewTable.sql) : "";
  const tableQuery = useLocalSql(tableSql, withParamDefaults(tableSql, params));

  if (!spec) {
    return (
      <SpecGate>
        <p className="type-compact text-[var(--text-muted)]">Preparing the workbench…</p>
      </SpecGate>
    );
  }

  const chartData = toChartData(chartQuery.data, spec.chart.xKey, spec.chart.yKey);
  const returnedKeys = tableQuery.columns;
  const specColumns = spec.overviewTable.columns;
  const keepSpecColumns =
    specColumns.every((column) => column.width !== undefined) &&
    (returnedKeys.length === 0 || specColumns.every((column) => returnedKeys.includes(column.key)));
  const columns = keepSpecColumns
    ? (specColumns as TableColumn[])
    : deriveColumns(returnedKeys, tableQuery.data, specColumns);

  const issue =
    spec.overviewTable.issueColumn !== undefined
      ? {
          key: spec.overviewTable.issueColumn,
          tones: spec.overviewTable.issueToneMap ?? {},
          defaultTone: "warn" as const,
        }
      : undefined;

  const filtersActive =
    (spec.filterSpec.dimension !== null && filters.dimension !== null) ||
    (spec.filterSpec.status !== null && filters.status !== "") ||
    filters.range !== (spec.filterSpec.defaultRange ?? "all") ||
    filters.query !== "";

  return (
    <div className="flex flex-col">
      <DatasetHeader title={spec.name} />

      <ActionBar />

      <div className="mt-5">
        <FilterBar />
      </div>

      <div className="kpi-strip mt-8 grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4 lg:gap-x-8">
        {spec.kpis.map((kpi, index) => (
          <div key={kpi.id} className="min-w-0">
            <LiveKpiCard
              spec={kpi}
              params={params}
              prevParams={prevParams}
              showDelta={showDelta}
              align={index === spec.kpis.length - 1 ? "right" : "left"}
              primaryTable={spec.primaryTable}
            />
          </div>
        ))}
      </div>

      <div className="mt-10 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <SqlChart
          title={spec.chart.title}
          type={spec.chart.type}
          data={chartData}
          format={spec.chart.format}
          active={filters.dimension}
          onToggle={(label) => {
            if (spec.chart.filterParam !== null) toggleDimension(label);
          }}
          error={chartQuery.error}
          onViewSql={() =>
            openDrawer({
              widgetId: chartId,
              title: spec.chart.title,
              sql: chartSql,
              table: spec.primaryTable,
              isChart: true,
            })
          }
        />

        <SqlTable
          title={spec.overviewTable.title}
          tableName={spec.overviewTable.table}
          data={tableQuery.data}
          columns={columns}
          pageSize={Math.min(spec.overviewTable.pageSize ?? 8, 8)}
          editable
          loading={tableQuery.loading}
          error={tableQuery.error}
          issue={issue}
          onEdit={(rowId, column, value) => {
            void editCell(spec.overviewTable.table, rowId, column, value);
          }}
          onResetFilters={filtersActive ? resetFilters : undefined}
          actions={
            <>
              <Button
                tone="ghost"
                size="sm"
                onClick={() =>
                  exportTableCsv(
                    spec.overviewTable.title.toLowerCase().replace(/\s+/g, "-"),
                    columns.map((column) => column.key),
                    tableQuery.data,
                  )
                }
              >
                Export CSV
              </Button>
              <Button
                tone="ghost"
                size="sm"
                onClick={() =>
                  openDrawer({
                    widgetId: tableId,
                    title: spec.overviewTable.title,
                    sql: tableSql,
                    table: spec.overviewTable.table,
                    isChart: false,
                  })
                }
              >
                View SQL
              </Button>
            </>
          }
        />
      </div>
    </div>
  );
}
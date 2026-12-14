"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/openui/FilterBar";
import { KpiCard } from "@/components/openui/KpiCard";
import { SqlChart, type ChartDatum } from "@/components/openui/SqlChart";
import { SqlTable, type TableColumn } from "@/components/openui/SqlTable";
import { ActionBar } from "@/components/workbench/ActionBar";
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

export function formatFromValues(key: string, rows: SqlRow[]): SqlFormat {
  const sample = rows.find((row) => row[key] !== null && row[key] !== undefined)?.[key];
  if (/_at$|date|time|month/i.test(key)) return "date";
  if (typeof sample === "number") {
    return /amount|total|price|revenue|arr|spend|value|cost|balance/i.test(key) ? "currency" : "number";
  }
  if (key === "id" || key === "__rowid") return "mono";
  return "text";
}

export function deriveColumns(returned: string[], rows: SqlRow[], specColumns: SqlColumnSpec[]): TableColumn[] {
  const specByKey = new Map(specColumns.map((column) => [column.key, column]));
  const visible = returned.filter((key) => key !== "__rowid");
  const width = `${Math.floor(100 / Math.max(visible.length, 1))}%`;

  return visible.map((key) => {
    const match = specByKey.get(key);
    if (match) return { ...match };
    const format = formatFromValues(key, rows);
    return {
      key,
      label: key.replace(/_/g, " ").replace(/^./, (character) => character.toUpperCase()),
      format,
      align: format === "number" || format === "currency" ? ("right" as const) : undefined,
      width,
    };
  });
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
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const workerSchema = useWorkbench((state) => state.workerSchema);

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
    returnedKeys.length === 0 ||
    specColumns.every((column) => returnedKeys.includes(column.key));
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
    <div className="flex min-h-[calc(100dvh-150px)] flex-col">
      {/* The page states what is loaded before it asks anything of you. */}
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-5">
        <div className="min-w-0">
          <h1 className="truncate type-heading text-[1.125rem] font-medium text-[var(--text-primary)]">
            {spec.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="fact">
              file <b>{fileLabel ?? spec.file ?? "database"}</b>
            </span>
            <span className="fact">
              tables <b>{fmtNumber(workerSchema?.tables.length ?? 0)}</b>
            </span>
            <span className="fact">
              rows <b>{fmtNumber(workerSchema?.totalRows ?? 0)}</b>
            </span>
            <span className="fact">kept in your browser</span>
          </p>
        </div>
      </header>

      <ActionBar />

      <div className="mt-4">
        <FilterBar />
      </div>

      <div className="kpi-strip mt-6 grid grid-cols-2 gap-x-6 gap-y-7 border-y border-[var(--border-hairline)] py-5 lg:grid-cols-4 lg:gap-x-0">
        {spec.kpis.map((kpi, index) => (
          <div
            key={kpi.id}
            className={
              index === 0
                ? "min-w-0"
                : "min-w-0 lg:border-l lg:border-[var(--border-hairline)] lg:pl-6"
            }
          >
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

      <div className="mt-5 grid flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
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
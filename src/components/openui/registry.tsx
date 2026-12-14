"use client";

import { type ComponentRenderProps, createLibrary, defineComponent } from "@openuidev/react-lang";
import { createContext, useContext, useEffect, useState, type CSSProperties } from "react";
import type { z } from "zod";
import { FilterBar, type FilterBarOverrides } from "@/components/openui/FilterBar";
import { KpiCard } from "@/components/openui/KpiCard";
import { MutationCard } from "@/components/openui/MutationCard";
import { SchemaMap, schemaToCards } from "@/components/openui/SchemaMap";
import { SqlChart } from "@/components/openui/SqlChart";
import { SqlTable, type TableColumn } from "@/components/openui/SqlTable";
import { SessionBar } from "@/components/openui/SessionBar";
import { Button } from "@/components/ui/button";
import { ActionBar } from "@/components/workbench/ActionBar";
import { ExplorerView } from "@/components/workbench/ExplorerView";
import {
  deriveColumns,
  firstMetric,
  formatKpi,
  toChartData,
  withParamDefaults,
} from "@/components/workbench/OverviewView";
import { SchemaView } from "@/components/workbench/SchemaView";
import { useLocalSql } from "@/hooks/useLocalSql";
import {
  chartProps,
  drawerProps,
  filterBarProps,
  kpiProps,
  mutationProps,
  schemaMapProps,
  tableProps,
  workspaceProps,
} from "@/lib/openui/schema";
import { exportTableCsv } from "@/lib/export";
import { cn, fmtNumber } from "@/lib/format";
import { getSqliteClient } from "@/lib/sqlite/client";
import type { DryRunResult, SqlParams, WorkerSchemaSummary } from "@/lib/sqlite/types";
import {
  buildFilterParams,
  buildRangeBounds,
  type SqlMutationSpec,
  type WorkbenchSpec,
} from "@/lib/sqlite/workbench-spec";
import { useWorkbench } from "@/store/workbench";

/* ------------------------------------------------------------- utilities */

function slug(value: string): string {
  const next = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return next === "" ? "widget" : next;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "The preview could not be prepared.";
}

const FilterBarMetaContext = createContext<FilterBarOverrides | null>(null);

function readFilterBarMeta(node: unknown): FilterBarOverrides | null {
  if (!node || typeof node !== "object") return null;
  const rawProps = (node as { props?: unknown }).props;
  if (!rawProps || typeof rawProps !== "object") return null;
  const p = rawProps as Record<string, unknown>;
  const str = (key: string) => (typeof p[key] === "string" && p[key].trim() !== "" ? p[key].trim() : undefined);
  return {
    dimensionColumn: str("dimensionColumn"),
    dimensionLabel: str("dimensionLabel"),
    dimensionParam: str("dimensionParam"),
    statusColumn: str("statusColumn"),
    statusLabel: str("statusLabel"),
    dateColumn: str("dateColumn"),
    searchPlaceholder: str("searchPlaceholder"),
  };
}

function dateMaxFromSchema(
  schema: ReturnType<typeof useSession>["schema"],
  columnName: string | undefined,
): string | undefined {
  if (!schema || !columnName) return undefined;
  const target = columnName.toLowerCase();
  for (const table of schema.tables) {
    const col = table.columns.find((c) => c.name.toLowerCase() === target);
    if (col && typeof col.max === "string" && col.max.trim() !== "") {
      return col.max.slice(0, 10);
    }
  }
  return undefined;
}

function humanizeParam(name: string): string {
  const spaced = name
    .replace(/^:/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  if (spaced === "") return "Filter";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function bindSqlParams(
  sql: string,
  spec: WorkbenchSpec | null,
  schema: ReturnType<typeof useSession>["schema"],
  filters: ReturnType<typeof useSession>["filters"],
  fbMeta: FilterBarOverrides | null,
  options: { omitDimension?: boolean } = {},
): SqlParams {
  const referenceDate = dateMaxFromSchema(schema, fbMeta?.dateColumn) ?? spec?.filterSpec.date?.maxDate;
  const params: SqlParams = spec
    ? buildFilterParams(spec, filters, { ...options, referenceDate })
    : {};

  const dimValue = options.omitDimension ? null : filters.dimension;
  const statusValue = filters.status.trim() === "" ? null : filters.status;
  const bounds = buildRangeBounds(filters.range, referenceDate);
  const searchTerm = filters.query.trim().toLowerCase();
  const searchValue = searchTerm === "" ? null : `%${searchTerm}%`;

  const dimKeys = new Set<string>(["dimension"]);
  const addKey = (raw?: string | null) => {
    if (!raw) return;
    const clean = raw.replace(/^:/, "").trim();
    if (clean === "") return;
    dimKeys.add(clean.toLowerCase());
    if (!options.omitDimension) params[`:${clean}`] = dimValue;
  };
  addKey(spec?.filterSpec.dimension?.param);
  addKey(spec?.filterSpec.dimension?.column);
  addKey(fbMeta?.dimensionParam);
  addKey(fbMeta?.dimensionColumn);
  addKey(filters.dimensionParam);

  const statusKeys = new Set<string>(["status"]);
  const addStatusKey = (raw?: string | null) => {
    if (!raw) return;
    const clean = raw.replace(/^:/, "").trim();
    if (clean === "") return;
    statusKeys.add(clean.toLowerCase());
    params[`:${clean}`] = statusValue;
  };
  addStatusKey(spec?.filterSpec.status?.param);
  addStatusKey(spec?.filterSpec.status?.column);
  addStatusKey(fbMeta?.statusColumn);

  params[":from"] = bounds.from;
  params[":prevFrom"] = bounds.prevFrom;
  params[":prevTo"] = bounds.prevTo;
  params[":search"] = searchValue;

  // Match case-insensitive :param placeholders in LLM-generated SQL (e.g. :BillingCountry vs :billingcountry).
  const normalizedSql = sql.replace(/'(?:''|[^'])*'/g, "''");
  for (const match of normalizedSql.matchAll(/:([a-z_][\w]*)/gi)) {
    const raw = match[1];
    const key = `:${raw}`;
    if (key in params) continue;
    const lower = raw.toLowerCase();
    if (!options.omitDimension && dimKeys.has(lower)) {
      params[key] = dimValue;
    } else if (statusKeys.has(lower)) {
      params[key] = statusValue;
    } else if (lower === "from") {
      params[key] = bounds.from;
    } else if (lower === "prevfrom") {
      params[key] = bounds.prevFrom;
    } else if (lower === "prevto") {
      params[key] = bounds.prevTo;
    } else if (lower === "search" || lower === "query" || lower === "q") {
      params[key] = searchValue;
    }
  }

  return withParamDefaults(sql, params);
}

function inferChartFormat(
  title: string,
  yKey: string,
  provided: "currency" | "number" | undefined,
): "currency" | "number" {
  if (provided !== undefined) return provided;
  return /arr|rev|spend|amount|price|sales|total|cost|value/i.test(`${title} ${yKey}`)
    ? "currency"
    : "number";
}

function filtersActive(
  spec: WorkbenchSpec | null,
  filters: ReturnType<typeof useSession>["filters"],
): boolean {
  const defaultRange = spec?.filterSpec.defaultRange ?? "all";
  return (
    filters.dimension !== null ||
    filters.status !== "" ||
    filters.range !== defaultRange ||
    filters.query !== ""
  );
}

function useSession() {
  return {
    spec: useWorkbench((state) => state.workbenchSpec),
    schema: useWorkbench((state) => state.workerSchema),
    filters: useWorkbench((state) => state.filters),
    savedSql: useWorkbench((state) => state.savedSql),
    openDrawer: useWorkbench((state) => state.openDrawer),
    toggleDimension: useWorkbench((state) => state.toggleDimension),
    resetFilters: useWorkbench((state) => state.resetFilters),
    activeTable: useWorkbench((state) => state.activeTable),
    setActiveTable: useWorkbench((state) => state.setActiveTable),
    editCell: useWorkbench((state) => state.editCell),
    mutating: useWorkbench((state) => state.mutating),
    changes: useWorkbench((state) => state.changes),
    workerStatus: useWorkbench((state) => state.workerStatus),
    openUiStatus: useWorkbench((state) => state.openUiStatus),
    dbRevision: useWorkbench((state) => state.dbRevision),
    applyMutation: useWorkbench((state) => state.applyMutation),
    undoChange: useWorkbench((state) => state.undoChange),
  };
}

/* ------------------------------------------------------------ skeletons */

function Pulse({
  className,
  style,
  animated = true,
}: {
  className: string;
  style?: CSSProperties;
  animated?: boolean;
}) {
  return (
    <span
      aria-hidden
      style={style}
      className={`block rounded-cap bg-[var(--bg-subtle-fill)] ${
        animated ? "animate-pulse motion-reduce:animate-none" : ""
      } ${className}`}
    />
  );
}

/** Four typographic placeholders that match the real KPI grid exactly. */
export function KpiSkeletonStrip({ animated = true }: { animated?: boolean } = {}) {
  return (
    <div className="kpi-strip grid grid-cols-2 gap-6 pt-1 lg:grid-cols-4 lg:gap-8" aria-hidden>
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="space-y-3">
          <Pulse className="h-3 w-20" animated={animated} />
          <Pulse className="h-8 w-32" animated={animated} />
          <Pulse className="h-3 w-24" animated={animated} />
        </div>
      ))}
    </div>
  );
}

export function PanelSkeleton({
  variant,
  animated = true,
}: {
  variant: "chart" | "table";
  animated?: boolean;
}) {
  return (
    <div className="panel flex h-full min-h-[300px] flex-col rounded-card p-4" aria-hidden>
      <div className="flex items-center justify-between gap-3">
        <Pulse className="h-3.5 w-28" animated={animated} />
        <Pulse className="h-6 w-20 rounded-inner" animated={animated} />
      </div>
      {variant === "chart" ? (
        <div className="mt-6 flex-1 space-y-5">
          {[70, 46, 30, 14].map((width) => (
            <div key={width} className="flex items-center gap-3">
              <Pulse className="h-3 w-16 shrink-0" animated={animated} />
              <Pulse className="h-6" style={{ width: `${width}%` }} animated={animated} />
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-4 flex-1 space-y-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="flex items-center gap-4">
              <Pulse className="h-3 w-1/3" animated={animated} />
              <Pulse className="h-3 w-1/4" animated={animated} />
              <Pulse className="h-3 w-16" animated={animated} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Full calm shell while the first OpenUI program streams in: same geometry as the real canvas. */
export function WorkbenchSkeleton() {
  return (
    <div className="space-y-6" aria-busy>
      <div className="h-10 rounded-panel border border-transparent bg-[var(--bg-surface)] shadow-[var(--shadow-surface)]" />
      <div className="flex min-h-11 items-center rounded-panel border border-transparent bg-[var(--bg-surface)] px-3 py-1.5 shadow-[var(--shadow-surface)]">
        <Pulse className="h-3 w-40" />
      </div>
      <KpiSkeletonStrip />
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <PanelSkeleton variant="chart" />
        <PanelSkeleton variant="table" />
      </div>
    </div>
  );
}

export function CleanupEmptyPanel() {
  return (
    <section className="panel rounded-card px-4 py-6">
      <p className="type-compact text-[var(--text-muted)]">
        No suggested cleanup changes for this database.
      </p>
    </section>
  );
}

/* ------------------------------------------------------- local health */

export const CLEANUP_PROMPT =
  "Audit this database for anomalies (nulls, duplicates, casing, orphans) and propose safe SQL cleanup mutations";

interface HealthFinding {
  table: string;
  column: string;
  nullCount: number;
  pct: number;
}

/** Pure schema arithmetic: no worker call, no model call, no latency. */
function healthFindings(schema: WorkerSchemaSummary | null): HealthFinding[] {
  if (schema === null) return [];
  const found: HealthFinding[] = [];
  for (const table of schema.tables) {
    for (const column of table.columns) {
      if (column.nullCount <= 0) continue;
      found.push({
        table: table.name,
        column: column.name,
        nullCount: column.nullCount,
        pct: table.rowCount > 0 ? (column.nullCount / table.rowCount) * 100 : 0,
      });
    }
  }
  return found.sort((a, b) => b.nullCount - a.nullCount).slice(0, 6);
}

/** A tiny share of a big table still reads as `0%` without this. */
function pctLabel(pct: number): string {
  if (!Number.isFinite(pct)) return "—";
  const rounded = pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
  if (rounded === 0 && pct > 0) return "<1";
  return String(rounded);
}

/**
 * Zero-LLM readout of the loaded database, so the Cleanup tab is informative before any scan
 * and stays useful when a custom database ships no pre-generated cleanup changes.
 */
export function LocalHealthPanel({ hasMutations = false }: { hasMutations?: boolean }) {
  const schema = useWorkbench((state) => state.workerSchema);
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const reshaping = useWorkbench((state) => state.reshaping);
  const openUiProgram = useWorkbench((state) => state.openUiProgram);
  const setActiveTable = useWorkbench((state) => state.setActiveTable);
  const setTab = useWorkbench((state) => state.setTab);
  const runActionCommand = useWorkbench((state) => state.runActionCommand);
  const generateFromIntent = useWorkbench((state) => state.generateFromIntent);

  const findings = healthFindings(schema);
  const tableCount = schema?.tables.length ?? 0;
  const emptyTables = schema?.tables.filter((table) => table.rowCount === 0).length ?? 0;
  const loaded = workerStatus === "ready" && schema !== null;
  const canScan = workerStatus === "ready" && !reshaping;

  const scan = () => {
    if (!canScan) return;
    // A visible layout reshapes in place, so a rescan never blanks the canvas.
    if (openUiProgram !== null) {
      void runActionCommand(CLEANUP_PROMPT);
      return;
    }
    void generateFromIntent(CLEANUP_PROMPT, { targetTab: "cleanup" });
  };

  const hasBody = findings.length > 0 || !hasMutations;

  return (
    <section className="panel rounded-card">
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 px-4 py-3",
          hasBody && "border-b border-[var(--border-hairline)]",
        )}
      >
        <div className="min-w-0">
          <h2 className="type-heading font-medium text-[var(--text-primary)]">Local data health</h2>
          <p className="mt-0.5 type-micro text-[var(--text-muted)]">
            {findings.length > 0
              ? `${fmtNumber(findings.length)} ${findings.length === 1 ? "column" : "columns"} with missing values`
              : "No missing values found"}
          </p>
        </div>
        <Button tone="secondary" size="sm" disabled={!canScan} onClick={scan}>
          {hasMutations ? "Scan deeper with AI" : "Scan for cleanup"}
        </Button>
      </div>

      {findings.length > 0 ? (
        <div className="px-4 py-2">
          {findings.map((finding, index) => (
            <div
              key={`${finding.table}.${finding.column}`}
              className={cn(
                "flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5",
                index > 0 && "border-t border-[var(--border-hairline)]",
              )}
            >
              <span
                title={`${finding.table}.${finding.column}`}
                className="min-w-0 grow truncate font-mono type-compact text-[var(--text-primary)]"
              >
                {finding.table}.{finding.column}
              </span>
              <span className="vsep hidden shrink-0 sm:inline-block" aria-hidden />
              <span className="num shrink-0 font-mono type-micro whitespace-nowrap text-[var(--warn)]">
                {fmtNumber(finding.nullCount)} null ({pctLabel(finding.pct)}%)
              </span>
              <Button
                tone="ghost"
                size="sm"
                className="ml-auto shrink-0"
                onClick={() => {
                  setActiveTable(finding.table);
                  setTab("explorer");
                }}
              >
                Inspect
              </Button>
            </div>
          ))}
        </div>
      ) : !hasMutations ? (
        <p className="px-4 py-3 type-compact leading-[1.45] text-[var(--text-muted)]">
          {loaded ? (
            <>
              No missing values detected across {fmtNumber(tableCount)} tables.{" "}
              {emptyTables > 0
                ? `${fmtNumber(emptyTables)} ${emptyTables === 1 ? "table is" : "tables are"} empty. `
                : ""}
              Run an AI scan to check for duplicates, casing issues, or orphan rows.
            </>
          ) : (
            "Reading the local database…"
          )}
        </p>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------- widgets */

function WorkspaceWidget({ props, renderNode }: ComponentRenderProps<z.infer<typeof workspaceProps>>) {
  const tab = useWorkbench((state) => state.tab);
  const status = useWorkbench((state) => state.openUiStatus);
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const schema = useWorkbench((state) => state.workerSchema);

  if (tab === "explorer") return <ExplorerView />;
  if (tab === "schema") return <SchemaView />;
  if (tab === "cleanup") {
    const mutations = props.mutations ?? [];
    return (
      <div className="space-y-6">
        <SessionBar />
        {mutations.length > 0 ? (
          <div className="space-y-4">{renderNode(mutations)}</div>
        ) : null}
        <LocalHealthPanel hasMutations={mutations.length > 0} />
      </div>
    );
  }

  const charts = props.charts ?? [];
  const tables = props.tables ?? [];
  const primaryChart = charts[0];
  const primaryTable = tables[0];
  const extraCharts = charts.slice(1);
  const extraTables = tables.slice(1);
  const fbMeta = readFilterBarMeta(props.filterBar);

  return (
    <FilterBarMetaContext.Provider value={fbMeta}>
      <div className="flex min-h-[calc(100dvh-150px)] flex-col" aria-busy={status === "streaming"}>
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-5">
          <div className="min-w-0">
            <h1 className="truncate type-heading text-[1.125rem] font-medium text-[var(--text-primary)]">
              {props.title}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="fact">
                file <b>{fileLabel ?? "database"}</b>
              </span>
              <span className="fact">
                tables <b>{fmtNumber(schema?.tables.length ?? 0)}</b>
              </span>
              <span className="fact">
                rows <b>{fmtNumber(schema?.totalRows ?? 0)}</b>
              </span>
              <span className="fact">kept in your browser</span>
            </p>
          </div>
        </header>

        <ActionBar />

        <div className="mt-4">
          {props.filterBar !== undefined ? renderNode(props.filterBar) : <FilterBar />}
        </div>

        <div className="kpi-strip mt-6 grid grid-cols-2 gap-x-6 gap-y-7 border-y border-[var(--border-hairline)] py-5 lg:grid-cols-4 lg:gap-x-0">
          {props.kpis.length > 0 ? renderNode(props.kpis) : (
            <KpiSkeletonStrip animated={status === "streaming"} />
          )}
        </div>

        <div className="mt-5 grid flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
          <div className="min-w-0" data-panel="charts">
            {primaryChart !== undefined ? renderNode(primaryChart) : (
              <PanelSkeleton variant="chart" animated={status === "streaming"} />
            )}
          </div>
          <div className="min-w-0" data-panel="tables">
            {primaryTable !== undefined ? renderNode(primaryTable) : (
              <PanelSkeleton variant="table" animated={status === "streaming"} />
            )}
          </div>
        </div>

        {extraCharts.length > 0 ? (
          <div
            className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 [&>section]:min-h-[320px]"
            data-panel="extra-charts"
          >
            {renderNode(extraCharts)}
          </div>
        ) : null}

        {extraTables.length > 0 ? (
          <div
            className={
              extraTables.length === 1
                ? "mt-4 grid grid-cols-1 gap-4"
                : "mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2"
            }
            data-panel="extra-tables"
          >
            {renderNode(extraTables)}
          </div>
        ) : null}
      </div>
    </FilterBarMetaContext.Provider>
  );
}

function FilterBarWidget({ props }: ComponentRenderProps<z.infer<typeof filterBarProps>>) {
  return <FilterBar overrides={props} />;
}

function KpiCardWidget({ props }: ComponentRenderProps<z.infer<typeof kpiProps>>) {
  const { spec, schema, filters, savedSql, openDrawer, openUiStatus } = useSession();
  const fbMeta = useContext(FilterBarMetaContext);
  // Streaming props are still truncated: never execute a half-parsed statement.
  const streaming = openUiStatus === "streaming";
  const widgetId = `kpi-${props.label}`;
  const sql = savedSql[widgetId] ?? props.sql;
  const params = bindSqlParams(sql, spec, schema, filters, fbMeta);
  const referenceDate = dateMaxFromSchema(schema, fbMeta?.dateColumn) ?? spec?.filterSpec.date?.maxDate;
  const bounds = buildRangeBounds(filters.range, referenceDate);
  const showDelta = Boolean(props.prevSql) && filters.range !== "all" && bounds.prevFrom !== null;

  const current = useLocalSql(sql, params, {
    widgetId,
    widgetTitle: props.label,
    widgetKind: "read",
    enabled: !streaming,
    selfHeal: !streaming,
  });
  const previous = useLocalSql(
    props.prevSql ?? null,
    props.prevSql ? bindSqlParams(props.prevSql, spec, schema, filters, fbMeta) : undefined,
    { enabled: showDelta && !streaming },
  );

  const value = firstMetric(current.data, current.columns);
  const previousValue = firstMetric(previous.data, previous.columns);
  const delta =
    showDelta && value !== null && previousValue !== null && previousValue !== 0
      ? ((value - previousValue) / Math.abs(previousValue)) * 100
      : null;
  const inspectSql = current.healedSql ?? sql;

  return (
    <KpiCard
      label={props.label}
      value={formatKpi(value, props.format)}
      delta={delta}
      subtext={props.subtext}
      sql={inspectSql}
      healing={current.healing}
      error={current.error}
      onOpen={() =>
        openDrawer({
          widgetId,
          title: props.label,
          sql: inspectSql,
          table: spec?.primaryTable ?? "",
          isChart: false,
        })
      }
      onInspectSql={() =>
        openDrawer({
          widgetId,
          title: props.label,
          sql: inspectSql,
          table: spec?.primaryTable ?? "",
          isChart: false,
        })
      }
    />
  );
}

function SqlChartWidget({ props }: ComponentRenderProps<z.infer<typeof chartProps>>) {
  const { spec, schema, filters, savedSql, openDrawer, toggleDimension, resetFilters, openUiStatus } = useSession();
  const fbMeta = useContext(FilterBarMetaContext);
  const streaming = openUiStatus === "streaming";
  const widgetId = `chart-${props.title}`;
  const sql = savedSql[widgetId] ?? props.sql;
  const chartParam = props.filterParam?.replace(/^:/, "").trim() || fbMeta?.dimensionParam?.replace(/^:/, "").trim() || null;
  const activeParam = filters.dimensionParam?.replace(/^:/, "").trim() || null;
  const isSameChartDimension =
    activeParam === null ||
    chartParam === null ||
    activeParam.toLowerCase() === chartParam.toLowerCase();
  const chartParams = bindSqlParams(sql, spec, schema, filters, fbMeta, {
    omitDimension: isSameChartDimension,
  });
  const query = useLocalSql(sql, chartParams, {
    widgetId,
    widgetTitle: props.title,
    widgetKind: "read",
    enabled: !streaming,
    selfHeal: !streaming,
  });
  const format = inferChartFormat(props.title, props.yKey, props.format);
  const canFilter = chartParam !== null || spec?.filterSpec.dimension != null;
  const chartLabel =
    chartParam !== null
      ? (fbMeta?.dimensionParam?.replace(/^:/, "").toLowerCase() === chartParam.toLowerCase() && fbMeta.dimensionLabel
          ? fbMeta.dimensionLabel
          : humanizeParam(chartParam))
      : (spec?.filterSpec.dimension?.label ?? props.title);
  const inspectSql = query.healedSql ?? sql;

  return (
    <SqlChart
      title={props.title}
      type={props.type}
      data={toChartData(query.data, props.xKey, props.yKey)}
      format={format}
      active={isSameChartDimension ? filters.dimension : null}
      error={query.error}
      healing={query.healing}
      emptyLabel={filtersActive(spec, filters) ? "No rows for these filters" : "No data to chart"}
      onClearFilters={filtersActive(spec, filters) ? resetFilters : undefined}
      onToggle={(label) => {
        if (canFilter) {
          toggleDimension(label, { param: chartParam, label: chartLabel });
        }
      }}
      onViewSql={() =>
        openDrawer({
          widgetId,
          title: props.title,
          sql: inspectSql,
          table: spec?.primaryTable ?? "",
          isChart: true,
        })
      }
      onInspectSql={() =>
        openDrawer({
          widgetId,
          title: props.title,
          sql: inspectSql,
          table: spec?.primaryTable ?? "",
          isChart: true,
        })
      }
    />
  );
}

function SqlTableWidget({ props }: ComponentRenderProps<z.infer<typeof tableProps>>) {
  const { spec, schema, filters, savedSql, openDrawer, editCell, resetFilters, openUiStatus } =
    useSession();
  const fbMeta = useContext(FilterBarMetaContext);
  const streaming = openUiStatus === "streaming";
  const widgetId = `table-${props.title}`;
  const sql = savedSql[widgetId] ?? props.sql;
  const params = bindSqlParams(sql, spec, schema, filters, fbMeta);
  const query = useLocalSql(sql, params, {
    widgetId,
    widgetTitle: props.title,
    widgetKind: "read",
    enabled: !streaming,
    selfHeal: !streaming,
  });
  const specTable = spec?.overviewTable;
  const tableName = props.tableName ?? specTable?.table ?? spec?.primaryTable ?? "";
  const specColumns = specTable?.columns ?? [];
  const returned = query.columns.filter((column) => column !== "__rowid");
  const keepSpecColumns =
    specColumns.length > 0 && specColumns.every((column) => returned.includes(column.key));
  const columns: TableColumn[] = keepSpecColumns
    ? (specColumns as TableColumn[])
    : deriveColumns(query.columns, query.data, specColumns);
  const issueKey = specTable?.issueColumn;
  const issue =
    issueKey !== undefined && returned.includes(issueKey)
      ? { key: issueKey, tones: specTable?.issueToneMap ?? {}, defaultTone: "warn" as const }
      : undefined;
  const active = filtersActive(spec, filters);
  const inspectSql = query.healedSql ?? sql;

  return (
    <SqlTable
      title={props.title}
      tableName={tableName}
      data={query.data}
      columns={columns}
      pageSize={Math.min(props.pageSize ?? 8, 8)}
      editable={props.editable ?? false}
      loading={streaming || query.loading}
      error={query.error}
      healing={query.healing}
      issue={issue}
      emptyLabel={active ? "No rows for these filters" : "This table has no rows yet"}
      onInspectSql={() =>
        openDrawer({
          widgetId,
          title: props.title,
          sql: inspectSql,
          table: tableName,
          isChart: false,
        })
      }
      onEdit={(rowId, column, value) => {
        void editCell(tableName, rowId, column, value);
      }}
      onResetFilters={active ? resetFilters : undefined}
      actions={
        <>
          <Button
            tone="ghost"
            size="sm"
            onClick={() =>
              exportTableCsv(
                slug(props.title),
                columns.map((column) => column.key),
                query.data,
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
                widgetId,
                title: props.title,
                sql: inspectSql,
                table: tableName,
                isChart: false,
              })
            }
          >
            View SQL
          </Button>
        </>
      }
    />
  );
}

function MutationCardWidget({ props }: ComponentRenderProps<z.infer<typeof mutationProps>>) {
  const {
    spec,
    changes,
    workerStatus,
    openUiStatus,
    dbRevision,
    mutating,
    applyMutation,
    undoChange,
    openDrawer,
  } = useSession();

  const existing = spec?.mutations.find(
    (entry) => entry.title === props.title || entry.sql === props.sql,
  );
  const mutationId = existing?.id ?? `mutation-${slug(props.title)}`;
  const table = props.tableName ?? existing?.table ?? spec?.primaryTable ?? "";
  const applied = changes.find((change) => change.id === mutationId && change.status === "applied");
  const requestKey = `${mutationId}\u0000${props.sql}\u0000${table}\u0000${workerStatus}\u0000${openUiStatus}\u0000${dbRevision}`;
  const [snapshot, setSnapshot] = useState<{
    key: string;
    result: DryRunResult | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (applied !== undefined || workerStatus !== "ready" || table === "") return;
    // The mutation SQL keeps growing while the program streams; preview only complete text.
    if (openUiStatus === "streaming") return;
    let cancelled = false;

    getSqliteClient()
      .dryRunMutation(props.sql, table, props.previewSql)
      .then((result) => {
        if (!cancelled) setSnapshot({ key: requestKey, result, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSnapshot({ key: requestKey, result: null, error: messageOf(error) });
      });

    return () => {
      cancelled = true;
    };
  }, [applied, openUiStatus, props.previewSql, props.sql, requestKey, table, workerStatus]);

  const current = snapshot?.key === requestKey ? snapshot : null;
  const dryRun = applied !== undefined ? null : (current?.result ?? null);
  const dryRunError = applied !== undefined ? null : (current?.error ?? null);
  const sampleColumns =
    current?.result !== null && current?.result !== undefined && current.result.beforeSample[0] !== undefined
      ? Object.keys(current.result.beforeSample[0])
          .filter((column) => column !== "__rowid")
          .slice(0, 4)
      : undefined;

  const base: SqlMutationSpec = existing
    ? { ...existing, table, sql: props.sql, previewSql: props.previewSql ?? existing.previewSql }
    : {
        id: mutationId,
        title: props.title,
        description: props.description,
        risk: props.risk,
        table,
        sql: props.sql,
        previewSql: props.previewSql,
        columns: [],
        diff: /^\s*delete\b/i.test(props.sql) ? "removed" : "changed",
        expanded: props.risk === "medium",
        action: props.risk === "high" ? "hold" : "apply",
        holdVerb: "delete",
        holdNoun: "rows",
      };
  const mutation: SqlMutationSpec = { ...base, columns: sampleColumns ?? base.columns };

  return (
    <MutationCard
      spec={mutation}
      dryRun={dryRun}
      dryRunError={dryRunError}
      applied={applied !== undefined}
      appliedDetail={applied?.detail}
      mutating={mutating}
      onApply={() => void applyMutation(mutation)}
      onUndo={() => void undoChange(mutationId)}
      onViewSql={() =>
        openDrawer({
          widgetId: `mutation-${mutationId}`,
          title: mutation.title,
          sql: props.sql,
          table,
          isChart: false,
        })
      }
    />
  );
}

function SchemaMapWidget({ props }: ComponentRenderProps<z.infer<typeof schemaMapProps>>) {
  const { schema, activeTable, setActiveTable } = useSession();
  const cards = schemaToCards(schema);
  if (cards.length === 0) return null;

  return (
    <SchemaMap
      cards={cards}
      active={props.activeTable ?? activeTable ?? cards[0].name}
      onSelect={setActiveTable}
    />
  );
}

/** The dock is state-driven; the statement only names the target widget. */
function SqlDrawerWidget() {
  return null;
}

/* -------------------------------------------------------------- library */

export const dropDbLibrary = createLibrary({
  id: "dropdb",
  root: "Workspace",
  components: [
    defineComponent({
      name: "Workspace",
      props: workspaceProps,
      description: "Root workbench shell: title, filter bar, KPI cards, charts, tables, mutations, schema map.",
      component: WorkspaceWidget,
    }),
    defineComponent({
      name: "FilterBar",
      props: filterBarProps,
      description: "Full-width control strip bound to named SQL parameters.",
      component: FilterBarWidget,
    }),
    defineComponent({
      name: "KpiCard",
      props: kpiProps,
      description: "Typographic metric readout; click opens the SQL inspector.",
      component: KpiCardWidget,
    }),
    defineComponent({
      name: "SqlChart",
      props: chartProps,
      description: "Data-bound chart; clicking a mark toggles the bound filter.",
      component: SqlChartWidget,
    }),
    defineComponent({
      name: "SqlTable",
      props: tableProps,
      description: "Interactive grid bound to a local query with inline editing.",
      component: SqlTableWidget,
    }),
    defineComponent({
      name: "MutationCard",
      props: mutationProps,
      description: "Cleanup proposal with a live dry-run diff and a safe apply step.",
      component: MutationCardWidget,
    }),
    defineComponent({
      name: "SchemaMap",
      props: schemaMapProps,
      description: "Relational table overview; clicking a table switches the grid.",
      component: SchemaMapWidget,
    }),
    defineComponent({
      name: "SqlDrawer",
      props: drawerProps,
      description: "Bottom-docked SQL inspector with a live preview.",
      component: SqlDrawerWidget,
    }),
  ],
});

export type DropDbLibrary = typeof dropDbLibrary;

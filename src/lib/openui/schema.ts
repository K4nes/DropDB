import { z } from "zod";
import { createLibrary, createParser, defineComponent } from "@openuidev/lang-core";

/*
 * Server-side contract for POST /api/workbench.
 *
 * Two jobs live here:
 * 1. Validate the request so no raw rows, samples, or row-shaped payloads ever reach the LLM.
 * 2. Define the canonical OpenUI Lang library for the eight DropDB components. The renderers are
 *    `() => null` so this module stays React-free and can run in Node, a route handler, or a test.
 */

export const FORBIDDEN_ROW_KEYS = [
  "rows",
  "data",
  "records",
  "rawRows",
  "sampleRows",
  "values",
] as const;

const FORBIDDEN_ROW_KEY_SET: ReadonlySet<string> = new Set(FORBIDDEN_ROW_KEYS);

function walkForForbiddenKey(value: unknown, path: string, seen: WeakSet<object>): string | null {
  if (value === null || typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = walkForForbiddenKey(value[index], `${path}[${index}]`, seen);
      if (found !== null) return found;
    }
    return null;
  }

  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_ROW_KEY_SET.has(key)) return path === "" ? key : `${path}.${key}`;
    // `topValues` is a legitimate aggregate and is validated strictly by the request schema.
    if (key === "topValues") continue;
    const found = walkForForbiddenKey(child, path === "" ? key : `${path}.${key}`, seen);
    if (found !== null) return found;
  }

  return null;
}

/** Returns the dotted path of the first raw-row key found anywhere in the payload. */
export function findForbiddenRowKey(value: unknown, path = ""): string | null {
  return walkForForbiddenKey(value, path, new WeakSet<object>());
}

const sqlValueSchema = z.union([z.string(), z.number(), z.null()]);

const topValueSchema = z
  .object({
    value: z.union([z.string(), z.number()]),
    count: z.number().int().nonnegative(),
  })
  .strict();

const columnSummarySchema = z
  .object({
    name: z.string(),
    type: z.string(),
    notNull: z.boolean(),
    pk: z.boolean(),
    defaultValue: sqlValueSchema,
    nullCount: z.number(),
    distinctCount: z.number(),
    min: sqlValueSchema,
    max: sqlValueSchema,
    topValues: z.array(topValueSchema).max(5).optional(),
  })
  .strict();

const foreignKeySummarySchema = z
  .object({
    column: z.string(),
    refTable: z.string(),
    refColumn: z.string(),
  })
  .strict();

const tableSummarySchema = z
  .object({
    name: z.string(),
    ddl: z.string(),
    rowCount: z.number(),
    columns: z.array(columnSummarySchema),
    foreignKeys: z.array(foreignKeySummarySchema),
  })
  .strict();

const indexSummarySchema = z
  .object({
    name: z.string(),
    table: z.string(),
    ddl: z.string(),
  })
  .strict();

const viewSummarySchema = z
  .object({
    name: z.string(),
    ddl: z.string(),
  })
  .strict();

/**
 * Schema-only summary shared by every LLM request.
 *
 * `.strict()` on every object means an accidental `rows` / `rawRows` / `values` field is rejected
 * by structure even before `findForbiddenRowKey` names it for the caller.
 */
export const workerSchemaSummarySchema = z
  .object({
    tables: z.array(tableSummarySchema),
    indexes: z.array(indexSummarySchema),
    views: z.array(viewSummarySchema),
    totalRows: z.number(),
  })
  .strict();

export const workbenchRequestSchema = z
  .object({
    fileName: z.string().min(1).max(260),
    schemaSummary: workerSchemaSummarySchema,
    instruction: z.string().max(1000).optional(),
    currentProgram: z.string().max(40_000).optional(),
  })
  .strict();

export type WorkbenchRequestPayload = z.infer<typeof workbenchRequestSchema>;

export type WorkbenchRequestValidation =
  | { ok: true; data: WorkbenchRequestPayload }
  | { ok: false; error: string };

/** Rejects raw-row keys first (naming the path), then validates the schema-only payload. */
export function validateWorkbenchRequest(body: unknown): WorkbenchRequestValidation {
  const forbidden = findForbiddenRowKey(body);
  if (forbidden !== null) {
    return {
      ok: false,
      error: `Raw row data is not allowed in this request. Remove "${forbidden}" and send the schema summary only.`,
    };
  }

  const parsed = workbenchRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue !== undefined && issue.path.length > 0 ? issue.path.join(".") : "body";
    return {
      ok: false,
      error: `Invalid workbench request at ${path}: ${issue?.message ?? "the payload does not match the schema summary contract"}.`,
    };
  }

  return { ok: true, data: parsed.data };
}

/* ------------------------------------------------------------- OpenUI library */

export const filterBarProps = z.object({
  dimensionColumn: z.string().optional(),
  dimensionLabel: z.string().optional(),
  dimensionParam: z.string().optional(),
  statusColumn: z.string().optional(),
  statusLabel: z.string().optional(),
  dateColumn: z.string().optional(),
  searchPlaceholder: z.string().optional(),
});

export const kpiProps = z.object({
  label: z.string(),
  sql: z.string(),
  format: z.enum(["currency", "number", "percent"]),
  subtext: z.string().optional(),
  prevSql: z.string().optional(),
});

export const chartProps = z.object({
  title: z.string(),
  type: z.enum(["bar", "line", "area", "pie"]),
  sql: z.string(),
  xKey: z.string(),
  yKey: z.string(),
  format: z.enum(["currency", "number"]).optional(),
  filterParam: z.string().optional(),
});

export const tableProps = z.object({
  title: z.string(),
  sql: z.string(),
  tableName: z.string().optional(),
  pageSize: z.number().optional(),
  editable: z.boolean().optional(),
});

export const mutationProps = z.object({
  title: z.string(),
  description: z.string(),
  sql: z.string(),
  risk: z.enum(["low", "medium", "high"]),
  tableName: z.string().optional(),
  previewSql: z.string().optional(),
});

export const schemaMapProps = z.object({
  activeTable: z.string().optional(),
});

export const drawerProps = z.object({
  title: z.string().optional(),
  sql: z.string().optional(),
});

const FilterBar = defineComponent({
  name: "FilterBar",
  props: filterBarProps,
  description:
    "Filter controls bound to SQL parameters: dimension, status, date range, and search. Pass empty strings for controls that do not apply.",
  component: () => null,
});

const KpiCard = defineComponent({
  name: "KpiCard",
  props: kpiProps,
  description:
    "Single-value metric. SQL returns exactly one row with one numeric column aliased AS value.",
  component: () => null,
});

const SqlChart = defineComponent({
  name: "SqlChart",
  props: chartProps,
  description:
    "Data-bound chart. SQL returns a label column and a numeric value column; clicking a series filters by filterParam.",
  component: () => null,
});

const SqlTable = defineComponent({
  name: "SqlTable",
  props: tableProps,
  description:
    "Data-bound table. SQL should select rowid AS \"__rowid\" so cells can be edited inline.",
  component: () => null,
});

const MutationCard = defineComponent({
  name: "MutationCard",
  props: mutationProps,
  description:
    "Safe cleanup change with a dry-run before/after preview. Only propose when the schema shows a real anomaly.",
  component: () => null,
});

const SchemaMap = defineComponent({
  name: "SchemaMap",
  props: schemaMapProps,
  description: "Relational map of the database tables; highlights the active table.",
  component: () => null,
});

const SqlDrawer = defineComponent({
  name: "SqlDrawer",
  props: drawerProps,
  description: "Bottom SQL inspector for a widget query.",
  component: () => null,
});

export const workspaceProps = z.object({
  title: z.string(),
  filterBar: z.optional(FilterBar.ref),
  kpis: z.array(KpiCard.ref),
  charts: z.array(SqlChart.ref),
  tables: z.array(SqlTable.ref),
  mutations: z.array(MutationCard.ref).optional(),
  schemaMap: z.optional(SchemaMap.ref),
});

const Workspace = defineComponent({
  name: "Workspace",
  props: workspaceProps,
  description:
    "Root workbench shell: title, filter bar, exactly four KPI cards, one chart, one table, optional cleanup cards, and the schema map.",
  component: () => null,
});

export const dropDbServerLibrary = createLibrary({
  id: "dropdb",
  root: "Workspace",
  components: [FilterBar, KpiCard, SqlChart, SqlTable, MutationCard, SchemaMap, SqlDrawer, Workspace],
});

export const dropDbJsonSchema = dropDbServerLibrary.toJSONSchema();

const dropDbParser = createParser(dropDbJsonSchema);

/** Parses an OpenUI Lang program against the canonical DropDB component library. */
export function parseOpenUiProgram(source: string) {
  return dropDbParser.parse(source);
}


/* ------------------------------------------------------------- SQL repair */

export type SqlFixWidgetKind = "read" | "mutation";

export const sqlFixRequestSchema = z
  .object({
    fileName: z.string().min(1).max(260),
    schemaSummary: workerSchemaSummarySchema,
    badSql: z.string().min(1).max(10_000),
    error: z.string().min(1).max(2_000),
    widgetKind: z.enum(["read", "mutation"]),
    widgetTitle: z.string().max(200).optional(),
  })
  .strict();

export type SqlFixRequestPayload = z.infer<typeof sqlFixRequestSchema>;

export type SqlFixRequestValidation =
  | { ok: true; data: SqlFixRequestPayload }
  | { ok: false; error: string };

/** Rejects raw-row keys first (naming the path), then validates the schema-only repair request. */
export function validateSqlFixRequest(body: unknown): SqlFixRequestValidation {
  const forbidden = findForbiddenRowKey(body);
  if (forbidden !== null) {
    return {
      ok: false,
      error: `Raw row data is not allowed in this request. Remove "${forbidden}" and send the schema summary only.`,
    };
  }

  const parsed = sqlFixRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue !== undefined && issue.path.length > 0 ? issue.path.join(".") : "body";
    return {
      ok: false,
      error: `Invalid SQL repair request at ${path}: ${issue?.message ?? "the payload does not match the repair contract"}.`,
    };
  }

  return { ok: true, data: parsed.data };
}

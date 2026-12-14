export type RowValue = string | number | null;
export type DataRow = Record<string, RowValue>;
export type DataMap = Record<string, DataRow[]>;

export type SampleId = "crm" | "ecommerce" | "finance";

export type Tone = "warn" | "danger";

export interface IssueLabel {
  label: string;
  tone: Tone;
}

export interface SchemaColumn {
  name: string;
  type: string;
  pk?: boolean;
  fk?: string;
  issues?: IssueLabel[];
}

export interface SchemaTable {
  name: string;
  rowCount: number;
  columns: SchemaColumn[];
  issues?: IssueLabel[];
  ddl: string;
}

export type CellFormat = "text" | "mono" | "currency" | "number" | "date";

export interface ColumnSpec {
  key: string;
  label: string;
  format: CellFormat;
  align?: "left" | "right";
  editable?: boolean;
  width?: string;
  strong?: boolean;
}

export interface FlagSpec {
  label: string;
  tone: Tone;
  test: (row: DataRow, ctx: { duplicate: boolean }) => boolean;
}

export interface TableWidgetSpec {
  title: string;
  table: string;
  columns: ColumnSpec[];
  duplicateKey?: string;
  /** Widget-level default used when the global dimension filter is cleared. */
  defaultDimension?: string;
  flags?: FlagSpec[];
}

export interface ChartSpec {
  title: string;
  dimension: string;
  dimensionLabel: string;
  value: string;
  format: "currency" | "number";
  sql: string;
}

export interface FilterSpec {
  dimension: { column: string; label: string; values: string[]; defaultValue?: string };
  status: { column: string; label: string; values: string[] };
  date: { column: string };
}

export type KpiAgg = "sum" | "count" | "nulls" | "dupes" | "avg";

export interface KpiSpec {
  id: string;
  label: string;
  sql: string;
  agg: KpiAgg;
  column?: string;
  where?: (row: DataRow) => boolean;
  format: "currency" | "number";
  /** Quality counters describe the whole table, not the filtered slice. */
  dataset?: boolean;
  delta?: boolean;
  subtext?: string;
  tone?: "default" | "warn";
}

export interface MutationContext {
  duplicateValues: (column: string) => Set<string>;
  accountIds: Set<number>;
}

export type MutationKind =
  | { type: "dedupe"; column: string }
  | { type: "deleteWhere"; test: (row: DataRow, ctx: MutationContext) => boolean }
  | {
      type: "updateWhere";
      column: string;
      test: (row: DataRow, value: string) => boolean;
      transform: (value: string, row: DataRow) => string;
    };

export interface MutationSpec {
  id: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  table: string;
  sql: string;
  kind: MutationKind;
  columns: string[];
  /** Removed rows show a `before` / `after` diff; updates show old / new values. */
  diff: "removed" | "changed";
  /** Renders the before / after diff table on the cleanup card. */
  expanded?: boolean;
  action?: "apply" | "hold";
  holdVerb?: string;
  holdNoun?: string;
  defaultApplied?: boolean;
}

export interface SampleDatabase {
  id: SampleId;
  name: string;
  file: string;
  rowsLabel: string;
  description: string;
  primaryTable: string;
  tables: SchemaTable[];
  data: DataMap;
  filterSpec: FilterSpec;
  chartSpec: ChartSpec;
  kpis: KpiSpec[];
  overviewTable: TableWidgetSpec;
  explorer: { table: string; columns: ColumnSpec[] };
  mutations: MutationSpec[];
  totalRows: number;
}

export interface SampleMeta {
  id: SampleId;
  name: string;
  file: string;
  rowsLabel: string;
  description: string;
}

export type TabKey = "overview" | "explorer" | "cleanup" | "schema";

export type RangeKey = "30d" | "6m" | "12m" | "all";

export const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "30d", label: "Last 30 days" },
  { value: "6m", label: "Last 6 months" },
  { value: "12m", label: "Last 12 months" },
  { value: "all", label: "All time" },
];

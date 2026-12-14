export type SqlValue = string | number | null;
export type SqlParams = Record<string, SqlValue>;
export type SqlRow = Record<string, SqlValue>;

export interface ColumnSummary {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
  defaultValue: SqlValue;
  nullCount: number;
  distinctCount: number;
  min: SqlValue;
  max: SqlValue;
  /** Included ONLY when distinctCount > 0 && distinctCount <= 15 (max 5 values). */
  topValues?: { value: string | number; count: number }[];
}

export interface ForeignKeySummary {
  column: string;
  refTable: string;
  refColumn: string;
}

export interface TableSummary {
  name: string;
  ddl: string;
  rowCount: number;
  columns: ColumnSummary[];
  foreignKeys: ForeignKeySummary[];
}

export interface WorkerSchemaSummary {
  tables: TableSummary[];
  indexes: { name: string; table: string; ddl: string }[];
  views: { name: string; ddl: string }[];
  totalRows: number;
}

export interface QueryResult {
  columns: string[];
  rows: SqlRow[];
  rowCount: number;
}

export interface DryRunResult {
  affectedRows: number;
  beforeSample: SqlRow[];
  afterSample: SqlRow[];
}

export interface ApplyMutationResult {
  affectedRows: number;
  snapshot: Uint8Array;
  schemaSummary: WorkerSchemaSummary;
}

export interface ImportCsvResult {
  tableName: string;
  rowCount: number;
  columns: { name: string; type: "INTEGER" | "REAL" | "TEXT" }[];
  schemaSummary: WorkerSchemaSummary;
}

export interface OpenDbResult {
  schemaSummary: WorkerSchemaSummary;
}

export interface RestoreSnapshotResult {
  schemaSummary: WorkerSchemaSummary;
}

export type WorkerRequest =
  | { id: string; type: "openDb"; bytes: Uint8Array }
  | { id: string; type: "importCsv"; csvText: string; tableName: string }
  | { id: string; type: "getSchemaSummary" }
  | { id: string; type: "execQuery"; sql: string; params?: SqlParams }
  | { id: string; type: "dryRunMutation"; sql: string; previewTable?: string; previewSql?: string }
  | { id: string; type: "applyMutation"; sql: string }
  | { id: string; type: "restoreSnapshot"; bytes: Uint8Array }
  | { id: string; type: "exportDb" };

export type WorkerResponse =
  | { id: string; ok: true; type: "openDb"; result: OpenDbResult }
  | { id: string; ok: true; type: "importCsv"; result: ImportCsvResult }
  | { id: string; ok: true; type: "getSchemaSummary"; result: WorkerSchemaSummary }
  | { id: string; ok: true; type: "execQuery"; result: QueryResult }
  | { id: string; ok: true; type: "dryRunMutation"; result: DryRunResult }
  | { id: string; ok: true; type: "applyMutation"; result: ApplyMutationResult }
  | { id: string; ok: true; type: "restoreSnapshot"; result: RestoreSnapshotResult }
  | { id: string; ok: true; type: "exportDb"; result: Uint8Array }
  | { id: string; ok: false; error: string };

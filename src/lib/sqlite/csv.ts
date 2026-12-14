import Papa from "papaparse";
import type { Database } from "sql.js";
import type {
  ColumnSummary,
  ForeignKeySummary,
  ImportCsvResult,
  SqlValue,
  TableSummary,
  WorkerSchemaSummary,
} from "./types";

type ColumnType = "INTEGER" | "REAL" | "TEXT";

interface ColumnPlan {
  source: string;
  name: string;
  type: ColumnType;
}

interface InferenceState {
  hasValue: boolean;
  integer: boolean;
  numeric: boolean;
}

interface SummaryColumn {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
  defaultValue: SqlValue;
}

const INTEGER_RE = /^[+-]?\d+$/;
const NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const NUMERIC_TYPE_RE = /(INT|REAL|NUM|DEC|FLOAT|DOUBLE|BOOL)/i;
const DATE_TYPE_RE = /(DATE|TIME)/i;
const DATE_NAME_RE = /(^|_|\s)(date|time|month|year|day)$|_at$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}(-\d{2})?/;
const STATS_CHUNK_SIZE = 100;

/** Wraps an identifier in double quotes, doubling any embedded quote. */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Keeps headers readable, collapses control characters, and falls back for blank names. */
export function sanitizeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned === "") return fallback;
  return cleaned.length > 120 ? cleaned.slice(0, 120).trim() : cleaned;
}

function isIntegerToken(value: string): boolean {
  if (!INTEGER_RE.test(value)) return false;
  // Leading zeros signal identifiers (zip codes, account numbers), not numbers.
  const digits = value.replace(/^[+-]/, "");
  if (digits.length > 1 && digits.startsWith("0")) return false;
  return Number.isSafeInteger(Number(value));
}

function isNumericToken(value: string): boolean {
  if (!NUMERIC_RE.test(value)) return false;
  // "01234" is a zip code, not the number 1234.
  if (/^[+-]?0\d/.test(value)) return false;
  return Number.isFinite(Number(value));
}

function convertValue(raw: unknown, type: ColumnType): SqlValue {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();
  if (trimmed === "") return null;

  if (type === "INTEGER") return isIntegerToken(trimmed) ? Number(trimmed) : raw;
  if (type === "REAL") return isNumericToken(trimmed) ? Number(trimmed) : raw;
  return raw;
}

function uniqueTableName(db: Database, base: string): string {
  const existing = new Set<string>();
  // SQLite keeps tables, views, indexes and triggers in one namespace.
  const rows = db.exec("SELECT name FROM sqlite_master")[0]?.values ?? [];
  for (const row of rows) {
    const name = row[0];
    if (typeof name === "string") existing.add(name.toLowerCase());
  }

  if (!existing.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (existing.has(`${base}_${suffix}`.toLowerCase())) suffix += 1;
  return `${base}_${suffix}`;
}

function planColumns(
  fields: string[],
  renamedHeaders: Record<string, string> | null | undefined,
): ColumnPlan[] {
  const used = new Set<string>();
  return fields.map((field, index) => {
    // Papa renames duplicate headers; map back so our own, readable suffix wins.
    const header =
      renamedHeaders && Object.prototype.hasOwnProperty.call(renamedHeaders, field)
        ? renamedHeaders[field]
        : field;
    const base = sanitizeIdentifier(header, `col_${index + 1}`);
    let name = base;
    let suffix = 2;
    while (used.has(name.toLowerCase())) {
      name = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(name.toLowerCase());
    return { source: field, name, type: "TEXT" as ColumnType };
  });
}

function inferTypes(
  rows: Record<string, string | undefined>[],
  columns: ColumnPlan[],
): InferenceState[] {
  const state: InferenceState[] = columns.map(() => ({
    hasValue: false,
    integer: true,
    numeric: true,
  }));
  let undecided = columns.length;

  for (const row of rows) {
    if (undecided === 0) break;

    for (let index = 0; index < columns.length; index += 1) {
      const current = state[index];
      if (!current.integer && !current.numeric) continue;

      const raw = row[columns[index].source];
      if (typeof raw !== "string") continue;
      const value = raw.trim();
      if (value === "") continue;

      current.hasValue = true;
      if (current.integer && !isIntegerToken(value)) current.integer = false;
      if (current.numeric && !isNumericToken(value)) current.numeric = false;
      if (!current.integer && !current.numeric) undecided -= 1;
    }
  }

  return state;
}

function resolveType(state: InferenceState): ColumnType {
  if (!state.hasValue) return "TEXT";
  if (state.integer) return "INTEGER";
  if (state.numeric) return "REAL";
  return "TEXT";
}

function summaryText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function summaryCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Blobs never become summary values, so they collapse to null. */
function summaryScalar(value: unknown): SqlValue {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return null;
}

/** Mirrors introspect.ts: min/max survive only on numeric, temporal or ISO-date columns. */
function exposeMinMax(column: SummaryColumn, min: SqlValue, max: SqlValue): boolean {
  if (NUMERIC_TYPE_RE.test(column.type)) return true;
  if (DATE_TYPE_RE.test(column.type)) return true;
  if (DATE_NAME_RE.test(column.name)) return true;
  if (typeof min === "number" && typeof max === "number") return true;
  return (
    (typeof min === "string" && ISO_DATE_RE.test(min)) ||
    (typeof max === "string" && ISO_DATE_RE.test(max))
  );
}

function summarizeTopValues(
  db: Database,
  table: string,
  column: string,
): { value: string | number; count: number }[] {
  const ident = quoteIdent(column);
  const rows =
    db.exec(
      `SELECT ${ident} AS value, COUNT(*) AS cnt FROM ${quoteIdent(table)} ` +
        `WHERE ${ident} IS NOT NULL GROUP BY ${ident} ORDER BY cnt DESC, value ASC LIMIT 5`,
    )[0]?.values ?? [];

  const values: { value: string | number; count: number }[] = [];
  for (const row of rows) {
    const value = summaryScalar(row[0]);
    if (value === null) continue;
    values.push({ value, count: summaryCount(row[1]) });
  }
  return values;
}

function summarizeStats(
  db: Database,
  table: string,
  columns: SummaryColumn[],
): ColumnSummary[] {
  const summaries: ColumnSummary[] = [];

  for (let start = 0; start < columns.length; start += STATS_CHUNK_SIZE) {
    const chunk = columns.slice(start, start + STATS_CHUNK_SIZE);
    const parts: string[] = [];
    chunk.forEach((column, index) => {
      const ident = quoteIdent(column.name);
      parts.push(`SUM(CASE WHEN ${ident} IS NULL THEN 1 ELSE 0 END) AS n${index}`);
      parts.push(`COUNT(DISTINCT ${ident}) AS d${index}`);
      parts.push(`MIN(${ident}) AS lo${index}`);
      parts.push(`MAX(${ident}) AS hi${index}`);
    });

    const statsRow = db.exec(`SELECT ${parts.join(", ")} FROM ${quoteIdent(table)}`)[0]?.values[0] ?? [];
    chunk.forEach((column, index) => {
      const offset = index * 4;
      const min = summaryScalar(statsRow[offset + 2]);
      const max = summaryScalar(statsRow[offset + 3]);
      const distinctCount = summaryCount(statsRow[offset + 1]);
      const expose = exposeMinMax(column, min, max);

      const summary: ColumnSummary = {
        name: column.name,
        type: column.type,
        notNull: column.notNull,
        pk: column.pk,
        defaultValue: column.defaultValue,
        nullCount: summaryCount(statsRow[offset]),
        distinctCount,
        min: expose ? min : null,
        max: expose ? max : null,
      };
      if (distinctCount > 0 && distinctCount <= 15) {
        const topValues = summarizeTopValues(db, table, column.name);
        if (topValues.length > 0) summary.topValues = topValues;
      }
      summaries.push(summary);
    });
  }

  return summaries;
}

function summarizeTable(db: Database, table: string, ddl: string): TableSummary {
  const info = db.exec(`PRAGMA table_info(${quoteIdent(table)})`)[0]?.values ?? [];
  const columns: SummaryColumn[] = info.map((row) => ({
    name: summaryText(row[1]),
    type: summaryText(row[2]),
    notNull: summaryCount(row[3]) === 1,
    pk: summaryCount(row[5]) > 0,
    defaultValue: summaryScalar(row[4]),
  }));

  const summaries = summarizeStats(db, table, columns);
  const rowCount = summaryCount(
    db.exec(`SELECT COUNT(*) FROM ${quoteIdent(table)}`)[0]?.values[0]?.[0],
  );
  const foreignKeys: ForeignKeySummary[] = (
    db.exec(`PRAGMA foreign_key_list(${quoteIdent(table)})`)[0]?.values ?? []
  ).map((row) => ({
    column: summaryText(row[3]),
    refTable: summaryText(row[2]),
    refColumn: summaryText(row[4]) || "rowid",
  }));

  return { name: table, ddl, rowCount, columns: summaries, foreignKeys };
}

/** Used when no summarizer is injected: keeps importCsv runnable in plain Node ESM. */
function buildSummary(db: Database): WorkerSchemaSummary {
  const masterRows =
    db.exec(
      "SELECT type, name, tbl_name, sql FROM sqlite_master " +
        "WHERE type IN ('table', 'index', 'view') ORDER BY type, name",
    )[0]?.values ?? [];

  const tableNames: string[] = [];
  const tableDdl = new Map<string, string>();
  const indexes: WorkerSchemaSummary["indexes"] = [];
  const views: WorkerSchemaSummary["views"] = [];

  for (const row of masterRows) {
    const type = summaryText(row[0]);
    const name = summaryText(row[1]);
    const ddl = summaryText(row[3]);
    if (name === "") continue;

    if (type === "table") {
      if (name.startsWith("sqlite_")) continue;
      tableNames.push(name);
      tableDdl.set(name, ddl);
    } else if (type === "index") {
      if (ddl !== "") indexes.push({ name, table: summaryText(row[2]), ddl });
    } else if (type === "view") {
      views.push({ name, ddl });
    }
  }

  let totalRows = 0;
  const tables: TableSummary[] = tableNames.map((name) => {
    const table = summarizeTable(db, name, tableDdl.get(name) ?? "");
    totalRows += table.rowCount;
    return table;
  });

  return { tables, indexes, views, totalRows };
}

export function importCsv(
  db: Database,
  csvText: string,
  rawTableName: string,
  summarize: (database: Database) => WorkerSchemaSummary = buildSummary,
): ImportCsvResult {
  if (csvText.trim() === "") {
    throw new Error("This file is empty. Choose a CSV file with a header row and data.");
  }

  const parsed = Papa.parse<Record<string, string | undefined>>(csvText, {
    header: true,
    skipEmptyLines: "greedy",
  });

  const fields = parsed.meta.fields ?? [];
  if (fields.length === 0) {
    throw new Error("This file has no header row. The first line must list the column names.");
  }
  if (parsed.data.length === 0) {
    throw new Error("This file has a header row but no data rows to import.");
  }

  const columns = planColumns(fields, parsed.meta.renamedHeaders);
  const inference = inferTypes(parsed.data, columns);
  columns.forEach((column, index) => {
    column.type = resolveType(inference[index]);
  });

  const requestedName = sanitizeIdentifier(rawTableName, "imported_table").replace(/\s+/g, "_");
  // SQLite reserves the sqlite_ prefix, and such a table would vanish from summaries.
  const baseName = /^sqlite_/i.test(requestedName) ? `csv_${requestedName}` : requestedName;
  const tableName = uniqueTableName(db, baseName);
  const columnList = columns.map((column) => quoteIdent(column.name)).join(", ");
  const placeholders = columns.map(() => "?").join(", ");

  db.run("BEGIN");
  try {
    db.run(
      `CREATE TABLE ${quoteIdent(tableName)} (${columns
        .map((column) => `${quoteIdent(column.name)} ${column.type}`)
        .join(", ")})`,
    );

    const stmt = db.prepare(`INSERT INTO ${quoteIdent(tableName)} (${columnList}) VALUES (${placeholders})`);
    try {
      const values: SqlValue[] = new Array(columns.length).fill(null);
      for (const row of parsed.data) {
        for (let index = 0; index < columns.length; index += 1) {
          values[index] = convertValue(row[columns[index].source], columns[index].type);
        }
        stmt.run(values);
      }
    } finally {
      stmt.free();
    }

    db.run("COMMIT");
  } catch (error) {
    try {
      db.run("ROLLBACK");
    } catch {
      /* The failed statement may already have closed the transaction. */
    }
    throw error;
  }

  return {
    tableName,
    rowCount: parsed.data.length,
    columns: columns.map((column) => ({ name: column.name, type: column.type })),
    schemaSummary: summarize(db),
  };
}

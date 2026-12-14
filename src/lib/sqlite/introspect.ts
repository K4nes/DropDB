import type { Database } from "sql.js";
import type {
  ApplyMutationResult,
  ColumnSummary,
  DryRunResult,
  ForeignKeySummary,
  QueryResult,
  SqlParams,
  SqlRow,
  SqlValue,
  TableSummary,
  WorkerSchemaSummary,
} from "./types";

type BindValue = string | number | null;

interface ColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
  defaultValue: SqlValue;
}

interface ColumnStats {
  nullCount: number;
  distinctCount: number;
  min: SqlValue;
  max: SqlValue;
}

const STATS_CHUNK_SIZE = 100;
const NUMERIC_TYPE_RE = /(INT|REAL|NUM|DEC|FLOAT|DOUBLE|BOOL)/i;
const DATE_TYPE_RE = /(DATE|TIME)/i;
const DATE_NAME_RE = /(^|_|\s)(date|time|month|year|day)$|_at$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}(-\d{2})?/;

/** Wraps an identifier in double quotes, doubling any embedded quote. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Converts a sql.js cell to a JSON-safe value; blobs become a readable placeholder. */
function cellValue(value: unknown): SqlValue {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array) return `<blob ${value.byteLength} bytes>`;
  return null;
}

/** Like `cellValue`, but blobs are unusable for min/max, so they collapse to null. */
function scalarValue(value: unknown): SqlValue {
  return value instanceof Uint8Array ? null : cellValue(value);
}

function readColumns(db: Database, table: string): ColumnInfo[] {
  const rows = db.exec(`PRAGMA table_info(${quoteIdent(table)})`)[0]?.values ?? [];
  return rows.map((row) => ({
    name: str(row[1]),
    type: str(row[2]),
    notNull: num(row[3]) === 1,
    pk: num(row[5]) > 0,
    defaultValue: scalarValue(row[4]),
  }));
}

function readForeignKeys(db: Database, table: string): ForeignKeySummary[] {
  const rows = db.exec(`PRAGMA foreign_key_list(${quoteIdent(table)})`)[0]?.values ?? [];
  return rows.map((row) => ({
    column: str(row[3]),
    refTable: str(row[2]),
    refColumn: str(row[4]) || "rowid",
  }));
}

/** Numeric, temporal and ISO-date columns keep min/max; free text collapses to null. */
function shouldExposeMinMax(column: ColumnInfo, min: SqlValue, max: SqlValue): boolean {
  if (NUMERIC_TYPE_RE.test(column.type)) return true;
  if (DATE_TYPE_RE.test(column.type)) return true;
  if (DATE_NAME_RE.test(column.name)) return true;
  if (typeof min === "number" && typeof max === "number") return true;
  return (
    (typeof min === "string" && ISO_DATE_RE.test(min)) ||
    (typeof max === "string" && ISO_DATE_RE.test(max))
  );
}

/** One aggregate query per chunk keeps stats cheap on wide, 50k-row tables. */
function readColumnStats(db: Database, table: string, columns: ColumnInfo[]): ColumnStats[] {
  const stats: ColumnStats[] = [];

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

    const row = db.exec(`SELECT ${parts.join(", ")} FROM ${quoteIdent(table)}`)[0]?.values[0] ?? [];
    chunk.forEach((column, index) => {
      const offset = index * 4;
      const min = scalarValue(row[offset + 2]);
      const max = scalarValue(row[offset + 3]);
      const expose = shouldExposeMinMax(column, min, max);
      stats.push({
        nullCount: num(row[offset]),
        distinctCount: num(row[offset + 1]),
        min: expose ? min : null,
        max: expose ? max : null,
      });
    });
  }

  return stats;
}

function readTopValues(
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
    const value = scalarValue(row[0]);
    if (value === null) continue;
    values.push({ value: typeof value === "number" ? value : String(value), count: num(row[1]) });
  }
  return values;
}

function readRowCount(db: Database, table: string): number {
  return num(db.exec(`SELECT COUNT(*) FROM ${quoteIdent(table)}`)[0]?.values[0]?.[0]);
}

export function getSchemaSummary(db: Database): WorkerSchemaSummary {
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
    const type = str(row[0]);
    const name = str(row[1]);
    const ddl = str(row[3]);
    if (name === "") continue;

    if (type === "table") {
      if (name.startsWith("sqlite_")) continue;
      tableNames.push(name);
      tableDdl.set(name, ddl);
    } else if (type === "index") {
      if (ddl === "") continue;
      indexes.push({ name, table: str(row[2]), ddl });
    } else if (type === "view") {
      views.push({ name, ddl });
    }
  }

  let totalRows = 0;
  const tables: TableSummary[] = tableNames.map((name) => {
    const rowCount = readRowCount(db, name);
    totalRows += rowCount;

    const columns = readColumns(db, name);
    const stats = readColumnStats(db, name, columns);
    const summaries: ColumnSummary[] = columns.map((column, index) => {
      const stat = stats[index];
      const summary: ColumnSummary = {
        name: column.name,
        type: column.type,
        notNull: column.notNull,
        pk: column.pk,
        defaultValue: column.defaultValue,
        nullCount: stat.nullCount,
        distinctCount: stat.distinctCount,
        min: stat.min,
        max: stat.max,
      };
      if (stat.distinctCount > 0 && stat.distinctCount <= 15) {
        const topValues = readTopValues(db, name, column.name);
        if (topValues.length > 0) summary.topValues = topValues;
      }
      return summary;
    });

    return {
      name,
      ddl: tableDdl.get(name) ?? "",
      rowCount,
      columns: summaries,
      foreignKeys: readForeignKeys(db, name),
    };
  });

  return { tables, indexes, views, totalRows };
}

function isIdentStart(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z_]/.test(char);
}

function isIdentPart(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_]/.test(char);
}

function skipQuoted(sql: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] === quote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return sql.length;
}

type SqlTokenKind = "word" | "param" | "positional";

interface SqlToken {
  kind: SqlTokenKind;
  value: string;
}

/** Tokenizes words and placeholders, skipping quoted text and comments. */
function scanSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];

    if (char === "'" || char === '"' || char === "`") {
      index = skipQuoted(sql, index, char);
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      const newline = sql.indexOf("\n", index + 2);
      index = newline === -1 ? sql.length : newline + 1;
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      const end = sql.indexOf("*/", index + 2);
      index = end === -1 ? sql.length : end + 2;
      continue;
    }
    if (char === "?") {
      tokens.push({ kind: "positional", value: "?" });
      index += 1;
      continue;
    }
    if ((char === ":" || char === "@" || char === "$") && isIdentStart(sql[index + 1])) {
      if (char === ":" && sql[index - 1] === ":") {
        index += 1;
        continue;
      }
      let end = index + 1;
      while (isIdentPart(sql[end])) end += 1;
      tokens.push({ kind: "param", value: sql.slice(index, end) });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < sql.length && isIdentPart(sql[end])) end += 1;
      tokens.push({ kind: "word", value: sql.slice(index, end) });
      index = end;
      continue;
    }

    index += 1;
  }

  return tokens;
}

/** Collects `:name`, `@name` and `$name` placeholders in order of appearance. */
function collectParamNames(sql: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const token of scanSql(sql)) {
    if (token.kind !== "param" || seen.has(token.value)) continue;
    seen.add(token.value);
    names.push(token.value);
  }
  return names;
}

function hasPositionalPlaceholder(sql: string): boolean {
  return scanSql(sql).some((token) => token.kind === "positional");
}

const TRANSACTION_KEYWORDS = new Set(["begin", "commit", "rollback", "savepoint", "release"]);

/** A preview or wrapped mutation that commits for us would defeat its own safety net. */
function assertNoTransactionControl(sql: string): void {
  const found = scanSql(sql).some(
    (token) => token.kind === "word" && TRANSACTION_KEYWORDS.has(token.value.toLowerCase()),
  );
  if (found) {
    throw new Error(
      "Remove BEGIN, COMMIT, ROLLBACK, or SAVEPOINT statements. DropDB wraps this change in its own transaction.",
    );
  }
}

function bindValue(value: unknown): BindValue {
  if (typeof value === "string" || typeof value === "number") {
    return typeof value === "number" ? (Number.isFinite(value) ? value : null) : value;
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Uint8Array) return `<blob ${value.byteLength} bytes>`;
  if (value === null || value === undefined) return null;
  return String(value);
}

/** Binds only the placeholders the SQL references, so stray params never break a query. */
function buildBindings(sql: string, params?: SqlParams): Record<string, BindValue> | null {
  if (!params) return null;

  const bindings: Record<string, BindValue> = {};
  let bound = false;

  for (const name of collectParamNames(sql)) {
    const bare = name.slice(1);
    const entry = Object.prototype.hasOwnProperty.call(params, name)
      ? { found: true, value: params[name] }
      : Object.prototype.hasOwnProperty.call(params, bare)
        ? { found: true, value: params[bare] }
        : { found: false, value: undefined };

    if (!entry.found) continue;
    bindings[name] = bindValue(entry.value);
    bound = true;
  }

  return bound ? bindings : null;
}

export function execQuery(db: Database, sql: string, params?: SqlParams): QueryResult {
  const stmt = db.prepare(sql);
  try {
    const bindings = buildBindings(sql, params);
    if (bindings !== null) {
      stmt.bind(bindings);
    } else if (params && hasPositionalPlaceholder(sql)) {
      throw new Error(
        "This query uses ? placeholders. Use named :parameters so DropDB can bind the values.",
      );
    }

    const columns = stmt.getColumnNames();
    const rows: SqlRow[] = [];
    while (stmt.step()) {
      const values = stmt.get();
      const row: SqlRow = {};
      for (let index = 0; index < columns.length; index += 1) {
        row[columns[index]] = cellValue(values[index]);
      }
      rows.push(row);
    }

    return { columns, rows, rowCount: rows.length };
  } finally {
    stmt.free();
  }
}

function readChanges(db: Database): number {
  return num(db.exec("SELECT changes()")[0]?.values[0]?.[0]);
}

function readTotalChanges(db: Database): number {
  return num(db.exec("SELECT total_changes()")[0]?.values[0]?.[0]);
}

/** Runs every statement in a script; `Database.run` only compiles the first one. */
function execAll(db: Database, sql: string): void {
  for (const stmt of db.iterateStatements(sql)) {
    try {
      stmt.step();
    } finally {
      stmt.free();
    }
  }
}

function tableExists(db: Database, table: string): boolean {
  const stmt = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ? LIMIT 1",
  );
  try {
    stmt.bind([table]);
    return stmt.step();
  } finally {
    stmt.free();
  }
}

function sampleRows(db: Database, table: string): SqlRow[] {
  if (!tableExists(db, table)) return [];
  return execQuery(db, `SELECT * FROM ${quoteIdent(table)} LIMIT 10`).rows;
}

function sqlIdLiteral(value: SqlValue): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  return null;
}

function idKey(value: SqlValue): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? `n:${value}` : null;
  if (typeof value === "string") return `s:${value}`;
  return null;
}

/** Re-reads previewed rows by id: a `WHERE`-shaped previewSql stops matching once the cleanup runs. */
function sampleSurvivors(db: Database, table: string, beforeSample: SqlRow[]): SqlRow[] {
  const first = beforeSample[0];
  if (first === undefined) return [];

  const columns = Object.keys(first);
  const idColumn = columns.find((column) => column.toLowerCase() === "id");
  if (idColumn === undefined) return [];

  const ids: string[] = [];
  for (const row of beforeSample) {
    const literal = sqlIdLiteral(row[idColumn]);
    if (literal === null) return [];
    ids.push(literal);
  }

  if (!tableExists(db, table)) return [];
  const known = new Set(readColumns(db, table).map((column) => column.name));
  if (!columns.every((column) => known.has(column))) return [];

  try {
    const survivors = execQuery(
      db,
      `SELECT ${columns.map(quoteIdent).join(", ")} FROM ${quoteIdent(table)} ` +
        `WHERE ${quoteIdent(idColumn)} IN (${ids.join(", ")})`,
    ).rows;
    const byId = new Map<string, SqlRow>();
    for (const row of survivors) {
      const key = idKey(row[idColumn]);
      if (key !== null) byId.set(key, row);
    }
    return beforeSample
      .map((row) => {
        const key = idKey(row[idColumn]);
        return key === null ? undefined : byId.get(key);
      })
      .filter((row): row is SqlRow => row !== undefined);
  } catch {
    /* A mutation that reshapes the table simply has no survivors to compare. */
    return [];
  }
}

function readQualifiedName(text: string, start: number): string | null {
  const parts: string[] = [];
  let index = start;

  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index])) index += 1;

    const char = text[index];
    let part = "";

    if (char === '"' || char === "`" || char === "[") {
      const close = char === "[" ? "]" : char;
      index += 1;
      while (index < text.length) {
        const current = text[index];
        if (current === close) {
          if (close !== "]" && text[index + 1] === close) {
            part += close;
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        part += current;
        index += 1;
      }
    } else {
      while (index < text.length && /[A-Za-z0-9_$]/.test(text[index])) {
        part += text[index];
        index += 1;
      }
      if (part === "") return null;
    }

    parts.push(part);

    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (text[index] === ".") {
      index += 1;
      continue;
    }
    break;
  }

  return parts.length > 0 ? parts[parts.length - 1] : null;
}

function stripSqlComments(sql: string): string {
  let result = "";
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];
    if (char === "'" || char === '"' || char === "`") {
      const end = skipQuoted(sql, index, char);
      result += sql.slice(index, end);
      index = end;
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      const newline = sql.indexOf("\n", index + 2);
      index = newline === -1 ? sql.length : newline;
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      const end = sql.indexOf("*/", index + 2);
      index = end === -1 ? sql.length : end + 2;
      continue;
    }
    result += char;
    index += 1;
  }

  return result;
}

function inferTargetTable(sql: string): string | null {
  const cleaned = stripSqlComments(sql);
  const patterns = [
    /\binsert\s+(?:or\s+\w+\s+)?into\s+/i,
    /\breplace\s+into\s+/i,
    /\bupdate\s+(?:or\s+\w+\s+)?/i,
    /\bdelete\s+from\s+/i,
  ];

  let earliest: { index: number; name: string } | null = null;
  for (const pattern of patterns) {
    const match = pattern.exec(cleaned);
    if (!match) continue;
    const name = readQualifiedName(cleaned, match.index + match[0].length);
    if (!name) continue;
    if (earliest === null || match.index < earliest.index) {
      earliest = { index: match.index, name };
    }
  }

  return earliest?.name ?? null;
}

function releaseSavepoint(db: Database): void {
  try {
    db.run("ROLLBACK TO SAVEPOINT dropdb_dryrun");
  } catch {
    /* The statement may have closed the transaction itself. */
  }
  try {
    db.run("RELEASE SAVEPOINT dropdb_dryrun");
  } catch {
    /* Nothing left to release after a rollback failure. */
  }
}

/**
 * Previews a mutation and always rolls it back.
 *
 * Without `previewSql` the preview table's first 10 rows are sampled, exactly as in Milestone 2.
 * With `previewSql` that query replaces the sampling, so a caller can preview the rows its own
 * mutation is about to touch; rows it stops matching are re-read by id inside the savepoint.
 */
export function dryRunMutation(
  db: Database,
  sql: string,
  previewTable?: string,
  previewSql?: string,
): DryRunResult {
  assertNoTransactionControl(sql);

  const table = (previewTable ?? "").trim() || inferTargetTable(sql);
  const preview = typeof previewSql === "string" && previewSql.trim() !== "" ? previewSql : null;
  const sample = (): SqlRow[] =>
    preview === null
      ? table
        ? sampleRows(db, table)
        : []
      : execQuery(db, preview).rows.slice(0, 10);

  const beforeSample = sample();
  let afterSample: SqlRow[] = [];
  let affectedRows = 0;

  db.run("SAVEPOINT dropdb_dryrun");
  try {
    const changesBefore = readTotalChanges(db);
    execAll(db, sql);
    // `changes()` keeps the previous DML count when the script only reads.
    affectedRows = readTotalChanges(db) > changesBefore ? readChanges(db) : 0;
    afterSample = sample();
    if (preview !== null && afterSample.length === 0 && beforeSample.length > 0 && table !== null) {
      afterSample = sampleSurvivors(db, table, beforeSample);
    }
  } finally {
    releaseSavepoint(db);
  }

  return { affectedRows, beforeSample, afterSample };
}

export function applyMutation(db: Database, sql: string): ApplyMutationResult {
  assertNoTransactionControl(sql);

  const snapshot = db.export();
  let affectedRows = 0;

  db.run("BEGIN");
  try {
    const changesBefore = readTotalChanges(db);
    execAll(db, sql);
    affectedRows = readTotalChanges(db) > changesBefore ? readChanges(db) : 0;
    db.run("COMMIT");
  } catch (error) {
    try {
      db.run("ROLLBACK");
    } catch {
      /* The statement may have closed the transaction itself. */
    }
    throw error;
  }

  return { affectedRows, snapshot, schemaSummary: getSchemaSummary(db) };
}

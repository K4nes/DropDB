import type { DataMap, DataRow, SampleDatabase } from "./db/types";

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function downloadFile(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  saveBlob(new Blob([content], { type: mime }), filename);
}

/** Downloads the live in-memory SQLite file; `.csv` names are rewritten to `.sqlite`. */
export function exportSqliteBinary(bytes: Uint8Array, fileName: string): void {
  const trimmed = fileName.trim() === "" ? "dropdb" : fileName.trim();
  const base = trimmed.replace(/\.csv$/i, "");
  const name = /\.(sqlite3?|db)$/i.test(base) ? base : `${base}.sqlite`;
  saveBlob(new Blob([bytes.slice().buffer], { type: "application/x-sqlite3" }), name);
}

function escapeCsv(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: string[], rows: DataRow[]): string {
  const header = columns.map(escapeCsv).join(",");
  const body = rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(","));
  return [header, ...body].join("\n");
}

export function exportTableCsv(name: string, columns: string[], rows: DataRow[]): void {
  downloadFile(`${name}.csv`, toCsv(columns, rows), "text/csv;charset=utf-8");
}

function escapeSql(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** Scaffold export: writes the schema and every row as a replayable SQL dump. */
export function exportSqlDump(database: SampleDatabase, data: DataMap, filename: string): void {
  const chunks: string[] = [`-- ${database.name}`, `-- ${database.file}`, ""];
  for (const table of database.tables) {
    chunks.push(table.ddl, "");
    const rows = data[table.name] ?? [];
    if (rows.length > 0) {
      const columns = Object.keys(rows[0]);
      chunks.push(`INSERT INTO ${table.name} (${columns.join(", ")}) VALUES`);
      chunks.push(
        rows
          .map((row) => `  (${columns.map((column) => escapeSql(row[column])).join(", ")})`)
          .join(",\n") + ";",
      );
      chunks.push("");
    }
  }
  downloadFile(filename.replace(/\.(sqlite3?|db)$/i, ".sql"), chunks.join("\n"));
}

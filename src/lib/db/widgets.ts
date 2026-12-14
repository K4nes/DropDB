import type { ColumnSpec, TableWidgetSpec } from "./types";

export function buildTableSql(
  table: string,
  columns: ColumnSpec[],
  dimension?: { column: string; value: string },
): string {
  const select = columns
    .filter((column) => column.key !== "issue")
    .map((column) => column.key)
    .join(", ");
  const where = dimension ? `\nWHERE ${dimension.column} = '${dimension.value}'` : "";
  return `SELECT ${select}\nFROM ${table}${where}\nORDER BY 1 DESC\nLIMIT 50;`;
}

export function overviewTableSql(
  widget: TableWidgetSpec,
  dimension: { column: string; value: string } | undefined,
): string {
  return buildTableSql(widget.table, widget.columns, dimension);
}

/** Columns for any table the explorer can switch to. */
export function deriveColumns(rows: Record<string, unknown>[], columns: ColumnSpec[]): ColumnSpec[] {
  if (columns.length > 0) return columns;
  const sample = rows[0];
  if (!sample) return [];
  const keys = Object.keys(sample);
  const width = `${Math.floor(100 / keys.length)}%`;
  return keys.map((key) => {
    const value = sample[key];
    const numeric = typeof value === "number";
    return {
      key,
      label: key,
      format: numeric ? "number" : /_at$/.test(key) ? "date" : key === "id" ? "mono" : "text",
      align: numeric ? "right" : "left",
      width,
      strong: key === "company" || key === "name" || key === "merchant" || key === "customer",
      editable: !/^id$|_at$/.test(key),
    } satisfies ColumnSpec;
  });
}

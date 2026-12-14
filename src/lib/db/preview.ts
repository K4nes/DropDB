import type { DataMap, DataRow } from "./types";

export interface PreviewResult {
  columns: string[];
  rows: DataRow[];
}

const DEFAULT_LIMIT = 4;

function firstIdentifierInside(fragment: string, known: Set<string>): string | null {
  const matches = fragment.match(/[a-z_][\w]*/gi);
  if (!matches) return null;
  for (const match of matches) {
    const lower = match.toLowerCase();
    if (known.has(lower)) return lower;
  }
  return null;
}

function sortRows(rows: DataRow[], column: string | null, direction: "asc" | "desc"): DataRow[] {
  if (!column) return rows;
  return [...rows].sort((a, b) => {
    const left = a[column];
    const right = b[column];
    const delta =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left ?? "").localeCompare(String(right ?? ""));
    return direction === "desc" ? -delta : delta;
  });
}

/**
 * Scaffold-time evaluator: reads the query shape (table, equality filters, aggregate,
 * grouping, order, limit) against the in-memory rows. Replaced by sql.js in the worker.
 */
export function runPreview(sql: string, data: DataMap, fallbackTable: string): PreviewResult {
  const clean = sql.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim();
  const tableMatch = /from\s+([a-z_][\w]*)/i.exec(clean);
  const table = tableMatch && data[tableMatch[1].toLowerCase()] ? tableMatch[1].toLowerCase() : fallbackTable;
  const source = data[table] ?? [];
  const known = new Set(Object.keys(source[0] ?? {}).map((key) => key.toLowerCase()));
  const knownLabels = new Map<string, string>();
  for (const key of Object.keys(source[0] ?? {})) knownLabels.set(key.toLowerCase(), key);

  let rows = source;
  const filterPattern = /([a-z_][\w]*)\s*(>=|<=|=|<>|!=|like)\s*'([^']*)'/gi;
  const conditions: { column: string; operator: string; value: string }[] = [];
  let filterMatch = filterPattern.exec(clean);
  while (filterMatch) {
    if (known.has(filterMatch[1].toLowerCase())) {
      conditions.push({
        column: filterMatch[1].toLowerCase(),
        operator: filterMatch[2].toLowerCase(),
        value: filterMatch[3],
      });
    }
    filterMatch = filterPattern.exec(clean);
  }

  const inPattern = /([a-z_][\w]*)\s+in\s*\(([^)]*)\)/gi;
  const inConditions: { column: string; values: string[] }[] = [];
  let inMatch = inPattern.exec(clean);
  while (inMatch) {
    if (known.has(inMatch[1].toLowerCase())) {
      inConditions.push({
        column: inMatch[1].toLowerCase(),
        values: inMatch[2]
          .split(",")
          .map((part) => part.trim().replace(/^'|'$/g, ""))
          .filter(Boolean),
      });
    }
    inMatch = inPattern.exec(clean);
  }

  rows = rows.filter((row) => {
    for (const condition of conditions) {
      const value = row[condition.column];
      const text = String(value ?? "").toLowerCase();
      if (condition.operator === "=" && text !== condition.value.toLowerCase()) return false;
      if ((condition.operator === "<>" || condition.operator === "!=") && text === condition.value.toLowerCase()) {
        return false;
      }
      if (condition.operator === "like") {
        const needle = condition.value.replace(/%/g, "").toLowerCase();
        if (!text.includes(needle)) return false;
      }
      if (condition.operator === ">=" && text < condition.value.toLowerCase()) return false;
      if (condition.operator === "<=" && text > condition.value.toLowerCase()) return false;
    }
    for (const condition of inConditions) {
      if (!condition.values.map((value) => value.toLowerCase()).includes(String(row[condition.column] ?? "").toLowerCase())) {
        return false;
      }
    }
    return true;
  });

  const selectClause = /select\s+([\s\S]*?)\s+from/i.exec(clean)?.[1] ?? "*";
  const aggregateMatch = /\b(count|sum|avg)\s*\(([^)]*)\)/i.exec(selectClause);
  const groupBy = /group\s+by\s+([a-z_][\w]*)/i.exec(clean)?.[1]?.toLowerCase() ?? null;
  const orderMatch = /order\s+by\s+([a-z_][\w]*)(\s+(asc|desc))?/i.exec(clean);
  const orderColumn = orderMatch?.[1]?.toLowerCase() ?? null;
  const orderDirection = (orderMatch?.[3]?.toLowerCase() as "asc" | "desc" | undefined) ?? "asc";
  const limit = Number(/limit\s+(\d+)/i.exec(clean)?.[1] ?? DEFAULT_LIMIT);
  const alias = /\bas\s+([a-z_][\w]*)/i.exec(selectClause)?.[1] ?? null;

  if (aggregateMatch) {
    const fn = aggregateMatch[1].toLowerCase();
    const inner = firstIdentifierInside(aggregateMatch[2], known);
    const column = inner ? knownLabels.get(inner) ?? inner : null;
    const label = alias ?? fn;

    if (fn === "count") {
      return { columns: [label], rows: [{ [label]: rows.length }] };
    }

    if (groupBy && known.has(groupBy)) {
      const groups = new Map<string, number[]>();
      for (const row of rows) {
        const key = String(row[groupBy] ?? "");
        if (key === "") continue;
        const amount = column ? row[column] : null;
        const numeric = typeof amount === "number" ? amount : 0;
        const bucket = groups.get(key);
        if (bucket) bucket.push(numeric);
        else groups.set(key, [numeric]);
      }
      const grouped: DataRow[] = [...groups.entries()].map(([key, values]) => ({
        [groupBy]: key,
        [label]: fn === "avg" ? values.reduce((a, b) => a + b, 0) / values.length : values.reduce((a, b) => a + b, 0),
      }));
      return {
        columns: [groupBy, label],
        rows: sortRows(grouped, orderColumn ?? label, orderColumn ? orderDirection : "desc").slice(0, limit),
      };
    }

    const values = rows
      .map((row) => (column ? row[column] : null))
      .filter((value): value is number => typeof value === "number");
    const total = values.reduce((sum, value) => sum + value, 0);
    const result = fn === "avg" ? (values.length ? total / values.length : 0) : total;
    return { columns: [label], rows: [{ [label]: result }] };
  }

  const projection =
    selectClause === "*"
      ? Object.keys(rows[0] ?? {}).slice(0, 4)
      : selectClause
          .split(",")
          .map((part) => {
            const segment = part.trim();
            const asMatch = /\bas\s+([a-z_][\w]*)$/i.exec(segment);
            if (asMatch) return asMatch[1];
            return segment.replace(/[^a-z_\d]/gi, "");
          })
          .filter((key) => known.has(key.toLowerCase()));

  const columns = projection.length > 0 ? projection : Object.keys(rows[0] ?? {}).slice(0, 4);
  const projected = rows.map((row) => {
    const next: DataRow = {};
    for (const column of columns) {
      const key = knownLabels.get(column.toLowerCase()) ?? column;
      next[column] = row[key] ?? null;
    }
    return next;
  });

  return {
    columns,
    rows: sortRows(projected, orderColumn, orderDirection).slice(0, limit),
  };
}

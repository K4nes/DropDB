import type { DataRow, MutationContext, MutationSpec } from "./types";

export interface PreviewRow {
  row: DataRow;
  removed: boolean;
}

export interface MutationPlan {
  impact: number;
  verb: "remove" | "update";
  next: DataRow[];
  previewBefore: PreviewRow[];
  previewAfter: DataRow[];
}

const PREVIEW_SIZE = 4;

function normalizeKey(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function groupBy(rows: DataRow[], column: string): Map<string, DataRow[]> {
  const groups = new Map<string, DataRow[]>();
  for (const row of rows) {
    const value = row[column];
    if (value === null || value === "") continue;
    const key = normalizeKey(value);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** Newest first; ISO dates compare lexically. */
function newestFirst(a: DataRow, b: DataRow): number {
  return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
}

export function planMutation(
  spec: MutationSpec,
  rows: DataRow[],
  ctx: MutationContext,
): MutationPlan {
  if (spec.kind.type === "dedupe") {
    const groups = [...groupBy(rows, spec.kind.column).values()].filter((group) => group.length > 1);
    const removedIds = new Set<number>();
    const previewBefore: PreviewRow[] = [];
    const previewAfter: DataRow[] = [];
    const previewGroups = 2;

    for (const group of groups) {
      const sorted = [...group].sort(newestFirst);
      const kept = sorted[0];
      for (const row of sorted.slice(1)) removedIds.add(Number(row.id));
      if (previewAfter.length < previewGroups) {
        previewAfter.push(kept);
        for (const row of sorted) {
          previewBefore.push({ row, removed: Number(row.id) !== Number(kept.id) });
        }
      }
    }

    return {
      impact: removedIds.size,
      verb: "remove",
      next: rows.filter((row) => !removedIds.has(Number(row.id))),
      previewBefore: previewBefore.slice(0, previewGroups * 2),
      previewAfter,
    };
  }

  if (spec.kind.type === "deleteWhere") {
    const test = spec.kind.test;
    const removed = rows.filter((row) => test(row, ctx));
    const removedIds = new Set(removed.map((row) => row.id));
    const next = rows.filter((row) => !removedIds.has(row.id));
    return {
      impact: removed.length,
      verb: "remove",
      next,
      previewBefore: removed.slice(0, PREVIEW_SIZE).map((row) => ({ row, removed: true })),
      previewAfter: next.slice(0, PREVIEW_SIZE),
    };
  }

  const { column, test, transform } = spec.kind;
  const changed: { before: DataRow; after: DataRow }[] = [];
  const next = rows.map((row) => {
    const value = row[column];
    if (typeof value !== "string" || !test(row, value)) return row;
    const updated: DataRow = { ...row, [column]: transform(value, row) };
    changed.push({ before: row, after: updated });
    return updated;
  });

  return {
    impact: changed.length,
    verb: "update",
    next,
    previewBefore: changed.slice(0, PREVIEW_SIZE).map(({ before }) => ({ row: before, removed: false })),
    previewAfter: changed.slice(0, PREVIEW_SIZE).map(({ after }) => after),
  };
}

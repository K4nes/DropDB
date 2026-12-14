"use client";

import { Terminal } from "lucide-react";
import { SchemaMap, schemaToCards } from "@/components/openui/SchemaMap";
import { SqlTable, type TableColumn } from "@/components/openui/SqlTable";
import { Button } from "@/components/ui/button";
import { useLocalSql } from "@/hooks/useLocalSql";
import { exportTableCsv } from "@/lib/export";
import type { TableSummary } from "@/lib/sqlite/types";
import { useWorkbench } from "@/store/workbench";

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function columnsFromSchema(summary: TableSummary | undefined): TableColumn[] {
  if (!summary || summary.columns.length === 0) return [];
  const count = summary.columns.length;
  // Wide CSVs need a readable pixel floor; ordinary tables keep their even percentage split.
  const width =
    count > 8 ? `${Math.max(120, Math.round(1100 / count))}px` : `${Math.floor(100 / count)}%`;

  return summary.columns.map((column, index) => {
    const isNumber =
      /INT|REAL|NUM|DEC|FLOAT|DOUBLE|BOOL/i.test(column.type) ||
      (typeof column.min === "number" && typeof column.max === "number");
    const isDate = /DATE|TIME/i.test(column.type) || /_at$|date/i.test(column.name);
    const format = isDate ? "date" : isNumber ? "number" : column.pk ? "mono" : "text";
    return {
      key: column.name,
      label: column.name,
      format,
      align: isNumber ? ("right" as const) : undefined,
      width,
      editable: !column.pk,
      strong: index === 0 && !isNumber,
    };
  });
}

export function ExplorerView() {
  const spec = useWorkbench((state) => state.workbenchSpec);
  const schema = useWorkbench((state) => state.workerSchema);
  const status = useWorkbench((state) => state.workerStatus);
  const activeTable = useWorkbench((state) => state.activeTable);
  const setActiveTable = useWorkbench((state) => state.setActiveTable);
  const editCell = useWorkbench((state) => state.editCell);
  const openDrawer = useWorkbench((state) => state.openDrawer);

  const cards = schemaToCards(schema);
  const table = activeTable || spec?.explorer.defaultTable || cards[0]?.name || "";
  const summary = schema?.tables.find((entry) => entry.name === table);
  const withoutRowid = /without\s+rowid/i.test(summary?.ddl ?? "");

  const primarySql =
    table !== "" && !withoutRowid
      ? `SELECT rowid AS "__rowid", * FROM ${quoteIdent(table)} LIMIT 500`
      : null;
  const fallbackSql = table !== "" ? `SELECT * FROM ${quoteIdent(table)} LIMIT 500` : null;

  const primary = useLocalSql(primarySql);
  const fallback = useLocalSql(fallbackSql, undefined, {
    enabled: Boolean(fallbackSql) && (withoutRowid || primary.error !== null),
  });
  const query = withoutRowid || primary.error !== null ? fallback : primary;

  const override = spec?.explorer.columnOverrides?.[table];
  const columns = override && override.length > 0 ? override : columnsFromSchema(summary);
  const canEdit = query.columns.includes("__rowid");

  if (!spec) {
    return (
      <section className="panel rounded-card px-4 py-10 text-center">
        <p className="type-compact text-[var(--text-muted)]">Preparing the explorer…</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {cards.length > 0 ? (
        <SchemaMap cards={cards} active={table} onSelect={setActiveTable} />
      ) : (
        <section className="panel rounded-card px-4 py-6">
          <p className="type-compact text-[var(--text-muted)]">
            {status === "ready" ? "This database has no tables yet." : "Reading the database schema…"}
          </p>
        </section>
      )}

      <SqlTable
        title={table === "" ? "Rows" : table}
        tableName={table}
        data={query.data}
        columns={columns}
        pageSize={25}
        totalRows={summary?.rowCount}
        emptyLabel="This table has no rows yet"
        editable={canEdit}
        loading={query.loading}
        error={query.error}
        onEdit={(rowId, column, value) => {
          void editCell(table, rowId, column, value);
        }}
        actions={
          <>
            <Button
              tone="ghost"
              size="sm"
              onClick={() =>
                openDrawer({
                  widgetId: `explorer-${table || "console"}`,
                  title: table ? `${table} console` : "SQL console",
                  sql: table
                    ? `SELECT * FROM ${quoteIdent(table)} LIMIT 50;`
                    : "SELECT name FROM sqlite_master WHERE type = 'table';",
                  table,
                  isChart: false,
                })
              }
            >
              <Terminal size={12} strokeWidth={1.9} aria-hidden />
              SQL console
            </Button>
            <Button
              tone="ghost"
              size="sm"
              onClick={() =>
                exportTableCsv(
                  table === "" ? "rows" : table,
                  columns.map((column) => column.key),
                  query.data,
                )
              }
            >
              Export CSV
            </Button>
          </>
        }
      />
    </div>
  );
}

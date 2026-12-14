import type { WorkbenchSpec } from "../sqlite/workbench-spec";

/*
 * Deterministic OpenUI Lang serializer for a WorkbenchSpec.
 *
 * This is the last-resort renderer: when the LLM is missing, slow, or emits an unparseable
 * program, the app still shows a complete local workbench. Every string goes through
 * JSON.stringify, which produces the exact double-quoted, backslash-escaped form OpenUI Lang
 * expects (including SQL newlines and identifiers such as "Order Date").
 */

const text = (value: string): string => JSON.stringify(value);

function kpiCardLine(variable: string, kpi: WorkbenchSpec["kpis"][number]): string {
  const args = [text(kpi.label), text(kpi.sql), text(kpi.format)];
  const hasSubtext = kpi.subtext !== undefined && kpi.subtext !== "";
  const hasPrev = kpi.prevSql !== undefined && kpi.prevSql.trim() !== "";
  if (hasSubtext) args.push(text(kpi.subtext ?? ""));
  if (hasPrev) {
    if (!hasSubtext) args.push(text(""));
    args.push(text(kpi.prevSql ?? ""));
  }
  return `${variable} = KpiCard(${args.join(", ")})`;
}

function chartLine(chart: WorkbenchSpec["chart"]): string {
  const args = [text(chart.title), text(chart.type), text(chart.sql), text(chart.xKey), text(chart.yKey)];
  args.push(text(chart.format));
  if (chart.filterParam !== null && chart.filterParam !== "") args.push(text(chart.filterParam));
  return `c1 = SqlChart(${args.join(", ")})`;
}

function tableLine(table: WorkbenchSpec["overviewTable"]): string {
  const editable = table.sql.includes('"__rowid"');
  const args = [text(table.title), text(table.sql), text(table.table), String(table.pageSize ?? 25)];
  args.push(editable ? "true" : "false");
  return `t1 = SqlTable(${args.join(", ")})`;
}

function mutationLine(variable: string, mutation: WorkbenchSpec["mutations"][number]): string {
  const args = [
    text(mutation.title),
    text(mutation.description),
    text(mutation.sql),
    text(mutation.risk),
    text(mutation.table),
  ];
  if (mutation.previewSql !== undefined && mutation.previewSql.trim() !== "") {
    args.push(text(mutation.previewSql));
  }
  return `${variable} = MutationCard(${args.join(", ")})`;
}

function filterBarLine(filter: WorkbenchSpec["filterSpec"]): string {
  const args = [
    filter.dimension?.column ?? "",
    filter.dimension?.label ?? "",
    filter.dimension?.param ?? "",
    filter.status?.column ?? "",
    filter.status?.label ?? "",
    filter.date?.column ?? "",
    filter.search.placeholder,
  ].map(text);
  return `fb = FilterBar(${args.join(", ")})`;
}

/** Serializes any WorkbenchSpec into a valid `openui-lang` program with root first. */
export function buildFallbackProgram(spec: WorkbenchSpec): string {
  const kpiVariables = spec.kpis.map((kpi, index) => `k${index + 1}`);
  const mutationVariables = spec.mutations.map((_, index) => `m${index + 1}`);
  const activeTable = spec.explorer.defaultTable || spec.primaryTable;

  const definitions = [
    filterBarLine(spec.filterSpec),
    ...spec.kpis.map((kpi, index) => kpiCardLine(kpiVariables[index], kpi)),
    chartLine(spec.chart),
    tableLine(spec.overviewTable),
    ...spec.mutations.map((mutation, index) => mutationLine(mutationVariables[index], mutation)),
    `sm = SchemaMap(${text(activeTable)})`,
  ];

  const title = spec.name.trim() === "" ? "Workbench" : spec.name;
  const root = `root = Workspace(${[
    text(title),
    "fb",
    `[${kpiVariables.join(", ")}]`,
    "[c1]",
    "[t1]",
    `[${mutationVariables.join(", ")}]`,
    "sm",
  ].join(", ")})`;

  return [root, ...definitions].join("\n");
}

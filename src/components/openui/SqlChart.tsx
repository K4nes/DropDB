"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import type { LabelProps } from "recharts";
import { Button } from "@/components/ui/button";
import { cn, fmtCompactMoney, fmtNumber } from "@/lib/format";

export type ChartKind = "bar" | "line" | "area" | "pie";

export interface ChartDatum {
  label: string;
  value: number;
}

interface SqlChartProps {
  title: string;
  data: ChartDatum[];
  format: "currency" | "number";
  type?: ChartKind;
  active: string | null;
  onToggle: (label: string) => void;
  onViewSql: () => void;
  error?: string | null;
  healing?: boolean;
  onInspectSql?: () => void;
  emptyLabel?: string;
}

function labelFromEntry(entry: unknown): string | null {
  if (!entry || typeof entry !== "object") return null;
  const direct = (entry as { label?: unknown }).label;
  if (typeof direct === "string") return direct;
  const payload = (entry as { payload?: unknown }).payload;
  if (payload && typeof payload === "object") {
    const nested = (payload as { label?: unknown }).label;
    if (typeof nested === "string") return nested;
  }
  return null;
}

export function SqlChart({
  title,
  data,
  format,
  type = "bar",
  active,
  onToggle,
  onViewSql,
  error = null,
  healing = false,
  onInspectSql,
  emptyLabel = "No rows for these filters",
}: SqlChartProps) {
  const chartData = data.map((datum) => ({
    label: datum.label,
    value: Number.isFinite(datum.value) ? datum.value : 0,
  }));
  const max = chartData.reduce((peak, datum) => Math.max(peak, datum.value), 0);
  const min = chartData.reduce((floor, datum) => Math.min(floor, datum.value), 0);
  const domainMax = max > 0 ? max * 1.22 : 1;
  const domainMin = min < 0 ? min * 1.15 : 0;
  const formatValue = (value: number) =>
    format === "currency" ? fmtCompactMoney(value) : fmtNumber(value);

  return (
    <section className="panel flex h-full min-h-[320px] flex-col overflow-hidden rounded-card">
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[var(--border-hairline)] px-5 py-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="min-w-0 truncate type-heading font-medium text-[var(--text-primary)]" title={title}>
            {title}
          </h2>
          {active === null && !error && !healing && chartData.length > 0 ? (
            <span className="hidden shrink-0 type-micro text-[var(--text-muted)] sm:inline">
              click a bar to filter
            </span>
          ) : null}
        </div>
        <Button tone="ghost" size="sm" onClick={onViewSql} className="shrink-0">
          View SQL
        </Button>
      </header>

      <div
        role="group"
        aria-label={`Filter by ${title}`}
        className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:items-center focus-within:gap-1.5 focus-within:px-4 focus-within:pb-2.5"
      >
        {chartData.map((datum) => {
          const pressed = active === datum.label;
          return (
            <button
              key={datum.label}
              type="button"
              aria-pressed={pressed}
              onClick={() => onToggle(datum.label)}
              className={cn(
                "press type-micro h-6 rounded-inner border border-transparent px-2 font-medium shadow-[var(--shadow-border)]",
                pressed
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "bg-[var(--bg-ghost)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              {datum.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 px-3 pb-4 pt-1 sm:px-4">
        {healing ? (
          <div
            role="status"
            className="flex h-full min-h-[156px] items-center justify-center type-compact text-[var(--text-muted)]"
          >
            Adjusting query…
          </div>
        ) : error ? (
          <div className="flex h-full min-h-[156px] flex-col items-center justify-center gap-3 px-4 text-center">
            <p role="alert" className="type-compact text-[var(--danger)]">
              {error}
            </p>
            {onInspectSql ? (
              <Button tone="ghost" size="sm" onClick={onInspectSql}>
                Inspect SQL
              </Button>
            ) : null}
          </div>
        ) : chartData.length === 0 ? (
          <div className="flex h-full min-h-[140px] items-center justify-center type-compact text-[var(--text-muted)]">
            {emptyLabel}
          </div>
        ) : type === "bar" ? (
          <div aria-hidden className="h-full w-full min-h-[156px]" style={{ cursor: "pointer" }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 2, right: 12, bottom: 2, left: 0 }}
                barCategoryGap={18}
              >
                <XAxis type="number" hide domain={[domainMin, domainMax]} allowDataOverflow />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={96}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "var(--text-secondary)", fontSize: 12 }}
                />
                <Bar
                  dataKey="value"
                  barSize={chartData.length > 6 ? 12 : 22}
                  radius={2}
                  minPointSize={2}
                  isAnimationActive={false}
                  onClick={(entry: unknown) => {
                    const label = labelFromEntry(entry);
                    if (label) onToggle(label);
                  }}
                >
                  {chartData.map((datum) => (
                    <Cell
                      key={datum.label}
                      fill={
                        active === datum.label
                          ? "var(--accent)"
                          : active === null
                            ? "var(--chart-bar)"
                            : "var(--chart-bar-muted)"
                      }
                    />
                  ))}
                  <LabelList
                    dataKey="value"
                    content={(label: LabelProps) => {
                      const { x, y, width, height, value } = label;
                      if (typeof x !== "number" || typeof y !== "number") return <g />;
                      if (typeof width !== "number" || typeof height !== "number") return <g />;
                      const negative = Number(value ?? 0) < 0;
                      return (
                        <text
                          className="bar-value"
                          x={negative ? x + width - 8 : x + width + 8}
                          y={y + height / 2}
                          dominantBaseline="central"
                          textAnchor={negative ? "end" : "start"}
                          fill="var(--text-muted)"
                          fontSize={11.5}
                          fontFamily="var(--font-mono)"
                          style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "-0.01em" }}
                        >
                          {formatValue(Number(value ?? 0))}
                        </text>
                      );
                    }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : type === "pie" ? (
          <div className="flex h-full min-h-[156px] flex-col gap-3 sm:flex-row sm:items-center">
            <div aria-hidden className="min-h-[140px] flex-1" style={{ cursor: "pointer" }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                  <Pie
                    data={chartData}
                    dataKey="value"
                    nameKey="label"
                    innerRadius="52%"
                    outerRadius="82%"
                    paddingAngle={2}
                    stroke="var(--bg-surface)"
                    strokeWidth={2}
                    isAnimationActive={false}
                    onClick={(entry: unknown) => {
                      const label = labelFromEntry(entry);
                      if (label) onToggle(label);
                    }}
                  >
                    {chartData.map((datum) => (
                      <Cell
                        key={datum.label}
                        fill={active === datum.label ? "var(--accent)" : "var(--chart-idle)"}
                        fillOpacity={active === null || active === datum.label ? 1 : 0.5}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="w-full shrink-0 space-y-1.5 sm:w-[45%]">
              {chartData.map((datum) => (
                <li key={datum.label} className="flex items-baseline justify-between gap-3">
                  <span
                    className={cn(
                      "min-w-0 truncate type-micro",
                      active === datum.label ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
                    )}
                    title={datum.label}
                  >
                    {datum.label}
                  </span>
                  <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
                    {formatValue(datum.value)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div aria-hidden className="h-full w-full min-h-[156px]" style={{ cursor: "pointer" }}>
            <ResponsiveContainer width="100%" height="100%">
              {type === "line" ? (
                <LineChart data={chartData} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                    tick={{ fill: "var(--text-secondary)", fontSize: 12 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={48}
                    tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                    tickFormatter={(value: unknown) => formatValue(Number(value))}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "var(--accent)", strokeWidth: 0 }}
                    activeDot={{ r: 4, fill: "var(--accent-text)", strokeWidth: 0 }}
                    isAnimationActive={false}
                    onClick={(entry: unknown) => {
                      const label = labelFromEntry(entry);
                      if (label) onToggle(label);
                    }}
                  />
                </LineChart>
              ) : (
                <AreaChart data={chartData} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                    tick={{ fill: "var(--text-secondary)", fontSize: 12 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={48}
                    tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                    tickFormatter={(value: unknown) => formatValue(Number(value))}
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    fill="var(--accent-soft)"
                    isAnimationActive={false}
                    onClick={(entry: unknown) => {
                      const label = labelFromEntry(entry);
                      if (label) onToggle(label);
                    }}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}

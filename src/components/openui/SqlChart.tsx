"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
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
  onClearFilters?: () => void;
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
  onClearFilters,
}: SqlChartProps) {
  const chartData = data.map((datum) => ({
    label: datum.label,
    value: Number.isFinite(datum.value) ? datum.value : 0,
  }));
  const max = chartData.reduce((peak, datum) => Math.max(peak, datum.value), 0);
  const formatValue = (value: number) =>
    format === "currency" ? fmtCompactMoney(value) : fmtNumber(value);

  // One track set per chart keeps every label edge, bar start, and value rail on a single line.
  const maxLabelLen = chartData.reduce((longest, datum) => Math.max(longest, datum.label.length), 0);
  const maxValueLen = chartData.reduce(
    (longest, datum) => Math.max(longest, formatValue(datum.value).length),
    0,
  );
  const labelTrack =
    maxLabelLen <= 10
      ? "minmax(72px, 24%)"
      : maxLabelLen <= 18
        ? "minmax(96px, 34%)"
        : "minmax(112px, 42%)";
  const valueTrack = `${Math.max(40, Math.min(84, maxValueLen * 8 + 8))}px`;
  const barGridTemplateColumns = `${labelTrack} minmax(0, 1fr) ${valueTrack}`;

  return (
    <section className="panel flex h-full min-h-[260px] flex-col overflow-hidden rounded-card sm:min-h-[320px]">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pb-2 pt-4">
        <h2 className="min-w-0 truncate type-heading font-medium text-[var(--text-primary)]" title={title}>
          {title}
        </h2>
        <Button tone="ghost" size="sm" onClick={onViewSql} className="shrink-0">
          View SQL
        </Button>
      </header>

      {type !== "bar" ? (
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
      ) : null}

      <div className="min-h-0 flex-1 px-3.5 pb-4 pt-1">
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
          <div className="flex h-full min-h-[140px] flex-col items-center justify-center gap-1">
            <p className="type-compact text-[var(--text-muted)]">{emptyLabel}</p>
            {onClearFilters ? (
              <Button tone="ghost" size="sm" onClick={onClearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : type === "bar" ? (
          <ul className="flex h-full flex-col justify-start gap-0.5 pt-1">
            {chartData.map((datum) => {
              const pressed = active === datum.label;
              const share = max > 0 ? Math.max((datum.value / max) * 100, 0) : 0;
              return (
                <li key={datum.label} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => onToggle(datum.label)}
                    style={{ gridTemplateColumns: barGridTemplateColumns }}
                    className="press grid w-full items-center gap-3 rounded-xs px-1.5 py-[7px] text-left hover:bg-[var(--bg-subtle-fill)]"
                  >
                    <span
                      className={cn(
                        "truncate type-micro",
                        pressed ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
                      )}
                      title={datum.label}
                    >
                      {datum.label}
                    </span>
                    <span className="relative block h-2.5 min-w-0 overflow-hidden rounded-2xs bg-[var(--chart-track)]">
                      <span
                        className={cn(
                          "absolute inset-y-0 left-0 rounded-2xs",
                          pressed
                            ? "bg-[var(--accent)]"
                            : active === null
                              ? "bg-[var(--chart-bar)]"
                              : "bg-[var(--chart-bar-muted)]",
                        )}
                        style={{ width: `${share}%`, minWidth: 3 }}
                      />
                    </span>
                    <span className="num shrink-0 text-right font-mono type-micro text-[var(--text-primary)]">
                      {formatValue(datum.value)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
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

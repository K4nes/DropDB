export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

const numberFormatter = new Intl.NumberFormat("en-US");
const moneyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const moneyPreciseFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function fmtNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return numberFormatter.format(value);
}

export function fmtMoney(value: number, precise = false): string {
  if (!Number.isFinite(value)) return "—";
  return precise ? moneyPreciseFormatter.format(value) : moneyFormatter.format(value);
}

export function fmtCompactMoney(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000_000) return `${sign}$${trim(absolute / 1_000_000_000)}B`;
  if (absolute >= 1_000_000) return `${sign}$${trim(absolute / 1_000_000)}M`;
  if (absolute >= 1_000) return `${sign}$${trim(absolute / 1_000)}k`;
  return `${sign}$${Math.round(absolute)}`;
}

function trim(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, "");
}

export function fmtPercent(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

export function fmtDate(value: string): string {
  const trimmed = value.trim();
  // A bare year is already readable; Date.parse would turn "2006" into Jan 1, 2006.
  if (/^\d{4}$/.test(trimmed)) return trimmed;
  const stamp = Date.parse(value);
  if (Number.isNaN(stamp)) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(stamp);
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : (plural ?? `${singular}s`);
}

export function fmtMetric(value: number, format: "currency" | "number"): string {
  if (!Number.isFinite(value)) return "—";
  return format === "currency" ? fmtCompactMoney(value) : fmtNumber(Math.round(value));
}

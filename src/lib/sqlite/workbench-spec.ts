import type {
  ColumnSummary,
  SqlParams,
  TableSummary,
  WorkerSchemaSummary,
} from "./types";

export type SqlFormat = "text" | "mono" | "currency" | "number" | "date";
export type ChartKind = "bar" | "line" | "area" | "pie";

export interface SqlKpiSpec {
  id: string;
  label: string;
  sql: string;
  prevSql?: string;
  format: "currency" | "number" | "percent";
  subtext?: string;
  tone?: "default" | "warn";
}

export interface SqlChartSpec {
  id: string;
  title: string;
  type: ChartKind;
  sql: string;
  xKey: string;
  yKey: string;
  format: "currency" | "number";
  filterParam: string | null;
  dimensionLabel: string;
}

export interface SqlColumnSpec {
  key: string;
  label: string;
  format: SqlFormat;
  align?: "left" | "right";
  editable?: boolean;
  width?: string;
  strong?: boolean;
}

export interface SqlTableSpec {
  id: string;
  title: string;
  table: string;
  sql: string;
  columns: SqlColumnSpec[];
  issueColumn?: string;
  issueToneMap?: Record<string, "warn" | "danger">;
  pageSize?: number;
}

export interface SqlFilterSpec {
  dimension: {
    column: string;
    label: string;
    param: string;
    defaultValue?: string;
    optionsSql?: string;
    values: string[];
  } | null;
  status: {
    column: string;
    label: string;
    param: string;
    optionsSql?: string;
    values: string[];
  } | null;
  date: {
    column: string;
    fromParam: string;
    maxDate?: string;
  } | null;
  defaultRange?: RangeKey;
  search: {
    param: string;
    placeholder: string;
  };
}

export interface SqlMutationSpec {
  id: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  table: string;
  sql: string;
  previewSql?: string;
  columns: string[];
  diff: "removed" | "changed";
  expanded?: boolean;
  action?: "apply" | "hold";
  holdVerb?: string;
  holdNoun?: string;
}

export interface WorkbenchSpec {
  id: string;
  name: string;
  file: string;
  primaryTable: string;
  filterSpec: SqlFilterSpec;
  kpis: SqlKpiSpec[];
  chart: SqlChartSpec;
  overviewTable: SqlTableSpec;
  explorer: {
    defaultTable: string;
    columnOverrides?: Record<string, SqlColumnSpec[]>;
  };
  mutations: SqlMutationSpec[];
  suggestions: { label: string; tab: "overview" | "explorer" | "cleanup" | "schema" }[];
}

export type SampleId = "crm" | "ecommerce" | "finance";
type RangeKey = "30d" | "6m" | "12m" | "all";

const DAY_MS = 86_400_000;
const RANGE_DAYS: Record<Exclude<RangeKey, "all">, number> = {
  "30d": 30,
  "6m": 182,
  "12m": 365,
};

const NUMERIC_TYPE_RE = /(INT|REAL|NUM|DEC|FLOAT|DOUBLE|BOOL)/i;
const TEXT_TYPE_RE = /(CHAR|CLOB|TEXT|STRING)/i;
const DATE_TYPE_RE = /(DATE|TIME)/i;
const DATE_NAME_RE = /(^|_|\s)(date|time|month|day)$|_at$/i;
const ID_NAME_RE = /(^|_)id$/i;
const YEAR_NAME_RE = /(^|_)year$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}(-\d{2})?/;
const MONEY_NAME_RE = /amount|total|price|revenue|arr|sales|cost|balance|spend|fee|income|limit/i;
const METRIC_NAME_RE = /amount|total|price|revenue|arr|sales|value|cost|qty|quantity|balance|spend/i;
const DIMENSION_NAME_RE = /category|type|plan|region|channel|kind|segment|country|city|group|tier|class/i;
const STATUS_NAME_RE = /status|state/i;
const SEARCHABLE_NAME_RE = /name|email|title|company|merchant|customer|description|note|label|city|country/i;

/** Wraps an identifier in double quotes, doubling any embedded quote. */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function humanize(value: string): string {
  const spaced = value.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (spaced === "") return value;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "imported" : slug;
}

function isNumericColumn(column: ColumnSummary): boolean {
  return (
    NUMERIC_TYPE_RE.test(column.type) ||
    (typeof column.min === "number" && typeof column.max === "number")
  );
}

function isDateColumn(column: ColumnSummary): boolean {
  if (DATE_TYPE_RE.test(column.type)) return true;
  if (DATE_NAME_RE.test(column.name)) return true;
  return typeof column.min === "string" && ISO_DATE_RE.test(column.min);
}

function isTextColumn(column: ColumnSummary): boolean {
  if (TEXT_TYPE_RE.test(column.type)) return true;
  return column.topValues?.some((entry) => typeof entry.value === "string") ?? false;
}

function formatFor(column: ColumnSummary): SqlFormat {
  if (isDateColumn(column)) return "date";
  // Ids and bare years are labels, not quantities: no thousands separators, no calendar dates.
  if (column.pk || ID_NAME_RE.test(column.name) || YEAR_NAME_RE.test(column.name)) return "mono";
  if (isNumericColumn(column)) return MONEY_NAME_RE.test(column.name) ? "currency" : "number";
  return "text";
}

function pickMetric(columns: ColumnSummary[]): ColumnSummary | null {
  const candidates = columns.filter(
    (column) => !column.pk && !isDateColumn(column) && isNumericColumn(column),
  );
  return candidates.find((column) => METRIC_NAME_RE.test(column.name)) ?? candidates[0] ?? null;
}

function pickDimension(columns: ColumnSummary[], metric: ColumnSummary | null): ColumnSummary | null {
  const candidates = columns.filter(
    (column) =>
      !column.pk &&
      column !== metric &&
      !isDateColumn(column) &&
      column.distinctCount >= 2 &&
      column.distinctCount <= 15,
  );
  if (candidates.length === 0) return null;
  const preferred = candidates.find((column) => DIMENSION_NAME_RE.test(column.name));
  if (preferred) return preferred;
  const texty = candidates.find((column) => isTextColumn(column));
  return texty ?? candidates[0] ?? null;
}

function pickStatus(
  columns: ColumnSummary[],
  dimension: ColumnSummary | null,
  metric: ColumnSummary | null,
): ColumnSummary | null {
  const candidates = columns.filter(
    (column) =>
      !column.pk &&
      column !== dimension &&
      column !== metric &&
      !isDateColumn(column) &&
      column.distinctCount > 1 &&
      column.distinctCount <= 15,
  );
  return (
    candidates.find((column) => STATUS_NAME_RE.test(column.name)) ??
    candidates.find((column) => isTextColumn(column)) ??
    null
  );
}

function pickDate(columns: ColumnSummary[]): ColumnSummary | null {
  return (
    columns.find((column) => DATE_TYPE_RE.test(column.type)) ??
    columns.find((column) => DATE_NAME_RE.test(column.name)) ??
    columns.find((column) => typeof column.min === "string" && ISO_DATE_RE.test(column.min)) ??
    null
  );
}

function pickSearchable(columns: ColumnSummary[], used: ColumnSummary[]): ColumnSummary[] {
  const text = columns.filter(
    (column) => !column.pk && !used.includes(column) && isTextColumn(column) && !isDateColumn(column),
  );
  const named = text.filter((column) => SEARCHABLE_NAME_RE.test(column.name));
  const rest = text.filter((column) => !named.includes(column));
  const picks = [...named, ...rest].slice(0, 3);
  if (picks.length > 0) return picks;
  return columns.filter((column) => !column.pk).slice(0, 2);
}

export function buildRangeBounds(
  range: RangeKey,
  referenceDate?: string,
): { from: string | null; prevFrom: string | null; prevTo: string | null } {
  if (range === "all") return { from: null, prevFrom: null, prevTo: null };

  const parsed = referenceDate ? new Date(referenceDate) : new Date();
  const reference = Number.isNaN(parsed.getTime()) ? Date.now() : parsed.getTime();
  const span = RANGE_DAYS[range] * DAY_MS;
  const iso = (stamp: number) => new Date(stamp).toISOString().slice(0, 10);
  const from = iso(reference - span);

  return { from, prevFrom: iso(reference - span * 2), prevTo: from };
}

export function buildFilterParams(
  spec: WorkbenchSpec,
  filters: {
    dimension: string | null;
    dimensionParam?: string | null;
    status: string;
    range: RangeKey;
    query: string;
  },
  options: { omitDimension?: boolean; referenceDate?: string } = {},
): SqlParams {
  const params: SqlParams = {};
  const { dimension, status, date, search } = spec.filterSpec;

  if (!options.omitDimension) {
    params[":dimension"] = filters.dimension;
    if (dimension) {
      params[dimension.param] = filters.dimension;
      params[`:${dimension.column}`] = filters.dimension;
    }
    if (filters.dimensionParam && filters.dimensionParam.trim() !== "") {
      const normalized = filters.dimensionParam.replace(/^:/, "");
      params[`:${normalized}`] = filters.dimension;
    }
  }
  const statusValue = filters.status.trim() === "" ? null : filters.status;
  params[":status"] = statusValue;
  if (status) {
    params[status.param] = statusValue;
    params[`:${status.column}`] = statusValue;
  }
  const bounds = buildRangeBounds(filters.range, options.referenceDate ?? date?.maxDate);
  params[":from"] = bounds.from;
  params[":prevFrom"] = bounds.prevFrom;
  params[":prevTo"] = bounds.prevTo;
  if (date) {
    params[date.fromParam] = bounds.from;
  }
  const term = filters.query.trim().toLowerCase();
  const searchValue = term === "" ? null : `%${term}%`;
  params[":search"] = searchValue;
  params[search.param] = searchValue;

  return params;
}

/* ------------------------------------------------------------------ CRM */

const CRM_FILTERS = `(:plan IS NULL OR plan = :plan)
  AND (:status IS NULL OR status = :status)
  AND (:from IS NULL OR created_at >= :from)
  AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search)`;

const CRM_PREV_FILTERS = `(:plan IS NULL OR plan = :plan)
  AND (:status IS NULL OR status = :status)
  AND (:prevFrom IS NULL OR created_at >= :prevFrom)
  AND (:prevTo IS NULL OR created_at < :prevTo)
  AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search)`;

const CRM_ACCOUNT_COLUMNS: SqlColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "company", label: "company", format: "text", width: "24%", editable: true, strong: true },
  { key: "email", label: "email", format: "text", width: "25%", editable: true },
  { key: "plan", label: "plan", format: "text", width: "12%", editable: true },
  { key: "arr_usd", label: "arr_usd", format: "currency", width: "13%", align: "right", editable: true },
  { key: "status", label: "status", format: "text", width: "9%" },
  { key: "created_at", label: "created_at", format: "date", width: "9%" },
];

const CRM_SPEC: WorkbenchSpec = {
  id: "crm",
  name: "Messy SaaS CRM",
  file: "messy_crm.sqlite",
  primaryTable: "accounts",
  filterSpec: {
    dimension: {
      column: "plan",
      label: "Plan",
      param: ":plan",
      values: ["Enterprise", "Business", "Team", "Free"],
    },
    status: {
      column: "status",
      label: "Status",
      param: ":status",
      values: ["Active", "Trial", "Churned"],
    },
    date: { column: "created_at", fromParam: ":from" },
    defaultRange: "all",
    search: { param: ":search", placeholder: "Search company or email" },
  },
  kpis: [
    {
      id: "total-arr",
      label: "Total ARR",
      sql: `SELECT SUM(COALESCE(arr_usd, 0)) AS value\nFROM accounts\nWHERE ${CRM_FILTERS}`,
      prevSql: `SELECT SUM(COALESCE(arr_usd, 0)) AS value\nFROM accounts\nWHERE ${CRM_PREV_FILTERS}`,
      format: "currency",
    },
    {
      id: "accounts",
      label: "Accounts",
      sql: `SELECT COUNT(*) AS value\nFROM accounts\nWHERE ${CRM_FILTERS}`,
      prevSql: `SELECT COUNT(*) AS value\nFROM accounts\nWHERE ${CRM_PREV_FILTERS}`,
      format: "number",
    },
    {
      id: "missing-arr",
      label: "Missing ARR",
      sql: "SELECT COUNT(*) AS value\nFROM accounts\nWHERE arr_usd IS NULL",
      format: "number",
      subtext: "Accounts without a contract value",
      tone: "warn",
    },
    {
      id: "duplicate-emails",
      label: "Duplicate emails",
      sql: "SELECT COUNT(*) - COUNT(DISTINCT lower(trim(email))) AS value\nFROM accounts\nWHERE email IS NOT NULL",
      format: "number",
      subtext: "Rows sharing an address",
      tone: "warn",
    },
  ],
  chart: {
    id: "arr-by-plan",
    title: "ARR by plan",
    type: "bar",
    sql: `SELECT plan AS label, SUM(COALESCE(arr_usd, 0)) AS value\nFROM accounts\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from)\n  AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search)\nGROUP BY plan\nORDER BY value DESC`,
    xKey: "label",
    yKey: "value",
    format: "currency",
    filterParam: "plan",
    dimensionLabel: "Plan",
  },
  overviewTable: {
    id: "enterprise-accounts",
    title: "Enterprise accounts",
    table: "accounts",
    sql: `SELECT rowid AS "__rowid", id, company, email, arr_usd,
  CASE
    WHEN arr_usd IS NULL THEN 'Missing ARR'
    WHEN (SELECT COUNT(*) FROM accounts a2 WHERE lower(trim(a2.email)) = lower(trim(accounts.email))) > 1 THEN 'Duplicate'
    ELSE NULL
  END AS issue
FROM accounts
WHERE ${CRM_FILTERS}
ORDER BY (issue IS NOT NULL) DESC, arr_usd DESC, id
LIMIT 250`,
    columns: [
      { key: "company", label: "Company", format: "text", width: "27%", strong: true, editable: true },
      { key: "email", label: "Email", format: "text", width: "36%", editable: true },
      { key: "arr_usd", label: "ARR", format: "currency", width: "16%", align: "right", editable: true },
      { key: "issue", label: "Issue", format: "text", width: "21%" },
    ],
    issueColumn: "issue",
    issueToneMap: { "Missing ARR": "warn", Duplicate: "warn" },
    pageSize: 25,
  },
  explorer: {
    defaultTable: "accounts",
    columnOverrides: { accounts: CRM_ACCOUNT_COLUMNS },
  },
  mutations: [
    {
      id: "delete-orphan-contacts",
      title: "Delete orphan contacts",
      description: "Contacts pointing at an account that no longer exists.",
      risk: "high",
      table: "contacts",
      sql: "DELETE FROM contacts\nWHERE account_id NOT IN (SELECT id FROM accounts)",
      previewSql: `SELECT id, name, email, account_id
FROM contacts
WHERE account_id NOT IN (SELECT id FROM accounts)
ORDER BY id
LIMIT 4`,
      columns: ["id", "name", "email", "account_id"],
      diff: "removed",
      action: "hold",
      holdVerb: "delete",
      holdNoun: "contacts",
    },
    {
      id: "dedupe-accounts",
      title: "Deduplicate accounts by email",
      description: "Keep the newest record for each email address.",
      risk: "medium",
      table: "accounts",
      sql: `DELETE FROM accounts
WHERE id IN (
  SELECT a.id
  FROM accounts a
  JOIN accounts b
    ON lower(trim(a.email)) = lower(trim(b.email))
   AND (a.created_at < b.created_at OR (a.created_at = b.created_at AND a.id < b.id))
)`,
      previewSql: `SELECT id, company, email, arr_usd
FROM accounts
WHERE lower(trim(email)) IN (
  SELECT lower(trim(email)) FROM accounts GROUP BY lower(trim(email)) HAVING COUNT(*) > 1
)
ORDER BY lower(trim(email)), id DESC
LIMIT 4`,
      columns: ["id", "company", "email", "arr_usd"],
      diff: "removed",
      expanded: true,
    },
    {
      id: "normalize-email-casing",
      title: "Normalize email casing",
      description: "Lowercase and trim every account email.",
      risk: "low",
      table: "accounts",
      sql: "UPDATE accounts\nSET email = lower(trim(email))\nWHERE email <> lower(trim(email))",
      previewSql: `SELECT id, company, email, arr_usd
FROM accounts
WHERE email <> lower(trim(email))
ORDER BY id
LIMIT 4`,
      columns: ["id", "company", "email", "arr_usd"],
      diff: "changed",
    },
  ],
  suggestions: [
    { label: "Review missing ARR", tab: "cleanup" },
    { label: "Inspect duplicate emails", tab: "cleanup" },
    { label: "Browse accounts", tab: "explorer" },
  ],
};

/* ------------------------------------------------------------ ecommerce */

const ECO_FILTERS = `(:channel IS NULL OR channel = :channel)
  AND (:status IS NULL OR status = :status)
  AND (:from IS NULL OR created_at >= :from)
  AND (:search IS NULL OR lower(customer) LIKE :search OR lower(email) LIKE :search)`;

const ECO_PREV_FILTERS = `(:channel IS NULL OR channel = :channel)
  AND (:status IS NULL OR status = :status)
  AND (:prevFrom IS NULL OR created_at >= :prevFrom)
  AND (:prevTo IS NULL OR created_at < :prevTo)
  AND (:search IS NULL OR lower(customer) LIKE :search OR lower(email) LIKE :search)`;

const ECO_ORDER_COLUMNS: SqlColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "customer", label: "customer", format: "text", width: "22%", editable: true, strong: true },
  { key: "email", label: "email", format: "text", width: "24%", editable: true },
  { key: "channel", label: "channel", format: "text", width: "11%", editable: true },
  { key: "total", label: "total", format: "currency", width: "12%", align: "right", editable: true },
  { key: "status", label: "status", format: "text", width: "11%" },
  { key: "created_at", label: "created_at", format: "date", width: "12%" },
];

const ECO_SPEC: WorkbenchSpec = {
  id: "ecommerce",
  name: "E-commerce store",
  file: "ecommerce.sqlite",
  primaryTable: "orders",
  filterSpec: {
    dimension: {
      column: "channel",
      label: "Channel",
      param: ":channel",
      values: ["Web", "Mobile", "Retail", "Partner"],
    },
    status: {
      column: "status",
      label: "Status",
      param: ":status",
      values: ["Paid", "Pending", "Refunded"],
    },
    date: { column: "created_at", fromParam: ":from" },
    defaultRange: "all",
    search: { param: ":search", placeholder: "Search customer or email" },
  },
  kpis: [
    {
      id: "gross-revenue",
      label: "Gross revenue",
      sql: `SELECT SUM(total) AS value\nFROM orders\nWHERE ${ECO_FILTERS}`,
      prevSql: `SELECT SUM(total) AS value\nFROM orders\nWHERE ${ECO_PREV_FILTERS}`,
      format: "currency",
    },
    {
      id: "orders",
      label: "Orders",
      sql: `SELECT COUNT(*) AS value\nFROM orders\nWHERE ${ECO_FILTERS}`,
      prevSql: `SELECT COUNT(*) AS value\nFROM orders\nWHERE ${ECO_PREV_FILTERS}`,
      format: "number",
    },
    {
      id: "average-order",
      label: "Average order",
      sql: `SELECT AVG(total) AS value\nFROM orders\nWHERE ${ECO_FILTERS}`,
      format: "currency",
    },
    {
      id: "refunded-orders",
      label: "Refunded orders",
      sql: `SELECT COUNT(*) AS value\nFROM orders
WHERE (:channel IS NULL OR channel = :channel)
  AND (:from IS NULL OR created_at >= :from)
  AND (:search IS NULL OR lower(customer) LIKE :search OR lower(email) LIKE :search)
  AND status = 'Refunded'`,
      format: "number",
      subtext: "Orders refunded in this period",
      tone: "warn",
    },
  ],
  chart: {
    id: "revenue-by-channel",
    title: "Revenue by channel",
    type: "bar",
    sql: `SELECT channel AS label, SUM(total) AS value\nFROM orders\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from)\n  AND (:search IS NULL OR lower(customer) LIKE :search OR lower(email) LIKE :search)\nGROUP BY channel\nORDER BY value DESC`,
    xKey: "label",
    yKey: "value",
    format: "currency",
    filterParam: "channel",
    dimensionLabel: "Channel",
  },
  overviewTable: {
    id: "recent-orders",
    title: "Recent orders",
    table: "orders",
    sql: `SELECT rowid AS "__rowid", id, customer, email, channel, total, status, created_at
FROM orders
WHERE ${ECO_FILTERS}
ORDER BY created_at DESC, id DESC
LIMIT 250`,
    columns: [
      { key: "customer", label: "Customer", format: "text", width: "26%", strong: true, editable: true },
      { key: "email", label: "Email", format: "text", width: "28%", editable: true },
      { key: "channel", label: "Channel", format: "text", width: "11%", editable: true },
      { key: "total", label: "Total", format: "currency", width: "13%", align: "right", editable: true },
      { key: "status", label: "Status", format: "text", width: "10%" },
      { key: "created_at", label: "Created", format: "date", width: "12%" },
    ],
    pageSize: 25,
  },
  explorer: {
    defaultTable: "orders",
    columnOverrides: { orders: ECO_ORDER_COLUMNS },
  },
  mutations: [
    {
      id: "normalize-customer-emails",
      title: "Normalize customer emails",
      description: "Lowercase and trim every customer email.",
      risk: "low",
      table: "customers",
      sql: "UPDATE customers\nSET email = lower(trim(email))\nWHERE email <> lower(trim(email))",
      previewSql: `SELECT id, name, email, country
FROM customers
WHERE email <> lower(trim(email))
ORDER BY id
LIMIT 4`,
      columns: ["id", "name", "email", "country"],
      diff: "changed",
    },
    {
      id: "delete-test-orders",
      title: "Delete test orders",
      description: "Orders placed by the load-test account.",
      risk: "medium",
      table: "orders",
      sql: `DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE email LIKE '%@loadtest.local');
DELETE FROM orders WHERE email LIKE '%@loadtest.local'`,
      previewSql: `SELECT id, customer, email, total, status, created_at
FROM orders
WHERE email LIKE '%@loadtest.local'
ORDER BY id
LIMIT 4`,
      columns: ["id", "customer", "email", "total", "status"],
      diff: "removed",
    },
  ],
  suggestions: [
    { label: "Clean customer emails", tab: "cleanup" },
    { label: "Remove test orders", tab: "cleanup" },
    { label: "Browse orders", tab: "explorer" },
  ],
};

/* -------------------------------------------------------------- finance */

const FIN_FILTERS = `(:category IS NULL OR category = :category)
  AND (:status IS NULL OR status = :status)
  AND (:from IS NULL OR posted_at >= :from)
  AND (:search IS NULL OR lower(merchant) LIKE :search OR lower(category) LIKE :search)`;

const FIN_PREV_FILTERS = `(:category IS NULL OR category = :category)
  AND (:status IS NULL OR status = :status)
  AND (:prevFrom IS NULL OR posted_at >= :prevFrom)
  AND (:prevTo IS NULL OR posted_at < :prevTo)
  AND (:search IS NULL OR lower(merchant) LIKE :search OR lower(category) LIKE :search)`;

const FIN_TRANSACTION_COLUMNS: SqlColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "merchant", label: "merchant", format: "text", width: "26%", editable: true, strong: true },
  { key: "category", label: "category", format: "text", width: "16%", editable: true },
  { key: "amount", label: "amount", format: "currency", width: "13%", align: "right", editable: true },
  { key: "posted_at", label: "posted_at", format: "date", width: "14%" },
  { key: "status", label: "status", format: "text", width: "11%" },
  { key: "account", label: "account", format: "text", width: "12%" },
];

const FIN_DUPLICATE_IDS = `SELECT a.id
  FROM transactions a
  JOIN transactions b
    ON a.merchant = b.merchant
   AND a.amount = b.amount
   AND a.posted_at = b.posted_at
   AND a.id < b.id`;

const FIN_SPEC: WorkbenchSpec = {
  id: "finance",
  name: "Personal finance",
  file: "finances.sqlite",
  primaryTable: "transactions",
  filterSpec: {
    dimension: {
      column: "category",
      label: "Category",
      param: ":category",
      values: [
        "Housing",
        "Groceries",
        "Dining",
        "Transport",
        "Utilities",
        "Health",
        "Subscriptions",
        "Uncategorized",
      ],
    },
    status: {
      column: "status",
      label: "Status",
      param: ":status",
      values: ["Cleared", "Pending"],
    },
    date: { column: "posted_at", fromParam: ":from" },
    defaultRange: "all",
    search: { param: ":search", placeholder: "Search merchant or category" },
  },
  kpis: [
    {
      id: "total-spend",
      label: "Total spend",
      sql: `SELECT SUM(amount) AS value\nFROM transactions\nWHERE ${FIN_FILTERS}`,
      prevSql: `SELECT SUM(amount) AS value\nFROM transactions\nWHERE ${FIN_PREV_FILTERS}`,
      format: "currency",
    },
    {
      id: "transactions",
      label: "Transactions",
      sql: `SELECT COUNT(*) AS value\nFROM transactions\nWHERE ${FIN_FILTERS}`,
      prevSql: `SELECT COUNT(*) AS value\nFROM transactions\nWHERE ${FIN_PREV_FILTERS}`,
      format: "number",
    },
    {
      id: "uncategorized",
      label: "Uncategorized",
      sql: "SELECT COUNT(*) AS value\nFROM transactions\nWHERE category = 'Uncategorized'",
      format: "number",
      subtext: "Charges without a category",
      tone: "warn",
    },
    {
      id: "duplicate-charges",
      label: "Duplicate charges",
      sql: "SELECT COUNT(*) - COUNT(DISTINCT merchant || '|' || amount || '|' || posted_at) AS value\nFROM transactions",
      format: "number",
      subtext: "Matching merchant, amount, and date",
      tone: "warn",
    },
  ],
  chart: {
    id: "spend-by-category",
    title: "Spend by category",
    type: "bar",
    sql: `SELECT category AS label, SUM(amount) AS value\nFROM transactions\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR posted_at >= :from)\n  AND (:search IS NULL OR lower(merchant) LIKE :search OR lower(category) LIKE :search)\nGROUP BY category\nORDER BY value DESC`,
    xKey: "label",
    yKey: "value",
    format: "currency",
    filterParam: "category",
    dimensionLabel: "Category",
  },
  overviewTable: {
    id: "recent-transactions",
    title: "Recent transactions",
    table: "transactions",
    sql: `SELECT rowid AS "__rowid", id, merchant, category, amount, posted_at, status,
  CASE
    WHEN category = 'Uncategorized' THEN 'Uncategorized'
    WHEN EXISTS (SELECT 1 FROM transactions b WHERE b.merchant = transactions.merchant AND b.amount = transactions.amount AND b.posted_at = transactions.posted_at AND b.id < transactions.id) THEN 'Duplicate'
    ELSE NULL
  END AS issue
FROM transactions
WHERE ${FIN_FILTERS}
ORDER BY posted_at DESC, id DESC
LIMIT 250`,
    columns: [
      { key: "merchant", label: "Merchant", format: "text", width: "26%", strong: true, editable: true },
      { key: "category", label: "Category", format: "text", width: "17%", editable: true },
      { key: "amount", label: "Amount", format: "currency", width: "14%", align: "right", editable: true },
      { key: "posted_at", label: "Posted", format: "date", width: "14%" },
      { key: "status", label: "Status", format: "text", width: "11%" },
      { key: "issue", label: "Issue", format: "text", width: "18%" },
    ],
    issueColumn: "issue",
    issueToneMap: { Duplicate: "danger", Uncategorized: "warn" },
    pageSize: 25,
  },
  explorer: {
    defaultTable: "transactions",
    columnOverrides: { transactions: FIN_TRANSACTION_COLUMNS },
  },
  mutations: [
    {
      id: "dedupe-transactions",
      title: "Delete duplicate charges",
      description: "Charges with the same merchant, amount, and date.",
      risk: "medium",
      table: "transactions",
      sql: `DELETE FROM transactions\nWHERE id IN (\n  ${FIN_DUPLICATE_IDS}\n)`,
      previewSql: `SELECT id, merchant, amount, posted_at, category
FROM transactions
WHERE id IN (
  ${FIN_DUPLICATE_IDS}
)
ORDER BY id
LIMIT 4`,
      columns: ["id", "merchant", "amount", "posted_at"],
      diff: "removed",
      expanded: true,
    },
    {
      id: "clean-merchant-names",
      title: "Trim merchant names",
      description: "Remove stray spacing from imported merchant names.",
      risk: "low",
      table: "transactions",
      sql: "UPDATE transactions\nSET merchant = trim(merchant)\nWHERE merchant <> trim(merchant)",
      previewSql: `SELECT id, merchant, category, amount
FROM transactions
WHERE merchant <> trim(merchant)
ORDER BY id
LIMIT 4`,
      columns: ["id", "merchant", "category", "amount"],
      diff: "changed",
    },
  ],
  suggestions: [
    { label: "Deduplicate charges", tab: "cleanup" },
    { label: "Review uncategorized spend", tab: "cleanup" },
    { label: "Browse transactions", tab: "explorer" },
  ],
};

const SAMPLE_SPECS: Record<SampleId, WorkbenchSpec> = {
  crm: CRM_SPEC,
  ecommerce: ECO_SPEC,
  finance: FIN_SPEC,
};

export function getSampleWorkbenchSpec(id: SampleId): WorkbenchSpec {
  return structuredClone(SAMPLE_SPECS[id]);
}

export function matchSampleSpec(schema: WorkerSchemaSummary): SampleId | null {
  const byName = new Map(schema.tables.map((table) => [table.name, table]));
  const hasColumns = (table: string, columns: string[]): boolean => {
    const summary = byName.get(table);
    if (!summary) return false;
    return columns.every((column) => summary.columns.some((entry) => entry.name === column));
  };

  if (
    hasColumns("orders", ["channel", "total", "created_at"]) &&
    hasColumns("order_items", ["order_id"]) &&
    byName.has("products")
  ) {
    return "ecommerce";
  }
  if (
    hasColumns("accounts", ["plan", "arr_usd", "email"]) &&
    byName.has("contacts") &&
    byName.has("invoices")
  ) {
    return "crm";
  }
  if (
    hasColumns("transactions", ["merchant", "amount", "posted_at"]) &&
    byName.has("budgets") &&
    byName.has("categories")
  ) {
    return "finance";
  }
  return null;
}

/* --------------------------------------------------------------- generic */

interface GenericFilters {
  dimension: ColumnSummary | null;
  status: ColumnSummary | null;
  date: ColumnSummary | null;
  search: ColumnSummary[];
}

function buildWhere(filters: GenericFilters, includeDimension: boolean): string {
  const clauses: string[] = [];

  if (includeDimension && filters.dimension) {
    clauses.push(`(:dimension IS NULL OR ${quoteIdent(filters.dimension.name)} = :dimension)`);
  }
  if (filters.status) {
    clauses.push(`(:status IS NULL OR ${quoteIdent(filters.status.name)} = :status)`);
  }
  if (filters.date) {
    clauses.push(`(:from IS NULL OR ${quoteIdent(filters.date.name)} >= :from)`);
  }
  if (filters.search.length > 0) {
    const matches = filters.search
      .map((column) => `lower(CAST(${quoteIdent(column.name)} AS TEXT)) LIKE :search`)
      .join(" OR ");
    clauses.push(`(:search IS NULL OR ${matches})`);
  }

  return clauses.join("\n  AND ");
}

function whereBlock(where: string): string {
  return where === "" ? "" : `\nWHERE ${where}`;
}

const ROWID_ALIASES = ["rowid", "_rowid_", "oid"] as const;

function hasRowid(table: TableSummary): boolean {
  return !/without\s+rowid/i.test(table.ddl);
}

/** First unshadowed rowid spelling, so a CSV column named rowid cannot hijack edits. */
function trueRowidName(table: TableSummary): string | null {
  if (!hasRowid(table)) return null;
  const taken = new Set(table.columns.map((column) => column.name.toLowerCase()));
  return ROWID_ALIASES.find((alias) => !taken.has(alias)) ?? null;
}

function orderBlock(
  table: TableSummary,
  date: ColumnSummary | null,
  primaryKey: ColumnSummary | null,
): string {
  if (date) {
    const tiebreak = primaryKey === null ? trueRowidName(table) : quoteIdent(primaryKey.name);
    return tiebreak === null
      ? `\nORDER BY ${quoteIdent(date.name)} DESC`
      : `\nORDER BY ${quoteIdent(date.name)} DESC, ${tiebreak} DESC`;
  }
  if (primaryKey) return `\nORDER BY ${quoteIdent(primaryKey.name)} DESC`;
  return "";
}

function previewKeys(table: TableSummary, target?: string): string[] {
  const keys: string[] = [];
  for (const column of table.columns) {
    if (column.pk || (target !== undefined && column.name === target)) keys.push(column.name);
  }
  for (const column of table.columns) {
    if (keys.length >= 4) break;
    if (!keys.includes(column.name)) keys.push(column.name);
  }
  return keys.slice(0, 4);
}

function buildGenericMutations(table: TableSummary, metric: ColumnSummary | null): SqlMutationSpec[] {
  const mutations: SqlMutationSpec[] = [];
  const idColumn = table.columns.find((column) => column.name.toLowerCase() === "id");
  const order = idColumn === undefined ? "" : `\nORDER BY ${quoteIdent(idColumn.name)}`;
  const tableName = quoteIdent(table.name);

  if (metric && metric.nullCount > 0) {
    const ident = quoteIdent(metric.name);
    const keys = previewKeys(table, metric.name);
    mutations.push({
      id: "drop-missing-values",
      title: `Drop rows missing ${humanize(metric.name)}`,
      description: `Rows where ${humanize(metric.name)} is empty.`,
      risk: "medium",
      table: table.name,
      sql: `DELETE FROM ${tableName} WHERE ${ident} IS NULL`,
      previewSql: `SELECT ${keys.map(quoteIdent).join(", ")} FROM ${tableName} WHERE ${ident} IS NULL${order}\nLIMIT 4`,
      columns: keys,
      diff: "removed",
    });
  }

  const email = table.columns.find(
    (column) =>
      /email/i.test(column.name) &&
      column.topValues?.some((entry) => typeof entry.value === "string" && /[A-Z]/.test(entry.value)),
  );
  if (email) {
    const ident = quoteIdent(email.name);
    const keys = previewKeys(table, email.name);
    mutations.push({
      id: "normalize-email-case",
      title: `Normalize ${humanize(email.name)} casing`,
      description: `Lowercase and trim every ${humanize(email.name)} value.`,
      risk: "low",
      table: table.name,
      sql: `UPDATE ${tableName} SET ${ident} = lower(trim(${ident})) WHERE ${ident} <> lower(trim(${ident}))`,
      previewSql: `SELECT ${keys.map(quoteIdent).join(", ")} FROM ${tableName} WHERE ${ident} <> lower(trim(${ident}))${order}\nLIMIT 4`,
      columns: keys,
      diff: "changed",
    });
  } else {
    const padded = table.columns.find((column) =>
      column.topValues?.some((entry) => typeof entry.value === "string" && entry.value !== entry.value.trim()),
    );
    if (padded) {
      const ident = quoteIdent(padded.name);
      const keys = previewKeys(table, padded.name);
      mutations.push({
        id: "trim-text-values",
        title: `Trim ${humanize(padded.name)} spacing`,
        description: "Collapse leading and trailing spacing in imported text.",
        risk: "low",
        table: table.name,
        sql: `UPDATE ${tableName} SET ${ident} = trim(${ident}) WHERE ${ident} <> trim(${ident})`,
        previewSql: `SELECT ${keys.map(quoteIdent).join(", ")} FROM ${tableName} WHERE ${ident} <> trim(${ident})${order}\nLIMIT 4`,
        columns: keys,
        diff: "changed",
      });
    }
  }

  return mutations;
}

function scorePrimaryTable(table: TableSummary): number {
  const nonPk = table.columns.filter((column) => !column.pk);
  const fkCols = new Set(table.foreignKeys.map((fk) => fk.column.toLowerCase()));
  const descriptive = nonPk.filter((column) => !fkCols.has(column.name.toLowerCase()));
  const hasMetric = pickMetric(table.columns) !== null;
  const hasDimension = pickDimension(table.columns, pickMetric(table.columns)) !== null;
  const hasDate = pickDate(table.columns) !== null;
  const hasText = descriptive.some((column) => isTextColumn(column));
  const rowScore = Math.log10(Math.max(1, table.rowCount) + 1) * 4;
  // Penalize pure join tables (e.g., PlaylistTrack with only PK/FK IDs and no descriptive columns).
  if (descriptive.length === 0) return rowScore * 0.25;
  return (
    rowScore +
    Math.min(descriptive.length, 6) * 3 +
    (hasMetric ? 14 : 0) +
    (hasDimension ? 10 : 0) +
    (hasDate ? 8 : 0) +
    (hasText ? 6 : 0)
  );
}

/* ------------------------------------------------------------ intent lenses */

export interface IntentLens {
  id: string;
  title: string;
  description: string;
  prompt: string;
  targetTab: "overview" | "cleanup";
}

function lowerName(name: string): string {
  return humanize(name).toLowerCase();
}

function joinAnd(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function countLabel(count: number, singular: string): string {
  return count === 1 ? singular : `${singular}s`;
}

function schemaTable(schema: WorkerSchemaSummary | null, name: string): TableSummary | null {
  return schema?.tables.find((table) => table.name.toLowerCase() === name.toLowerCase()) ?? null;
}

function schemaColumn(table: TableSummary | null, name: string): ColumnSummary | null {
  return table?.columns.find((column) => column.name.toLowerCase() === name.toLowerCase()) ?? null;
}

function fileBase(fileName: string): string {
  const base = fileName
    .trim()
    .replace(/^.*[\\/]/, "")
    .replace(/\.(sqlite3?|db|csv)$/i, "")
    .trim();
  return base === "" ? "this database" : base;
}

function isJoinTable(table: TableSummary): boolean {
  const fkColumns = new Set(table.foreignKeys.map((entry) => entry.column.toLowerCase()));
  const descriptive = table.columns.filter(
    (column) => !column.pk && !fkColumns.has(column.name.toLowerCase()),
  );
  return descriptive.length === 0 && table.columns.length <= 3;
}

function rankedTables(schema: WorkerSchemaSummary): TableSummary[] {
  return [...schema.tables].sort((a, b) => {
    const aJoin = isJoinTable(a) ? 1 : 0;
    const bJoin = isJoinTable(b) ? 1 : 0;
    if (aJoin !== bJoin) return aJoin - bJoin;
    return scorePrimaryTable(b) - scorePrimaryTable(a);
  });
}

function nextDescriptiveTable(
  ranked: TableSummary[],
  used: Set<string>,
): TableSummary | null {
  return (
    ranked.find((table) => !used.has(table.name) && !isJoinTable(table)) ??
    ranked.find((table) => !used.has(table.name)) ??
    null
  );
}

interface LensTable {
  table: TableSummary;
  metric: ColumnSummary | null;
  dimension: ColumnSummary | null;
  status: ColumnSummary | null;
  date: ColumnSummary | null;
}

function toLensTable(table: TableSummary): LensTable {
  const metric = pickMetric(table.columns);
  const dimension = pickDimension(table.columns, metric);
  return {
    table,
    metric,
    dimension,
    status: pickStatus(table.columns, dimension, metric),
    date: pickDate(table.columns),
  };
}

function primaryLens(context: LensTable): IntentLens {
  const { table, metric, dimension } = context;
  if (metric !== null && dimension !== null) {
    return {
      id: "primary-breakdown",
      title: `${humanize(metric.name)} by ${humanize(dimension.name)}`,
      description: `Compare ${lowerName(metric.name)} across ${lowerName(dimension.name)} values in ${table.name}.`,
      prompt: `Chart ${lowerName(metric.name)} by ${lowerName(dimension.name)} from ${table.name} and add a KPI for row count.`,
      targetTab: "overview",
    };
  }
  if (dimension !== null) {
    return {
      id: "primary-breakdown",
      title: `Rows by ${humanize(dimension.name)}`,
      description: `Count ${table.name} rows by ${lowerName(dimension.name)}.`,
      prompt: `Chart row count by ${lowerName(dimension.name)} from ${table.name}.`,
      targetTab: "overview",
    };
  }
  if (metric !== null) {
    return {
      id: "primary-breakdown",
      title: `Total ${humanize(metric.name)}`,
      description: `Summarize ${lowerName(metric.name)} in ${table.name}.`,
      prompt: `Add a KPI for total ${lowerName(metric.name)} and a table of the top 10 ${table.name} rows by ${lowerName(metric.name)}.`,
      targetTab: "overview",
    };
  }
  return {
    id: "primary-breakdown",
    title: `${humanize(table.name)} overview`,
    description: `Preview ${table.name} with its row count and first rows.`,
    prompt: `Summarize ${table.name} with a row count KPI and a table of its first 25 rows.`,
    targetTab: "overview",
  };
}

function categoryLens(
  id: string,
  table: TableSummary,
  column: ColumnSummary,
  metric: ColumnSummary | null,
): IntentLens {
  return {
    id,
    title: `${humanize(table.name)} by ${humanize(column.name)}`,
    description:
      metric === null
        ? `Count ${table.name} rows by ${lowerName(column.name)}.`
        : `Compare ${lowerName(metric.name)} across ${lowerName(column.name)} values in ${table.name}.`,
    prompt:
      metric === null
        ? `Chart row count by ${lowerName(column.name)} from ${table.name}.`
        : `Chart ${lowerName(metric.name)} by ${lowerName(column.name)} from ${table.name}.`,
    targetTab: "overview",
  };
}

function trendLens(id: string, context: LensTable, date: ColumnSummary): IntentLens {
  const measure = context.metric === null ? "row count" : lowerName(context.metric.name);
  return {
    id,
    title: `${humanize(context.table.name)} over time`,
    description: `Track ${measure} for ${context.table.name} over ${lowerName(date.name)}.`,
    prompt: `Add a monthly trend of ${measure} for ${context.table.name} using ${date.name}.`,
    targetTab: "overview",
  };
}

function secondaryTableLens(id: string, context: LensTable): IntentLens {
  const { table, metric, dimension, date } = context;
  if (dimension !== null) {
    return {
      id,
      title: `${humanize(table.name)} by ${humanize(dimension.name)}`,
      description:
        metric === null
          ? `Count ${table.name} rows by ${lowerName(dimension.name)}.`
          : `Compare ${lowerName(metric.name)} across ${lowerName(dimension.name)} values in ${table.name}.`,
      prompt:
        metric === null
          ? `Chart row count by ${lowerName(dimension.name)} from ${table.name}.`
          : `Chart ${lowerName(metric.name)} by ${lowerName(dimension.name)} from ${table.name}.`,
      targetTab: "overview",
    };
  }
  if (metric !== null) {
    return {
      id,
      title: `${humanize(table.name)} totals`,
      description: `Summarize ${lowerName(metric.name)} in ${table.name}.`,
      prompt: `Add a KPI for total ${lowerName(metric.name)} in ${table.name} and a table of its first rows.`,
      targetTab: "overview",
    };
  }
  if (date !== null) return trendLens(id, context, date);
  return {
    id,
    title: `Preview ${humanize(table.name)}`,
    description: `Preview rows from ${table.name}.`,
    prompt: `Add a table of the first 25 ${table.name} rows.`,
    targetTab: "overview",
  };
}

function topRecordsLens(id: string, context: LensTable): IntentLens {
  const { table, metric, date } = context;
  if (metric !== null) {
    return {
      id,
      title: `Top ${humanize(table.name)} records`,
      description: `Rank ${table.name} rows by ${lowerName(metric.name)}.`,
      prompt: `Add a table of the top 10 ${table.name} rows ordered by ${lowerName(metric.name)} descending.`,
      targetTab: "overview",
    };
  }
  if (date !== null) {
    return {
      id,
      title: `Recent ${humanize(table.name)} rows`,
      description: `Show the latest rows in ${table.name}.`,
      prompt: `Add a table of the 25 most recent ${table.name} rows ordered by ${date.name} descending.`,
      targetTab: "overview",
    };
  }
  return {
    id,
    title: `Sample ${humanize(table.name)} rows`,
    description: `Preview the first rows of ${table.name}.`,
    prompt: `Add a table of the first 25 ${table.name} rows.`,
    targetTab: "overview",
  };
}

type LensAnomalyKind = "email" | "padding" | "missing";

interface LensAnomaly {
  table: TableSummary;
  column: ColumnSummary;
  kind: LensAnomalyKind;
}

function hasCaseEvidence(column: ColumnSummary): boolean {
  return (column.topValues ?? []).some(
    (entry) => typeof entry.value === "string" && /[A-Z]/.test(entry.value),
  );
}

function hasPaddingEvidence(column: ColumnSummary): boolean {
  return (column.topValues ?? []).some(
    (entry) => typeof entry.value === "string" && entry.value !== entry.value.trim(),
  );
}

function findAnomalies(schema: WorkerSchemaSummary, primary: TableSummary): LensAnomaly[] {
  const anomalies: LensAnomaly[] = [];
  for (const table of schema.tables) {
    for (const column of table.columns) {
      if (column.pk) continue;
      if (/email/i.test(column.name) && hasCaseEvidence(column)) {
        anomalies.push({ table, column, kind: "email" });
      } else if (hasPaddingEvidence(column)) {
        anomalies.push({ table, column, kind: "padding" });
      } else if (column.nullCount > 0) {
        anomalies.push({ table, column, kind: "missing" });
      }
    }
  }
  const rank: Record<LensAnomalyKind, number> = { email: 0, padding: 1, missing: 2 };
  return anomalies.sort((a, b) => {
    const aPrimary = a.table.name === primary.name ? 0 : 1;
    const bPrimary = b.table.name === primary.name ? 0 : 1;
    if (aPrimary !== bPrimary) return aPrimary - bPrimary;
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    return b.column.nullCount - a.column.nullCount;
  });
}

function cleanupLens(id: string, anomalies: LensAnomaly[]): IntentLens {
  const chosen = anomalies.slice(0, 3);
  const findings = chosen.map((entry) => {
    const ref = `${entry.table.name}.${entry.column.name}`;
    if (entry.kind === "email") return `mixed-case ${ref}`;
    if (entry.kind === "padding") return `untrimmed ${ref}`;
    return `${entry.column.nullCount} ${countLabel(entry.column.nullCount, "row")} missing ${ref}`;
  });
  const actions = chosen.map((entry) => {
    if (entry.kind === "email") return `lowercases ${entry.column.name}`;
    if (entry.kind === "padding") return `trims ${entry.column.name}`;
    return `reviews rows with missing ${entry.column.name}`;
  });
  const tables = new Set(chosen.map((entry) => entry.table.name));
  return {
    id,
    title: tables.size === 1 ? `Clean ${humanize(chosen[0].table.name)}` : "Audit data quality",
    description: `Preview safe SQL for ${joinAnd(findings)}.`,
    prompt: `Preview safe dry-run SQL that ${joinAnd(actions)}.`,
    targetTab: "cleanup",
  };
}

function extraPerspectiveLens(
  primary: LensTable,
  ranked: TableSummary[],
  usedTables: Set<string>,
): IntentLens | null {
  const table = nextDescriptiveTable(ranked, usedTables);
  if (table !== null) return secondaryTableLens("third-table", toLensTable(table));

  const extra = primary.table.columns.find(
    (column) =>
      !column.pk &&
      !isDateColumn(column) &&
      column.distinctCount >= 2 &&
      column.distinctCount <= 15 &&
      column.name !== primary.dimension?.name &&
      column.name !== primary.status?.name,
  );
  if (extra !== undefined) return categoryLens("third-breakdown", primary.table, extra, primary.metric);

  const extraMetric = primary.table.columns.find(
    (column) =>
      !column.pk && !isDateColumn(column) && isNumericColumn(column) && column.name !== primary.metric?.name,
  );
  if (extraMetric !== undefined) {
    return {
      id: "third-metric",
      title: `${humanize(extraMetric.name)} breakdown`,
      description: `Summarize ${lowerName(extraMetric.name)} in ${primary.table.name}.`,
      prompt: `Add a KPI for total ${lowerName(extraMetric.name)} in ${primary.table.name} and a table of its first rows.`,
      targetTab: "overview",
    };
  }
  return null;
}

function schemaOverviewLens(schema: WorkerSchemaSummary, variant = 0): IntentLens {
  const tables = schema.tables.length;
  const indexes = schema.indexes.length;
  return {
    id: variant === 0 ? "schema-overview" : `schema-overview-${variant}`,
    title: variant === 0 ? "Database overview" : "Schema map",
    description: `Review ${tables} ${countLabel(tables, "table")} and ${indexes} ${countLabel(indexes, "index")} in this file.`,
    prompt: "Add a schema map and a KPI for table count.",
    targetTab: "overview",
  };
}

function schemaIntentLenses(schema: WorkerSchemaSummary): IntentLens[] {
  const ranked = rankedTables(schema);
  const primary = toLensTable(ranked[0]);
  const usedTables = new Set<string>([primary.table.name]);
  const lenses: IntentLens[] = [primaryLens(primary)];

  // Time trend, then a second categorical column, then a second real table.
  if (primary.date !== null) {
    lenses.push(trendLens("time-trend", primary, primary.date));
  } else if (primary.status !== null) {
    lenses.push(categoryLens("secondary-breakdown", primary.table, primary.status, primary.metric));
  } else {
    const second = nextDescriptiveTable(ranked, usedTables);
    if (second !== null) {
      lenses.push(secondaryTableLens("secondary-table", toLensTable(second)));
      usedTables.add(second.name);
    }
  }

  // A second descriptive table, otherwise a top-records deep dive.
  const nextTable = nextDescriptiveTable(ranked, usedTables);
  if (nextTable !== null) {
    lenses.push(secondaryTableLens("table-deep-dive", toLensTable(nextTable)));
    usedTables.add(nextTable.name);
  } else {
    lenses.push(topRecordsLens("top-records", primary));
  }

  // Cleanup when the schema shows real anomalies, otherwise one more perspective.
  const anomalies = findAnomalies(schema, primary.table);
  if (anomalies.length > 0) {
    lenses.push(cleanupLens("cleanup-opportunities", anomalies));
  } else {
    lenses.push(extraPerspectiveLens(primary, ranked, usedTables) ?? schemaOverviewLens(schema));
  }

  while (lenses.length < 4) lenses.push(schemaOverviewLens(schema, lenses.length));
  return lenses.slice(0, 4);
}

function crmIntentLenses(schema: WorkerSchemaSummary | null): IntentLens[] {
  const accounts = schemaTable(schema, "accounts");
  const email = schemaColumn(accounts, "email");
  const arr = schemaColumn(accounts, "arr_usd");
  const duplicateRows =
    accounts !== null && email !== null && email.distinctCount > 0
      ? Math.max(0, accounts.rowCount - email.nullCount - email.distinctCount)
      : 0;
  const missingArr = arr?.nullCount ?? 0;

  const findings: string[] = [];
  if (duplicateRows > 0) findings.push(`${duplicateRows} duplicate email ${countLabel(duplicateRows, "row")}`);
  if (missingArr > 0) findings.push(`${missingArr} ${countLabel(missingArr, "account")} with no ARR`);
  findings.push("orphan contacts", "mixed-case emails");

  return [
    {
      id: "arr-by-plan",
      title: "ARR & plan breakdown",
      description: "Compare ARR and account counts across every plan tier.",
      prompt:
        "Chart ARR by plan and add a KPI for account count so I can compare revenue and accounts across plans.",
      targetTab: "overview",
    },
    {
      id: "account-health",
      title: "Account health & churn",
      description: "Break down Active, Trial, and Churned accounts with a monthly sign-up trend.",
      prompt: "Chart account count by status and add a monthly trend of account sign-ups over time.",
      targetTab: "overview",
    },
    {
      id: "audit-cleanup",
      title: "Audit duplicates & missing ARR",
      description: `Review ${joinAnd(findings)} with dry-run cleanup SQL.`,
      prompt:
        "Preview safe dry-run SQL for duplicate accounts, mixed-case emails, orphan contacts, and accounts missing ARR.",
      targetTab: "cleanup",
    },
    {
      id: "invoice-billing",
      title: "Invoice billing overview",
      description: "Review invoice totals, open versus paid status, and top billed accounts.",
      prompt:
        "Add invoice KPIs for total billed and paid amounts, a chart of invoices by status, and a table of the top accounts by billed amount.",
      targetTab: "overview",
    },
  ];
}

function ecommerceIntentLenses(): IntentLens[] {
  return [
    {
      id: "revenue-by-channel",
      title: "Revenue by channel",
      description: "Compare gross revenue and order counts across sales channels.",
      prompt: "Chart revenue and order count by channel.",
      targetTab: "overview",
    },
    {
      id: "order-status",
      title: "Order status & refunds",
      description: "Track paid, pending, and refunded orders over time.",
      prompt: "Add a trend of order status over time and a KPI for refunded orders.",
      targetTab: "overview",
    },
    {
      id: "product-catalog",
      title: "Top products & categories",
      description: "Rank best-selling products and categories by revenue and quantity sold.",
      prompt: "Add a table ranking products by revenue and quantity sold, grouped by category.",
      targetTab: "overview",
    },
    {
      id: "cleanup-audit",
      title: "Clean customer emails & test orders",
      description: "Preview safe SQL to normalize customer email casing and remove load-test orders.",
      prompt: "Preview safe dry-run SQL that lowercases customer emails and deletes load-test orders.",
      targetTab: "cleanup",
    },
  ];
}

function financeIntentLenses(): IntentLens[] {
  return [
    {
      id: "spend-by-category",
      title: "Spending by category",
      description: "Compare total spend across spending categories.",
      prompt: "Chart spending by category.",
      targetTab: "overview",
    },
    {
      id: "monthly-trends",
      title: "Monthly spending trends",
      description: "Track monthly spending and cleared versus pending transactions.",
      prompt: "Add a monthly spending trend and a breakdown of cleared versus pending transactions.",
      targetTab: "overview",
    },
    {
      id: "budget-vs-actual",
      title: "Budget vs actual spend",
      description: "Compare monthly category limits against actual transaction totals.",
      prompt: "Compare budget limits against actual spending by category and month.",
      targetTab: "overview",
    },
    {
      id: "dedupe-cleanup",
      title: "Audit duplicate & uncategorized charges",
      description: "Preview safe SQL to remove duplicate charges and trim merchant names.",
      prompt: "Preview safe dry-run SQL that removes duplicate charges and trims merchant names.",
      targetTab: "cleanup",
    },
  ];
}

function emptyIntentLenses(fileName: string): IntentLens[] {
  const base = fileBase(fileName);
  return [
    {
      id: "load-data",
      title: "Load a table",
      description: `Add a CSV or SQLite file to start exploring ${base}.`,
      prompt: "Explain how to import a CSV file into DropDB and summarize the new schema.",
      targetTab: "overview",
    },
    {
      id: "inspect-schema",
      title: "Inspect the schema",
      description: `Check which tables and columns ${base} contains.`,
      prompt: "Summarize the tables and columns in this database.",
      targetTab: "overview",
    },
  ];
}

/** Four schema-grounded next steps for the ActionBar's intent lenses. */
export function buildIntentLenses(
  schema: WorkerSchemaSummary | null,
  fileName: string,
  sampleId?: SampleId | null,
): IntentLens[] {
  if (sampleId === "crm") return crmIntentLenses(schema);
  if (sampleId === "ecommerce") return ecommerceIntentLenses();
  if (sampleId === "finance") return financeIntentLenses();
  if (schema === null || schema.tables.length === 0) return emptyIntentLenses(fileName);
  return schemaIntentLenses(schema);
}

export function buildWorkbenchFromSchema(schema: WorkerSchemaSummary, fileName: string): WorkbenchSpec {
  const file = fileName.trim() === "" ? "imported.sqlite" : fileName.trim();
  const base = file.replace(/\.(sqlite3?|db|csv)$/i, "");
  const primary =
    schema.tables.length > 0
      ? schema.tables.reduce((best, table) =>
          scorePrimaryTable(table) > scorePrimaryTable(best) ? table : best,
        )
      : null;

  if (!primary) {
    return {
      id: slugify(base),
      name: humanize(base === "" ? "imported" : base),
      file,
      primaryTable: "",
      filterSpec: {
        dimension: null,
        status: null,
        date: null,
        defaultRange: "all",
        search: { param: ":search", placeholder: "Search rows" },
      },
      kpis: [
        { id: "rows", label: "Total rows", sql: "SELECT 0 AS value", format: "number" },
        { id: "columns", label: "Columns", sql: "SELECT 0 AS value", format: "number" },
      ],
      chart: {
        id: "rows-chart",
        title: "Rows",
        type: "bar",
        sql: "SELECT 'Rows' AS label, 0 AS value",
        xKey: "label",
        yKey: "value",
        format: "number",
        filterParam: null,
        dimensionLabel: "Rows",
      },
      overviewTable: {
        id: "rows",
        title: "Rows",
        table: "",
        sql: "SELECT 0 AS value",
        columns: [],
        pageSize: 25,
      },
      explorer: { defaultTable: "" },
      mutations: [],
      suggestions: [{ label: "Inspect schema", tab: "schema" }],
    };
  }

  const table = primary;
  const name = quoteIdent(table.name);
  const primaryKey = table.columns.find((column) => column.pk) ?? null;
  const metric = pickMetric(table.columns);
  const dimension = pickDimension(table.columns, metric);
  const status = pickStatus(table.columns, dimension, metric);
  const date = pickDate(table.columns);
  const search = pickSearchable(table.columns, [dimension, status, date, metric].filter(Boolean) as ColumnSummary[]);

  const filters: GenericFilters = { dimension, status, date, search };
  const where = buildWhere(filters, true);
  const chartWhere = buildWhere(filters, false);
  const whereSql = whereBlock(where);
  const chartWhereSql = whereBlock(chartWhere);

  // No COALESCE: an empty or all-NULL metric must stay NULL so the UI renders "—", not $0.
  const metricSql = metric ? `SUM(${quoteIdent(metric.name)})` : null;
  const metricMoney = metric ? MONEY_NAME_RE.test(metric.name) : false;
  const missingColumn = table.columns
    .filter((column) => !column.pk && column.nullCount > 0)
    .sort((a, b) => b.nullCount - a.nullCount)[0] ?? null;

  const candidates: SqlKpiSpec[] = [
    {
      id: "rows",
      label: "Total rows",
      sql: `SELECT COUNT(*) AS value\nFROM ${name}${whereSql}`,
      format: "number",
    },
  ];

  if (metricSql && metric) {
    candidates.push({
      id: "metric",
      label: `Total ${humanize(metric.name)}`,
      sql: `SELECT ${metricSql} AS value\nFROM ${name}${whereSql}`,
      format: metricMoney ? "currency" : "number",
    });
  }
  if (missingColumn) {
    candidates.push({
      id: "missing",
      label: `Missing ${humanize(missingColumn.name)}`,
      sql: `SELECT COUNT(*) AS value\nFROM ${name}\nWHERE ${quoteIdent(missingColumn.name)} IS NULL`,
      format: "number",
      tone: "warn",
      subtext: "Rows without a value",
    });
  }
  if (dimension) {
    candidates.push({
      id: "distinct",
      label: `Distinct ${humanize(dimension.name)}`,
      sql: `SELECT COUNT(DISTINCT ${quoteIdent(dimension.name)}) AS value\nFROM ${name}`,
      format: "number",
    });
  }
  candidates.push(
    {
      id: "columns",
      label: "Columns",
      sql: `SELECT ${table.columns.length} AS value`,
      format: "number",
      subtext: "Columns in this table",
    },
    {
      id: "tables",
      label: "Tables",
      sql: `SELECT ${schema.tables.length} AS value`,
      format: "number",
      subtext: "Tables in this file",
    },
    {
      id: "indexes",
      label: "Indexes",
      sql: `SELECT ${schema.indexes.length} AS value`,
      format: "number",
      subtext: "Indexes on these tables",
    },
  );

  const kpis: SqlKpiSpec[] = [];
  for (const candidate of candidates) {
    if (kpis.length === 4) break;
    if (kpis.some((kpi) => kpi.label === candidate.label)) continue;
    kpis.push(candidate);
  }

  const chartValue = metricSql ?? "COUNT(*)";
  // A filtered set with no rows — or no non-NULL metric — must draw no bar, never a fake zero.
  const chartGuard =
    metric === null
      ? "HAVING COUNT(*) > 0"
      : `HAVING COUNT(*) > 0 AND COUNT(${quoteIdent(metric.name)}) > 0`;
  const chartSql = dimension
    ? `SELECT ${quoteIdent(dimension.name)} AS label, ${chartValue} AS value\nFROM ${name}${chartWhereSql}\nGROUP BY ${quoteIdent(dimension.name)}\nORDER BY value DESC\nLIMIT 20`
    : `SELECT 'All rows' AS label, ${chartValue} AS value\nFROM ${name}${chartWhereSql}\n${chartGuard}`;

  const tableColumns = table.columns.slice(0, 6);
  const selectList = tableColumns.map((column) => quoteIdent(column.name)).join(", ");
  const rowidName = trueRowidName(table);
  const rowidAliasFree = !table.columns.some((column) => column.name.toLowerCase() === "__rowid");
  const rowidSelect = rowidName !== null && rowidAliasFree ? `${rowidName} AS "__rowid", ` : "";
  const editableCells = rowidSelect !== "";
  const order = orderBlock(table, date, primaryKey);
  // Bold the first descriptive column, so a row reads from its name rather than its id.
  const strongIndex = tableColumns.findIndex(
    (column) => isTextColumn(column) && !column.pk && !ID_NAME_RE.test(column.name),
  );

  const overviewTable: SqlTableSpec = {
    id: "preview",
    title: humanize(table.name),
    table: table.name,
    sql: `SELECT ${rowidSelect}${selectList}\nFROM ${name}${whereSql}${order}\nLIMIT 250`,
    columns: tableColumns.map((column, index) => {
      const format = formatFor(column);
      return {
        key: column.name,
        label: humanize(column.name),
        format,
        align: format === "number" || format === "currency" ? ("right" as const) : undefined,
        editable: editableCells && !column.pk && !isDateColumn(column),
        strong: index === strongIndex,
      };
    }),
    pageSize: 25,
  };

  const filterSpec: SqlFilterSpec = {
    dimension: dimension
      ? {
          column: dimension.name,
          label: humanize(dimension.name),
          param: ":dimension",
          optionsSql: `SELECT DISTINCT ${quoteIdent(dimension.name)} AS value\nFROM ${name}\nWHERE ${quoteIdent(dimension.name)} IS NOT NULL\nORDER BY 1\nLIMIT 50`,
          values: (dimension.topValues ?? []).map((entry) => String(entry.value)),
        }
      : null,
    status: status
      ? {
          column: status.name,
          label: humanize(status.name),
          param: ":status",
          optionsSql: `SELECT DISTINCT ${quoteIdent(status.name)} AS value\nFROM ${name}\nWHERE ${quoteIdent(status.name)} IS NOT NULL\nORDER BY 1\nLIMIT 50`,
          values: (status.topValues ?? []).map((entry) => String(entry.value)),
        }
      : null,
    date: date
      ? {
          column: date.name,
          fromParam: ":from",
          maxDate: typeof date.max === "string" && date.max.trim() !== "" ? date.max.slice(0, 10) : undefined,
        }
      : null,
    defaultRange: "all",
    search: {
      param: ":search",
      placeholder: `Search ${humanize(table.name).toLowerCase()}`,
    },
  };

  const mutations = buildGenericMutations(table, metric);
  const suggestions: WorkbenchSpec["suggestions"] = [];
  if (metric !== null && dimension !== null) {
    suggestions.push({
      label: `Chart ${lowerName(metric.name)} by ${lowerName(dimension.name)}`,
      tab: "overview",
    });
  } else if (date !== null) {
    suggestions.push({ label: `Chart ${lowerName(table.name)} over time`, tab: "overview" });
  } else {
    suggestions.push({ label: `Summarize ${lowerName(table.name)}`, tab: "overview" });
  }
  if (mutations.length > 0) suggestions.push({ label: "Review cleanup", tab: "cleanup" });
  suggestions.push({ label: `Browse ${lowerName(table.name)}`, tab: "explorer" });
  suggestions.push({ label: "Inspect schema", tab: "schema" });

  return {
    id: slugify(base),
    name: humanize(base === "" ? table.name : base),
    file,
    primaryTable: table.name,
    filterSpec,
    kpis,
    chart: {
      id: "distribution",
      title: dimension ? `${humanize(dimension.name)} breakdown` : "Rows",
      type: "bar",
      sql: chartSql,
      xKey: "label",
      yKey: "value",
      format: metricMoney ? "currency" : "number",
      filterParam: dimension ? "dimension" : null,
      dimensionLabel: dimension ? humanize(dimension.name) : "Rows",
    },
    overviewTable,
    explorer: {
      defaultTable: table.name,
      columnOverrides: {
        // All columns, so wide CSVs are not truncated in the Explorer tab.
        [table.name]: table.columns.map((column) => {
          const format = formatFor(column);
          return {
            key: column.name,
            label: column.name,
            format,
            align: format === "number" || format === "currency" ? ("right" as const) : undefined,
            editable: editableCells && !column.pk && !isDateColumn(column),
            strong: false,
          };
        }),
      },
    },
    mutations,
    suggestions,
  };
}


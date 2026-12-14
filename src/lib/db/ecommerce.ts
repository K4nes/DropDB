import {
  companyDomain,
  createRng,
  daysAgo,
  emailFor,
  intBetween,
  personName,
  recentDate,
  roundTo,
  titledCase,
} from "./seed";
import type { ColumnSpec, DataRow, MutationSpec, SampleDatabase } from "./types";

const CUSTOMERS = 2_580;
const PRODUCTS = 840;
const ORDERS = 24_680;
const MIXED_CASE = 128;
const TEST_ORDERS = 24;
const STALE_PENDING = 18;

const CHANNELS = ["Web", "Mobile", "Partner", "Retail"] as const;
const ORDER_STATUS = ["Paid", "Pending", "Refunded"] as const;
const CATEGORIES = ["Audio", "Home", "Outdoor", "Apparel", "Beauty", "Office"] as const;
const COUNTRIES = ["US", "CA", "GB", "DE", "NL", "SE", "AU", "JP"] as const;

const explorerColumns: ColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "customer", label: "customer", format: "text", width: "22%", editable: true, strong: true },
  { key: "email", label: "email", format: "text", width: "25%", editable: true },
  { key: "channel", label: "channel", format: "text", width: "11%", editable: true },
  { key: "total", label: "total", format: "currency", width: "12%", align: "right", editable: true },
  { key: "status", label: "status", format: "text", width: "11%" },
  { key: "created_at", label: "created_at", format: "date", width: "11%" },
];

export function createEcommerceDatabase(): SampleDatabase {
  const rng = createRng(20_117);
  const customers: DataRow[] = [];

  for (let i = 0; i < CUSTOMERS; i += 1) {
    const name = personName(i * 3 + 1);
    customers.push({
      id: i + 1,
      name,
      email: emailFor(name, companyDomain(`customer ${i}`), i % 2),
      country: COUNTRIES[i % COUNTRIES.length],
      created_at: recentDate(rng),
    });
  }

  const spread = Math.floor(customers.length / MIXED_CASE);
  for (let k = 0; k < MIXED_CASE; k += 1) {
    const row = customers[Math.floor(k * spread)];
    row.email = titledCase(String(row.email));
  }

  const products: DataRow[] = [];
  for (let i = 0; i < PRODUCTS; i += 1) {
    products.push({
      id: i + 1,
      sku: `SKU-${String(1_000 + i)}`,
      name: `${CATEGORIES[i % CATEGORIES.length]} item ${i + 1}`,
      category: CATEGORIES[i % CATEGORIES.length],
      price: roundTo(intBetween(rng, 9, 480), 5),
      stock: intBetween(rng, 0, 640),
    });
  }

  const orders: DataRow[] = [];
  const testIds = new Set<number>();
  const staleIds = new Set<number>();

  for (let i = 0; i < ORDERS; i += 1) {
    const customer = personName(i * 7 + 5);
    const status = ORDER_STATUS[rng() < 0.87 ? 0 : rng() < 0.72 ? 1 : 2];
    orders.push({
      id: 10_001 + i,
      customer,
      email: emailFor(customer, companyDomain(`shop ${i % 311}`), i % 4),
      channel: CHANNELS[rng() < 0.52 ? 0 : rng() < 0.7 ? 1 : rng() < 0.5 ? 2 : 3],
      status,
      total: roundTo(intBetween(rng, 18, 1_240), 1),
      created_at: recentDate(rng),
    });
  }

  for (let k = 0; k < TEST_ORDERS; k += 1) {
    const index = 2_100 + k * 131;
    orders[index].customer = "QA Batch";
    orders[index].email = `qa.${k + 1}@loadtest.local`;
    testIds.add(Number(orders[index].id));
  }

  for (let k = 0; k < STALE_PENDING; k += 1) {
    const index = 900 + k * 271;
    orders[index].status = "Pending";
    orders[index].created_at = daysAgo(60 + k);
    staleIds.add(Number(orders[index].id));
  }

  const mutations: MutationSpec[] = [
    {
      id: "normalize-customer-email",
      title: "Normalize customer emails",
      description: "Lowercase and trim every customer email.",
      risk: "low",
      table: "customers",
      sql: "UPDATE customers\nSET email = lower(trim(email))\nWHERE email <> lower(trim(email));",
      kind: {
        type: "updateWhere",
        column: "email",
        test: (_row, value) => value !== value.trim().toLowerCase(),
        transform: (value) => value.trim().toLowerCase(),
      },
      columns: ["name", "email", "country"],
      diff: "changed",
      action: "apply",
      defaultApplied: true,
    },
    {
      id: "delete-stale-pending",
      title: "Delete stale pending orders",
      description: "Pending orders untouched for more than 30 days.",
      risk: "medium",
      table: "orders",
      sql: "DELETE FROM orders\nWHERE status = 'Pending'\n  AND created_at < date('now', '-30 days');",
      kind: { type: "deleteWhere", test: (row) => staleIds.has(Number(row.id)) },
      columns: ["id", "customer", "status", "total"],
      diff: "removed",
      expanded: true,
      action: "apply",
    },
    {
      id: "delete-test-orders",
      title: "Delete test orders",
      description: "Orders placed by the load-test account.",
      risk: "high",
      table: "orders",
      sql: "DELETE FROM orders\nWHERE email LIKE 'qa.%@loadtest.local';",
      kind: { type: "deleteWhere", test: (row) => testIds.has(Number(row.id)) },
      columns: ["id", "customer", "email", "total"],
      diff: "removed",
      action: "hold",
      holdVerb: "delete",
      holdNoun: "orders",
    },
  ];

  return {
    id: "ecommerce",
    name: "E-commerce store",
    file: "ecommerce.sqlite",
    rowsLabel: "28.1k",
    description: "Orders, customers, and products",
    primaryTable: "orders",
    totalRows: customers.length + products.length + orders.length,
    data: { orders, customers, products },
    tables: [
      {
        name: "customers",
        rowCount: customers.length,
        issues: [{ label: `${MIXED_CASE} mixed`, tone: "warn" }],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "name", type: "TEXT" },
          { name: "email", type: "TEXT" },
          { name: "country", type: "TEXT" },
          { name: "created_at", type: "TEXT" },
        ],
        ddl: "CREATE TABLE customers (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT,\n  country TEXT,\n  created_at TEXT\n);",
      },
      {
        name: "products",
        rowCount: products.length,
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "sku", type: "TEXT" },
          { name: "name", type: "TEXT" },
          { name: "category", type: "TEXT" },
          { name: "price", type: "REAL" },
          { name: "stock", type: "INTEGER" },
        ],
        ddl: "CREATE TABLE products (\n  id INTEGER PRIMARY KEY,\n  sku TEXT UNIQUE,\n  name TEXT NOT NULL,\n  category TEXT,\n  price REAL,\n  stock INTEGER\n);",
      },
      {
        name: "orders",
        rowCount: orders.length,
        issues: [
          { label: `${STALE_PENDING} stale`, tone: "warn" },
          { label: `${TEST_ORDERS} test`, tone: "danger" },
        ],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "customer", type: "TEXT" },
          { name: "email", type: "TEXT" },
          { name: "channel", type: "TEXT" },
          { name: "status", type: "TEXT" },
          { name: "total", type: "REAL" },
          { name: "created_at", type: "TEXT" },
          { name: "customer_id", type: "INTEGER", fk: "customers.id" },
        ],
        ddl: "CREATE TABLE orders (\n  id INTEGER PRIMARY KEY,\n  customer TEXT,\n  email TEXT,\n  channel TEXT,\n  status TEXT,\n  total REAL,\n  created_at TEXT,\n  customer_id INTEGER REFERENCES customers(id)\n);",
      },
    ],
    filterSpec: {
      dimension: { column: "channel", label: "Channel", values: [...CHANNELS] },
      status: { column: "status", label: "Status", values: [...ORDER_STATUS] },
      date: { column: "created_at" },
    },
    chartSpec: {
      title: "Revenue by channel",
      dimension: "channel",
      dimensionLabel: "Channel",
      value: "total",
      format: "currency",
      sql: "SELECT channel, SUM(total) AS revenue\nFROM orders\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from)\nGROUP BY channel\nORDER BY revenue DESC;",
    },
    kpis: [
      {
        id: "revenue",
        label: "Revenue",
        agg: "sum",
        column: "total",
        format: "currency",
        delta: true,
        sql: "SELECT SUM(total) AS revenue\nFROM orders\nWHERE (:channel IS NULL OR channel = :channel)\n  AND (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from);",
      },
      {
        id: "orders",
        label: "Orders",
        agg: "count",
        format: "number",
        delta: true,
        sql: "SELECT COUNT(*) AS orders\nFROM orders\nWHERE (:channel IS NULL OR channel = :channel)\n  AND (:from IS NULL OR created_at >= :from);",
      },
      {
        id: "refunded",
        label: "Refunded",
        agg: "count",
        where: (row) => row.status === "Refunded",
        format: "number",
        tone: "warn",
        subtext: "Orders refunded this period",
        sql: "SELECT COUNT(*) AS refunded\nFROM orders\nWHERE status = 'Refunded';",
      },
      {
        id: "average",
        label: "Average order",
        agg: "avg",
        column: "total",
        format: "currency",
        subtext: "Mean value across paid orders",
        sql: "SELECT AVG(total) AS average_order\nFROM orders\nWHERE total > 0;",
      },
    ],
    overviewTable: {
      title: "Recent orders",
      table: "orders",
      columns: [
        { key: "customer", label: "Customer", format: "text", width: "30%", strong: true },
        { key: "email", label: "Email", format: "text", width: "32%" },
        { key: "total", label: "Total", format: "currency", width: "14%", align: "right" },
        { key: "issue", label: "Issue", format: "text", width: "24%" },
      ],
      flags: [
        {
          label: "Test order",
          tone: "warn",
          test: (row) => String(row.email ?? "").endsWith("@loadtest.local"),
        },
        { label: "Refunded", tone: "danger", test: (row) => row.status === "Refunded" },
        { label: "Stale pending", tone: "warn", test: (row) => row.status === "Pending" },
      ],
    },
    explorer: { table: "orders", columns: explorerColumns },
    mutations,
  };
}

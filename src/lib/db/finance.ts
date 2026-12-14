import { createRng, daysAgo, intBetween, recentDate, roundTo } from "./seed";
import type { ColumnSpec, DataRow, MutationSpec, SampleDatabase } from "./types";

const ACCOUNTS = 24;
const TRANSACTIONS = 9_180;
const UNCATEGORIZED = 76;
const DUPLICATES = 41;
const DIRTY_MERCHANTS = 44;

const EXPENSE_CATEGORIES = [
  "Groceries",
  "Housing",
  "Transport",
  "Dining",
  "Health",
  "Subscriptions",
  "Utilities",
  "Uncategorized",
] as const;

const MERCHANTS = [
  "Green Market",
  "North Loop Cafe",
  "Riverside Transit",
  "Metro Pharmacy",
  "Lumen Electric",
  "Cedar Hardware",
  "Blue Bottle Coffee",
  "Parkway Fuel",
  "Studio Fitness",
  "Harbor Books",
  "Sunrise Bakery",
  "Atlas Insurance",
  "Nimbus Cloud",
  "Orchard Grocer",
  "Field & Table",
  "Union Laundry",
  "Compass Dental",
  "Quarry Outfitters",
  "Pinecrest Rent",
  "Signal Mobile",
  "Tandem Rideshare",
  "Willow Spa",
  "Yardley Deli",
  "Aperture Cinema",
] as const;

const explorerColumns: ColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "merchant", label: "merchant", format: "text", width: "26%", editable: true, strong: true },
  { key: "category", label: "category", format: "text", width: "17%", editable: true },
  { key: "amount", label: "amount", format: "currency", width: "13%", align: "right", editable: true },
  { key: "posted_at", label: "posted_at", format: "date", width: "14%" },
  { key: "status", label: "status", format: "text", width: "11%" },
  { key: "account", label: "account", format: "text", width: "11%" },
];

export function createFinanceDatabase(): SampleDatabase {
  const rng = createRng(34_871);
  const accounts: DataRow[] = [];
  const accountNames = ["Everyday checking", "Joint savings", "Travel card", "Business checking"];

  for (let i = 0; i < ACCOUNTS; i += 1) {
    accounts.push({
      id: i + 1,
      name: accountNames[i % accountNames.length],
      institution: ["Northbank", "Kestrel Credit", "Union Trust"][i % 3],
      type: ["Checking", "Savings", "Credit"][i % 3],
      balance: roundTo(intBetween(rng, -2_400, 38_000), 25),
      created_at: daysAgo(intBetween(rng, 400, 2_400)),
    });
  }

  const transactions: DataRow[] = [];
  const duplicateIds = new Set<number>();
  const fingerprints = new Set<string>();

  for (let i = 0; i < TRANSACTIONS; i += 1) {
    const merchant = MERCHANTS[i % MERCHANTS.length];
    const category = i % 121 === 0 ? "Uncategorized" : EXPENSE_CATEGORIES[Math.floor(rng() * 7)];
    let amount = roundTo(intBetween(rng, 4, 420), 1);
    const posted = recentDate(rng);
    let fingerprint = `${merchant}|${amount}|${posted}`;
    while (fingerprints.has(fingerprint)) {
      amount = Math.round((amount + 0.01) * 100) / 100;
      fingerprint = `${merchant}|${amount}|${posted}`;
    }
    fingerprints.add(fingerprint);
    transactions.push({
      id: 50_001 + i,
      merchant,
      category,
      amount,
      posted_at: posted,
      status: rng() < 0.88 ? "Cleared" : "Pending",
      account: accountNames[i % accountNames.length],
      duplicate_key: fingerprint,
    });
  }

  for (let k = 0; k < DUPLICATES; k += 1) {
    const index = 1_400 + k * 157;
    const source = transactions[index - 1];
    transactions[index].merchant = source.merchant;
    transactions[index].category = source.category;
    transactions[index].amount = source.amount;
    transactions[index].posted_at = source.posted_at;
    transactions[index].duplicate_key = source.duplicate_key;
    duplicateIds.add(Number(transactions[index].id));
  }

  let uncategorized = transactions.filter((row) => row.category === "Uncategorized").length;
  for (let i = 0; i < transactions.length && uncategorized < UNCATEGORIZED; i += 1) {
    if (transactions[i].category !== "Uncategorized") {
      transactions[i].category = "Uncategorized";
      uncategorized += 1;
    }
  }

  for (let k = 0; k < DIRTY_MERCHANTS; k += 1) {
    const index = 600 + k * 173;
    transactions[index].merchant = `  ${String(transactions[index].merchant).replace(" ", "  ")} `;
  }

  const budgets: DataRow[] = [];
  const budgetCategories = EXPENSE_CATEGORIES.filter((category) => category !== "Uncategorized");
  let index = 0;
  for (let month = 0; month < 28; month += 1) {
    for (const category of budgetCategories) {
      const limit = roundTo(intBetween(rng, 180, 1_850), 10);
      budgets.push({
        id: ++index,
        category,
        month: `2026-${String((month % 12) + 1).padStart(2, "0")}`,
        limit_usd: limit,
        spent_usd: month < 12 ? roundTo(limit * (0.55 + rng() * 0.7), 10) : 0,
      });
    }
  }

  const mutations: MutationSpec[] = [
    {
      id: "recategorize",
      title: "Recategorize uncategorized charges",
      description: "Group uncategorized merchants under General spending.",
      risk: "medium",
      table: "transactions",
      sql: "UPDATE transactions\nSET category = 'General'\nWHERE category = 'Uncategorized';",
      kind: {
        type: "updateWhere",
        column: "category",
        test: (_row, value) => value === "Uncategorized",
        transform: () => "General",
      },
      columns: ["merchant", "category", "amount"],
      diff: "changed",
      expanded: true,
      action: "apply",
    },
    {
      id: "delete-duplicate-charges",
      title: "Delete duplicate charges",
      description: "Charges with the same merchant, amount, and date.",
      risk: "high",
      table: "transactions",
      sql: "DELETE FROM transactions\nWHERE id IN (\n  SELECT t.id\n  FROM transactions t\n  JOIN transactions d\n    ON t.duplicate_key = d.duplicate_key\n   AND t.id > d.id\n);",
      kind: { type: "deleteWhere", test: (row) => duplicateIds.has(Number(row.id)) },
      columns: ["merchant", "amount", "posted_at"],
      diff: "removed",
      action: "hold",
      holdVerb: "delete",
      holdNoun: "charges",
    },
    {
      id: "normalize-merchant",
      title: "Normalize merchant names",
      description: "Collapse extra spacing in imported merchant names.",
      risk: "low",
      table: "transactions",
      sql: "UPDATE transactions\nSET merchant = trim(replace(merchant, '  ', ' '))\nWHERE merchant <> trim(replace(merchant, '  ', ' '));",
      kind: {
        type: "updateWhere",
        column: "merchant",
        test: (_row, value) => value !== value.trim().replace(/\s+/g, " "),
        transform: (value) => value.trim().replace(/\s+/g, " "),
      },
      columns: ["merchant", "category", "amount"],
      diff: "changed",
      action: "apply",
      defaultApplied: true,
    },
  ];

  return {
    id: "finance",
    name: "Personal finance",
    file: "finances.sqlite",
    rowsLabel: "9.4k",
    description: "Accounts, budgets, and spending",
    primaryTable: "transactions",
    totalRows: accounts.length + transactions.length + budgets.length,
    data: { accounts, transactions, budgets },
    tables: [
      {
        name: "accounts",
        rowCount: accounts.length,
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "name", type: "TEXT" },
          { name: "institution", type: "TEXT" },
          { name: "type", type: "TEXT" },
          { name: "balance", type: "REAL" },
          { name: "created_at", type: "TEXT" },
        ],
        ddl: "CREATE TABLE accounts (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  institution TEXT,\n  type TEXT,\n  balance REAL,\n  created_at TEXT\n);",
      },
      {
        name: "transactions",
        rowCount: transactions.length,
        issues: [{ label: `${DUPLICATES} duplicate`, tone: "danger" }],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "merchant", type: "TEXT" },
          { name: "category", type: "TEXT" },
          { name: "amount", type: "REAL" },
          { name: "posted_at", type: "TEXT" },
          { name: "status", type: "TEXT" },
          { name: "account_id", type: "INTEGER", fk: "accounts.id" },
        ],
        ddl: "CREATE TABLE transactions (\n  id INTEGER PRIMARY KEY,\n  merchant TEXT,\n  category TEXT,\n  amount REAL,\n  posted_at TEXT,\n  status TEXT,\n  account_id INTEGER REFERENCES accounts(id)\n);",
      },
      {
        name: "budgets",
        rowCount: budgets.length,
        issues: [{ label: "12 over", tone: "warn" }],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "category", type: "TEXT" },
          { name: "month", type: "TEXT" },
          { name: "limit_usd", type: "REAL" },
          { name: "spent_usd", type: "REAL" },
        ],
        ddl: "CREATE TABLE budgets (\n  id INTEGER PRIMARY KEY,\n  category TEXT,\n  month TEXT,\n  limit_usd REAL,\n  spent_usd REAL\n);",
      },
    ],
    filterSpec: {
      dimension: { column: "category", label: "Category", values: [...EXPENSE_CATEGORIES] },
      status: { column: "status", label: "Status", values: ["Cleared", "Pending"] },
      date: { column: "posted_at" },
    },
    chartSpec: {
      title: "Spending by category",
      dimension: "category",
      dimensionLabel: "Category",
      value: "amount",
      format: "currency",
      sql: "SELECT category, SUM(amount) AS spend\nFROM transactions\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR posted_at >= :from)\nGROUP BY category\nORDER BY spend DESC;",
    },
    kpis: [
      {
        id: "spend",
        label: "Total spend",
        agg: "sum",
        column: "amount",
        format: "currency",
        delta: true,
        sql: "SELECT SUM(amount) AS spend\nFROM transactions\nWHERE (:category IS NULL OR category = :category)\n  AND (:from IS NULL OR posted_at >= :from);",
      },
      {
        id: "transactions",
        label: "Transactions",
        agg: "count",
        format: "number",
        delta: true,
        sql: "SELECT COUNT(*) AS transactions\nFROM transactions\nWHERE (:category IS NULL OR category = :category)\n  AND (:from IS NULL OR posted_at >= :from);",
      },
      {
        id: "uncategorized",
        label: "Uncategorized",
        agg: "count",
        where: (row) => row.category === "Uncategorized",
        format: "number",
        dataset: true,
        tone: "warn",
        subtext: "Charges missing a category",
        sql: "SELECT COUNT(*) AS uncategorized\nFROM transactions\nWHERE category = 'Uncategorized';",
      },
      {
        id: "duplicates",
        label: "Duplicate charges",
        agg: "dupes",
        column: "duplicate_key",
        format: "number",
        dataset: true,
        tone: "warn",
        subtext: "Charges sharing merchant and date",
        sql: "SELECT COUNT(*) - COUNT(DISTINCT duplicate_key) AS duplicates\nFROM transactions;",
      },
    ],
    overviewTable: {
      title: "Recent charges",
      table: "transactions",
      duplicateKey: "duplicate_key",
      columns: [
        { key: "merchant", label: "Merchant", format: "text", width: "31%", strong: true },
        { key: "category", label: "Category", format: "text", width: "22%" },
        { key: "amount", label: "Amount", format: "currency", width: "15%", align: "right" },
        { key: "issue", label: "Issue", format: "text", width: "32%" },
      ],
      flags: [
        { label: "Duplicate charge", tone: "danger", test: (_row, ctx) => ctx.duplicate },
        { label: "Uncategorized", tone: "warn", test: (row) => row.category === "Uncategorized" },
      ],
    },
    explorer: { table: "transactions", columns: explorerColumns },
    mutations,
  };
}

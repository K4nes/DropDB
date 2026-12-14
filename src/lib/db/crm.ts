import {
  companyDomain,
  companyName,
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

const ACCOUNT_COUNT = 4_120;
const CONTACT_COUNT = 2_548;
const INVOICE_COUNT = 5_812;

const DUPLICATE_PAIRS = 8;
const NULL_ARR = 14;
const MIXED_CASE = 312;
const ORPHANS = 41;
const NULL_EMAILS = 63;

const PLANS = ["Enterprise", "Business", "Team", "Free"] as const;

function planFor(rng: () => number): (typeof PLANS)[number] {
  const value = rng();
  if (value < 0.18) return "Enterprise";
  if (value < 0.45) return "Business";
  if (value < 0.76) return "Team";
  return "Free";
}

function arrFor(rng: () => number, plan: string): number {
  if (plan === "Enterprise") return roundTo(intBetween(rng, 48_000, 420_000), 500);
  if (plan === "Business") return roundTo(intBetween(rng, 12_000, 47_500), 250);
  if (plan === "Team") return roundTo(intBetween(rng, 3_600, 11_900), 100);
  return 0;
}

function statusFor(rng: () => number): string {
  const value = rng();
  if (value < 0.74) return "Active";
  if (value < 0.88) return "Trial";
  return "Churned";
}

function nextFree(pool: number[], start: number, used: Set<number>): number {
  for (let step = 0; step < pool.length; step += 1) {
    const candidate = pool[(start + step) % pool.length];
    if (!used.has(candidate)) return candidate;
  }
  return pool[start];
}

function buildAccounts(): DataRow[] {
  const rng = createRng(9_133);
  const rows: DataRow[] = [];

  for (let i = 0; i < ACCOUNT_COUNT; i += 1) {
    const company = companyName(i);
    const domain = companyDomain(company);
    const contact = personName(i + 3);
    const plan = planFor(rng);
    rows.push({
      id: i + 1,
      company,
      email: emailFor(contact, domain),
      plan,
      arr_usd: arrFor(rng, plan),
      status: statusFor(rng),
      created_at: recentDate(rng),
    });
  }

  // The cleanup story lives on enterprise accounts, so issues land in the default filter.
  const enterprise: number[] = [];
  rows.forEach((row, index) => {
    if (row.plan === "Enterprise") enterprise.push(index);
  });

  const used = new Set<number>();
  // Two nulls sit inside the first Explorer page so the muted `null` cell is visible immediately.
  const earlyNulls = [3, 7];
  for (const index of earlyNulls) {
    rows[index].plan = "Enterprise";
    rows[index].arr_usd = null;
    used.add(index);
  }

  const remaining = enterprise.filter((index) => !used.has(index));
  const spreadNulls = NULL_ARR - earlyNulls.length;
  for (let k = 0; k < spreadNulls; k += 1) {
    const index = remaining[Math.floor(((k + 0.5) * remaining.length) / spreadNulls)];
    rows[index].arr_usd = null;
    used.add(index);
  }

  for (let k = 0; k < DUPLICATE_PAIRS; k += 1) {
    const source = nextFree(enterprise, (k * 37) % enterprise.length, used);
    const target = nextFree(enterprise, (((enterprise.length - 1 - k * 53) % enterprise.length) + enterprise.length) % enterprise.length, used);
    used.add(source);
    used.add(target);
    rows[target].email = rows[source].email;
    rows[target].company = rows[source].company;
    rows[target].plan = rows[source].plan;
    rows[target].status = rows[source].status;
    rows[target].arr_usd = rows[source].arr_usd;
    // Duplicates were imported together, so both rows share a recent date.
    const imported = daysAgo(45 + k * 11);
    rows[source].created_at = imported;
    rows[target].created_at = imported;
  }

  const eligible: number[] = [];
  for (let index = 0; index < ACCOUNT_COUNT; index += 1) {
    if (used.has(index)) continue;
    eligible.push(index);
  }
  const spread = eligible.length / MIXED_CASE;
  for (let k = 0; k < MIXED_CASE; k += 1) {
    const index = eligible[Math.floor(k * spread)];
    const email = rows[index].email;
    if (typeof email === "string") rows[index].email = titledCase(email);
  }

  return rows;
}

function buildContacts(): DataRow[] {
  const rng = createRng(4_277);
  const rows: DataRow[] = [];
  const roles = ["Owner", "Admin", "Billing", "Member"];

  for (let i = 0; i < CONTACT_COUNT; i += 1) {
    const name = personName(i * 5 + 2);
    rows.push({
      id: i + 1,
      name,
      email: emailFor(name, `mail${i % 97}.example.com`, i % 3),
      account_id: intBetween(rng, 1, ACCOUNT_COUNT),
      role: roles[i % roles.length],
      created_at: recentDate(rng),
    });
  }

  for (let k = 0; k < ORPHANS; k += 1) {
    rows[k * 31 + 5].account_id = 90_000 + k;
  }
  for (let k = 0; k < NULL_EMAILS; k += 1) {
    rows[k * 37 + 3].email = null;
  }

  return rows;
}

function buildInvoices(): DataRow[] {
  const rng = createRng(6_611);
  const rows: DataRow[] = [];

  for (let i = 0; i < INVOICE_COUNT; i += 1) {
    const status = rng() < 0.82 ? "Paid" : rng() < 0.6 ? "Open" : "Void";
    const issued = recentDate(rng);
    const issuedMs = Date.parse(issued);
    const paidAt =
      status === "Paid"
        ? new Date(issuedMs + intBetween(rng, 1, 45) * 86_400_000).toISOString().slice(0, 10)
        : null;
    rows.push({
      id: i + 1,
      account_id: intBetween(rng, 1, ACCOUNT_COUNT),
      amount: roundTo(intBetween(rng, 400, 34_000), 50),
      status,
      issued_at: issued,
      paid_at: paidAt,
    });
  }

  return rows;
}

const accountsExplorerColumns: ColumnSpec[] = [
  { key: "id", label: "id", format: "mono", width: "8%" },
  { key: "company", label: "company", format: "text", width: "24%", editable: true, strong: true },
  { key: "email", label: "email", format: "text", width: "25%", editable: true },
  { key: "plan", label: "plan", format: "text", width: "12%", editable: true },
  { key: "arr_usd", label: "arr_usd", format: "currency", width: "13%", align: "right", editable: true },
  { key: "status", label: "status", format: "text", width: "9%" },
  { key: "created_at", label: "created_at", format: "date", width: "9%" },
];

const mutations: MutationSpec[] = [
  {
    id: "dedupe-accounts",
    title: "Deduplicate accounts by email",
    description: "Keep the newest record for each email and merge revenue.",
    risk: "medium",
    table: "accounts",
    sql: "DELETE FROM accounts\nWHERE id IN (\n  SELECT a.id\n  FROM accounts a\n  JOIN accounts b\n    ON lower(trim(a.email)) = lower(trim(b.email))\n   AND a.created_at < b.created_at\n);",
    kind: { type: "dedupe", column: "email" },
    columns: ["company", "email", "arr_usd"],
    diff: "removed",
    expanded: true,
    action: "apply",
  },
  {
    id: "delete-orphan-contacts",
    title: "Delete orphan contacts",
    description: "Contacts pointing at an account that no longer exists.",
    risk: "high",
    table: "contacts",
    sql: "DELETE FROM contacts\nWHERE account_id NOT IN (SELECT id FROM accounts);",
    kind: {
      type: "deleteWhere",
      test: (row, ctx) => !ctx.accountIds.has(Number(row.account_id)),
    },
    columns: ["name", "email", "account_id"],
    diff: "removed",
    action: "hold",
    holdVerb: "delete",
    holdNoun: "contacts",
  },
  {
    id: "normalize-email",
    title: "Normalize email casing",
    description: "Lowercase and trim every account email.",
    risk: "low",
    table: "accounts",
    sql: "UPDATE accounts\nSET email = lower(trim(email))\nWHERE email <> lower(trim(email));",
    kind: {
      type: "updateWhere",
      column: "email",
      test: (_row, value) => value !== value.trim().toLowerCase(),
      transform: (value) => value.trim().toLowerCase(),
    },
    columns: ["company", "email", "arr_usd"],
    diff: "changed",
    action: "apply",
    defaultApplied: true,
  },
];

export function createCrmDatabase(): SampleDatabase {
  const accounts = buildAccounts();
  const contacts = buildContacts();
  const invoices = buildInvoices();

  const nullArr = accounts.filter((row) => row.arr_usd === null).length;
  const nullEmails = contacts.filter((row) => row.email === null).length;
  const orphanCount = contacts.filter((row) => Number(row.account_id) > ACCOUNT_COUNT).length;

  return {
    id: "crm",
    name: "Messy SaaS CRM",
    file: "messy_crm.sqlite",
    rowsLabel: "12.5k",
    description: "Duplicate emails and missing ARR",
    primaryTable: "accounts",
    totalRows: accounts.length + contacts.length + invoices.length,
    data: { accounts, contacts, invoices },
    tables: [
      {
        name: "accounts",
        rowCount: accounts.length,
        issues: [{ label: `${nullArr} null`, tone: "warn" }],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "company", type: "TEXT" },
          { name: "email", type: "TEXT" },
          { name: "plan", type: "TEXT" },
          { name: "arr_usd", type: "REAL" },
          { name: "status", type: "TEXT" },
          { name: "created_at", type: "TEXT" },
        ],
        ddl: 'CREATE TABLE accounts (\n  id INTEGER PRIMARY KEY,\n  company TEXT NOT NULL,\n  email TEXT,\n  plan TEXT,\n  arr_usd REAL,\n  status TEXT,\n  created_at TEXT\n);',
      },
      {
        name: "contacts",
        rowCount: contacts.length,
        issues: [
          { label: `${nullEmails} null`, tone: "warn" },
          { label: `${orphanCount} orphan`, tone: "danger" },
        ],
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "name", type: "TEXT" },
          { name: "email", type: "TEXT" },
          { name: "account_id", type: "INTEGER", fk: "accounts.id" },
          { name: "role", type: "TEXT" },
          { name: "created_at", type: "TEXT" },
        ],
        ddl: 'CREATE TABLE contacts (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT,\n  account_id INTEGER REFERENCES accounts(id),\n  role TEXT,\n  created_at TEXT\n);',
      },
      {
        name: "invoices",
        rowCount: invoices.length,
        columns: [
          { name: "id", type: "INTEGER", pk: true },
          { name: "account_id", type: "INTEGER", fk: "accounts.id" },
          { name: "amount", type: "REAL" },
          { name: "status", type: "TEXT" },
          { name: "issued_at", type: "TEXT" },
          { name: "paid_at", type: "TEXT" },
        ],
        ddl: 'CREATE TABLE invoices (\n  id INTEGER PRIMARY KEY,\n  account_id INTEGER REFERENCES accounts(id),\n  amount REAL,\n  status TEXT,\n  issued_at TEXT,\n  paid_at TEXT\n);',
      },
    ],
    filterSpec: {
      dimension: { column: "plan", label: "Plan", values: [...PLANS] },
      status: { column: "status", label: "Status", values: ["Active", "Trial", "Churned"] },
      date: { column: "created_at" },
    },
    chartSpec: {
      title: "ARR by plan",
      dimension: "plan",
      dimensionLabel: "Plan",
      value: "arr_usd",
      format: "currency",
      sql: "SELECT plan, SUM(COALESCE(arr_usd, 0)) AS arr\nFROM accounts\nWHERE (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from)\nGROUP BY plan\nORDER BY arr DESC;",
    },
    kpis: [
      {
        id: "arr",
        label: "Total ARR",
        agg: "sum",
        column: "arr_usd",
        format: "currency",
        delta: true,
        sql: "SELECT SUM(COALESCE(arr_usd, 0)) AS arr\nFROM accounts\nWHERE (:plan IS NULL OR plan = :plan)\n  AND (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from);",
      },
      {
        id: "accounts",
        label: "Accounts",
        agg: "count",
        format: "number",
        delta: true,
        sql: "SELECT COUNT(*) AS accounts\nFROM accounts\nWHERE (:plan IS NULL OR plan = :plan)\n  AND (:status IS NULL OR status = :status)\n  AND (:from IS NULL OR created_at >= :from);",
      },
      {
        id: "missing-arr",
        label: "Missing ARR",
        agg: "nulls",
        column: "arr_usd",
        format: "number",
        dataset: true,
        tone: "warn",
        subtext: "Accounts without a contract value",
        sql: "SELECT COUNT(*) AS missing\nFROM accounts\nWHERE arr_usd IS NULL;",
      },
      {
        id: "duplicates",
        label: "Duplicate emails",
        agg: "dupes",
        column: "email",
        format: "number",
        dataset: true,
        tone: "warn",
        subtext: "Rows sharing an address",
        sql: "SELECT COUNT(*) - COUNT(DISTINCT lower(email)) AS duplicates\nFROM accounts\nWHERE email IS NOT NULL;",
      },
    ],
    overviewTable: {
      title: "Enterprise accounts",
      table: "accounts",
      duplicateKey: "email",
      defaultDimension: "Enterprise",
      columns: [
        { key: "company", label: "Company", format: "text", width: "27%", strong: true },
        { key: "email", label: "Email", format: "text", width: "37%" },
        { key: "arr_usd", label: "ARR", format: "currency", width: "15%", align: "right" },
        { key: "issue", label: "Issue", format: "text", width: "20%" },
      ],
      flags: [
        { label: "Missing ARR", tone: "warn", test: (row) => row.arr_usd === null },
        { label: "Duplicate", tone: "warn", test: (_row, ctx) => ctx.duplicate },
      ],
    },
    explorer: { table: "accounts", columns: accountsExplorerColumns },
    mutations,
  };
}

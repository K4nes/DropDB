import { createCrmDatabase } from "./crm";
import { createEcommerceDatabase } from "./ecommerce";
import { createFinanceDatabase } from "./finance";
import type { SampleDatabase, SampleId, SampleMeta } from "./types";

export const SAMPLE_CATALOG: SampleMeta[] = [
  {
    id: "crm",
    name: "Messy SaaS CRM",
    file: "messy_crm.sqlite",
    rowsLabel: "12.5k",
    description: "Try cleanup and undo on duplicate emails and missing ARR",
  },
  {
    id: "ecommerce",
    name: "E-commerce store",
    file: "ecommerce.sqlite",
    rowsLabel: "28.1k",
    description: "Try charts and cross-filtering across orders and products",
  },
  {
    id: "finance",
    name: "Personal finance",
    file: "finances.sqlite",
    rowsLabel: "9.4k",
    description: "Try private local analysis on budgets and spending",
  },
];

const cache = new Map<SampleId, SampleDatabase>();

const builders: Record<SampleId, () => SampleDatabase> = {
  crm: createCrmDatabase,
  ecommerce: createEcommerceDatabase,
  finance: createFinanceDatabase,
};

export function getSample(id: SampleId): SampleDatabase {
  const cached = cache.get(id);
  if (cached) return cached;
  const database = builders[id]();
  cache.set(id, database);
  return database;
}

export function sampleForFile(fileName: string): SampleDatabase {
  const lower = fileName.toLowerCase();
  if (/order|shop|store|commerce|sales/.test(lower)) return getSample("ecommerce");
  if (/financ|budget|bank|spend|ledger/.test(lower)) return getSample("finance");
  return getSample("crm");
}

export function fileNameLabel(file: string): string {
  return file.replace(/\.(sqlite3?|db|csv)$/i, "");
}

export * from "./types";

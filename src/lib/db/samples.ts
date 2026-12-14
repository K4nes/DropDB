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
    description: "Duplicate emails and missing ARR to clean up, with undo",
  },
  {
    id: "ecommerce",
    name: "E-commerce store",
    file: "ecommerce.sqlite",
    rowsLabel: "28.1k",
    description: "Orders and products to chart and cross-filter",
  },
  {
    id: "finance",
    name: "Personal finance",
    file: "finances.sqlite",
    rowsLabel: "9.4k",
    description: "Budgets and spending, analyzed without uploading",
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

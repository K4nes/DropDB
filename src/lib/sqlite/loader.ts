import { SAMPLE_CATALOG } from "@/lib/db/samples";
import type { SampleId } from "@/lib/db/types";
import { getSqliteClient } from "./client";
import type { WorkerSchemaSummary } from "./types";

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".sqlite", ".sqlite3", ".db", ".csv"] as const;

export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export type LoadDatabaseKind = "sqlite" | "csv";

export interface LoadDatabaseResult {
  fileName: string;
  kind: LoadDatabaseKind;
  schemaSummary: WorkerSchemaSummary;
  loadMs: number;
}

const SQLITE_MAGIC = new Uint8Array([
  0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00,
]);

function extensionOf(fileName: string): string {
  const lower = fileName.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot) : "";
}

function tableNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  return base.trim() === "" ? "imported_rows" : base;
}

function hasSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE_MAGIC.length) return false;
  for (let index = 0; index < SQLITE_MAGIC.length; index += 1) {
    if (bytes[index] !== SQLITE_MAGIC[index]) return false;
  }
  return true;
}

/** Returns a calm, sentence-case reason the file cannot be opened, or `null` when it is fine. */
export function validateDropFile(file: File): string | null {
  const extension = extensionOf(file.name);
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
    return "This file type is not supported. Choose a .sqlite, .sqlite3, .db, or .csv file.";
  }
  if (file.size === 0) {
    return "This file is empty. Choose a file that has rows.";
  }
  if (file.size > MAX_FILE_BYTES) {
    return "This file is larger than 100 MB. Choose a smaller file.";
  }
  return null;
}

export async function loadDroppedFile(file: File): Promise<LoadDatabaseResult> {
  const validationError = validateDropFile(file);
  if (validationError) throw new Error(validationError);

  const startedAt = performance.now();
  const client = getSqliteClient();
  const extension = extensionOf(file.name);

  if (extension === ".csv") {
    const csvText = await file.text();
    const result = await client.importCsv(csvText, tableNameFromFile(file.name));
    return {
      fileName: file.name,
      kind: "csv",
      schemaSummary: result.schemaSummary,
      loadMs: Math.round(performance.now() - startedAt),
    };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasSqliteHeader(bytes)) {
    throw new Error("This file is not a valid SQLite database.");
  }

  const result = await client.openDb(bytes);
  return {
    fileName: file.name,
    kind: "sqlite",
    schemaSummary: result.schemaSummary,
    loadMs: Math.round(performance.now() - startedAt),
  };
}

export async function loadSampleDatabase(id: SampleId): Promise<LoadDatabaseResult> {
  const meta = SAMPLE_CATALOG.find((sample) => sample.id === id);
  if (!meta) throw new Error("That sample database is not available.");

  const startedAt = performance.now();
  const response = await fetch(`/samples/${meta.file}`);
  if (!response.ok) {
    throw new Error("The sample database could not be downloaded. Try again in a moment.");
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const result = await getSqliteClient().openDb(bytes);
  return {
    fileName: meta.file,
    kind: "sqlite",
    schemaSummary: result.schemaSummary,
    loadMs: Math.round(performance.now() - startedAt),
  };
}

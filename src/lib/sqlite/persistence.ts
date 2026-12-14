import type { ActiveFilters } from "@/lib/db/query";
import type { RangeKey, SampleId, TabKey } from "@/lib/db/types";

const DB_NAME = "dropdb-persistence";
const DB_VERSION = 1;
const BINARY_STORE = "binary";
const META_STORE = "meta";
const BASE_KEY = "active-base";
const META_KEY = "active-meta";

export interface PersistedChangeRecord {
  id: string;
  sourceId: string;
  kind: "mutation" | "cell";
  label: string;
  detail: string;
  sql: string;
  table: string;
  affectedRows: number;
  status: "applied" | "undone";
}

export type SourceKind = "sqlite" | "csv" | "sample";

export interface PersistedSessionMeta {
  version: 1;
  sessionKey: string;
  savedAt: number;
  fileLabel: string;
  sourceKind: SourceKind;
  sampleId: SampleId | null;
  tableCount: number;
  rowCount: number;
  tab: TabKey;
  filters: ActiveFilters;
  activeTable: string;
  savedSql: Record<string, string>;
  changes: PersistedChangeRecord[];
  openUiProgram: string | null;
  openUiStatus: "idle" | "ready" | "fallback";
  openUiProvider: string | null;
  lastInstruction: string | null;
}

interface StoredBase {
  sessionKey: string;
  bytes: Uint8Array;
}

const TAB_KEYS: readonly TabKey[] = ["overview", "explorer", "cleanup", "schema"];
const RANGE_KEYS: readonly RangeKey[] = ["30d", "6m", "12m", "all"];
const SAMPLE_IDS: readonly SampleId[] = ["crm", "ecommerce", "finance"];
const SOURCE_KINDS: readonly SourceKind[] = ["sqlite", "csv", "sample"];

let databasePromise: Promise<IDBDatabase> | null = null;

/** FIFO queue so a queued meta write can never land after a later clear. */
let writeQueue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return writeQueue;
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise !== null) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(BINARY_STORE)) database.createObjectStore(BINARY_STORE);
      if (!database.objectStoreNames.contains(META_STORE)) database.createObjectStore(META_STORE);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error("The session store could not be opened."));
    request.onblocked = () => reject(new Error("Another tab is holding the session store open."));
  }).catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function normalizeFilters(value: unknown): ActiveFilters {
  const raw = isRecord(value) ? value : {};
  return {
    dimension: typeof raw.dimension === "string" ? raw.dimension : null,
    dimensionParam: typeof raw.dimensionParam === "string" ? raw.dimensionParam : null,
    dimensionLabel: typeof raw.dimensionLabel === "string" ? raw.dimensionLabel : null,
    status: text(raw.status),
    range: RANGE_KEYS.find((key) => key === raw.range) ?? "all",
    query: text(raw.query),
  };
}

function normalizeSavedSql(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const saved: Record<string, string> = {};
  for (const [key, sql] of Object.entries(value)) {
    if (typeof sql === "string") saved[key] = sql;
  }
  return saved;
}

function normalizeChanges(value: unknown): PersistedChangeRecord[] {
  if (!Array.isArray(value)) return [];
  const changes: PersistedChangeRecord[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const sql = text(entry.sql);
    const id = text(entry.id);
    if (id === "" || sql.trim() === "") continue;
    changes.push({
      id,
      sourceId: text(entry.sourceId, id),
      kind: entry.kind === "cell" ? "cell" : "mutation",
      label: text(entry.label, "Change"),
      detail: text(entry.detail),
      sql,
      table: text(entry.table),
      affectedRows: count(entry.affectedRows),
      status: entry.status === "undone" ? "undone" : "applied",
    });
  }
  return changes;
}

function normalizeMeta(value: unknown): PersistedSessionMeta | null {
  if (!isRecord(value)) return null;
  if (value.version !== 1) return null;
  const sessionKey = text(value.sessionKey);
  if (sessionKey === "") return null;

  const openUiStatus =
    value.openUiStatus === "ready" || value.openUiStatus === "fallback" ? value.openUiStatus : "idle";
  const openUiProgram = openUiStatus === "idle" ? null : typeof value.openUiProgram === "string" ? value.openUiProgram : null;
  const fileLabel = text(value.fileLabel, "database.sqlite");
  const sampleId = SAMPLE_IDS.find((id) => id === value.sampleId) ?? null;
  // Sessions saved before `sourceKind` existed are classified from what they already record.
  const sourceKind: SourceKind =
    SOURCE_KINDS.find((kind) => kind === value.sourceKind) ??
    (sampleId !== null ? "sample" : /\.csv$/i.test(fileLabel) ? "csv" : "sqlite");

  return {
    version: 1,
    sessionKey,
    savedAt: count(value.savedAt) || Date.now(),
    fileLabel,
    sourceKind,
    sampleId,
    tableCount: count(value.tableCount),
    rowCount: count(value.rowCount),
    tab: TAB_KEYS.find((key) => key === value.tab) ?? "overview",
    filters: normalizeFilters(value.filters),
    activeTable: text(value.activeTable),
    savedSql: normalizeSavedSql(value.savedSql),
    changes: normalizeChanges(value.changes),
    openUiProgram,
    openUiStatus,
    openUiProvider:
      openUiProgram === null || typeof value.openUiProvider !== "string" ? null : value.openUiProvider,
    lastInstruction: typeof value.lastInstruction === "string" ? value.lastInstruction : null,
  };
}

function readMetaFrom(transaction: IDBTransaction): Promise<unknown> {
  const store = transaction.objectStore(META_STORE);
  return new Promise((resolve, reject) => {
    const request = store.get(META_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The session metadata could not be read."));
  });
}

function readBaseFrom(transaction: IDBTransaction): Promise<unknown> {
  const store = transaction.objectStore(BINARY_STORE);
  return new Promise((resolve, reject) => {
    const request = store.get(BASE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The saved database could not be read."));
  });
}

function writeRecords(records: { store: string; value: unknown; key: string }[]): Promise<void> {
  return openDatabase().then(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const stores = [...new Set(records.map((record) => record.store))];
        const transaction = database.transaction(stores, "readwrite");
        transaction.oncomplete = () => resolve();
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("The session could not be saved."));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("The session save was aborted."));
        for (const record of records) {
          transaction.objectStore(record.store).put(record.value, record.key);
        }
      }),
  );
}

/** Writes the database binary and its metadata together only for a freshly loaded session. */
export function savePersistedSession(baseBytes: Uint8Array, meta: PersistedSessionMeta): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  const base: StoredBase = { sessionKey: meta.sessionKey, bytes: new Uint8Array(baseBytes) };
  return enqueue(async () => {
    try {
      await writeRecords([
        { store: BINARY_STORE, key: BASE_KEY, value: base },
        { store: META_STORE, key: META_KEY, value: meta },
      ]);
    } catch {
      /* Private browsing or a full quota must never break the in-memory session. */
    }
  });
}

/** Metadata-only write: UI and filter changes never rewrite the multi-megabyte binary. */
export function savePersistedMeta(meta: PersistedSessionMeta): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return enqueue(async () => {
    try {
      await writeRecords([{ store: META_STORE, key: META_KEY, value: meta }]);
    } catch {
      /* In-memory usage continues when storage is unavailable. */
    }
  });
}

export async function loadPersistedMeta(): Promise<PersistedSessionMeta | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    await writeQueue;
    const database = await openDatabase();
    const transaction = database.transaction([META_STORE], "readonly");
    const value = await readMetaFrom(transaction);
    return normalizeMeta(value);
  } catch {
    return null;
  }
}

export async function loadPersistedSession(): Promise<{
  meta: PersistedSessionMeta;
  baseBytes: Uint8Array;
} | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    await writeQueue;
    const database = await openDatabase();
    const transaction = database.transaction([META_STORE, BINARY_STORE], "readonly");
    const [rawMeta, rawBase] = await Promise.all([readMetaFrom(transaction), readBaseFrom(transaction)]);
    const meta = normalizeMeta(rawMeta);
    if (meta === null || !isRecord(rawBase)) return null;
    if (rawBase.sessionKey !== meta.sessionKey) return null;
    const baseBytes = toBytes(rawBase.bytes);
    if (baseBytes === null || baseBytes.byteLength === 0) return null;
    return { meta, baseBytes };
  } catch {
    return null;
  }
}

export function clearPersistedSession(): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return enqueue(async () => {
    try {
      const database = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction([META_STORE, BINARY_STORE], "readwrite");
        transaction.oncomplete = () => resolve();
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("The saved session could not be cleared."));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Clearing the saved session was aborted."));
        transaction.objectStore(META_STORE).delete(META_KEY);
        transaction.objectStore(BINARY_STORE).delete(BASE_KEY);
      });
    } catch {
      /* A failed clear must not throw into the session that already closed. */
    }
  });
}

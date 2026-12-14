/// <reference lib="webworker" />

import initSqlJs from "sql.js";
import type { Database, SqlJsStatic } from "sql.js";
import { importCsv } from "../lib/sqlite/csv";
import {
  applyMutation,
  dryRunMutation,
  execQuery,
  getSchemaSummary,
} from "../lib/sqlite/introspect";
import type {
  ApplyMutationResult,
  ImportCsvResult,
  WorkerRequest,
  WorkerResponse,
  WorkerSchemaSummary,
} from "../lib/sqlite/types";

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
}

interface WorkerReply {
  message: WorkerResponse;
  transfer: Transferable[];
}

const scope = self as unknown as WorkerScope;
const SQLITE_HEADER = "SQLite format 3\u0000";
const EMPTY_SUMMARY: WorkerSchemaSummary = { tables: [], indexes: [], views: [], totalRows: 0 };

let sqlRuntime: Promise<SqlJsStatic> | null = null;
let db: Database | null = null;

function describeError(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  if (typeof error === "string" && error.trim() !== "") return error;
  return "SQLite could not complete this request.";
}

function getSqlRuntime(): Promise<SqlJsStatic> {
  if (sqlRuntime === null) {
    sqlRuntime = initSqlJs({ locateFile: () => "/sql-wasm.wasm" }).catch((error: unknown) => {
      sqlRuntime = null;
      throw new Error(`Could not load the SQLite engine: ${describeError(error)}`);
    });
  }
  return sqlRuntime;
}

function closeActiveDatabase(): void {
  if (db === null) return;
  try {
    db.close();
  } catch {
    /* A half-closed database must not block the next one. */
  }
  db = null;
}

function replaceDatabase(next: Database): void {
  closeActiveDatabase();
  db = next;
}

function requireDatabase(): Database {
  if (db === null) throw new Error("No database is open. Load a .sqlite file or import a CSV first.");
  return db;
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error("The database payload is missing or invalid.");
}

function assertSqliteBytes(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) {
    throw new Error("This file is empty. Choose a .sqlite or .db file with data.");
  }
  if (bytes.byteLength < SQLITE_HEADER.length) {
    throw new Error("This file is too small to be a SQLite database. It may be corrupt.");
  }
  for (let index = 0; index < SQLITE_HEADER.length; index += 1) {
    if (bytes[index] !== SQLITE_HEADER.charCodeAt(index)) {
      throw new Error("This file is not a SQLite database. It may be corrupt or in another format.");
    }
  }
}

/** Transfers the buffer when it is a fresh, whole ArrayBuffer; otherwise sends a clean copy. */
function toTransferable(bytes: Uint8Array): { payload: Uint8Array; transfer: Transferable[] } {
  const buffer = bytes.buffer;
  const isWholeBuffer =
    buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === buffer.byteLength;
  const payload = isWholeBuffer ? bytes : bytes.slice();
  const payloadBuffer = payload.buffer;

  return {
    payload,
    transfer: payloadBuffer instanceof ArrayBuffer ? [payloadBuffer] : [],
  };
}

function reply(message: WorkerResponse): WorkerReply {
  return { message, transfer: [] };
}

async function handleRequest(request: WorkerRequest): Promise<WorkerReply> {
  switch (request.type) {
    case "openDb": {
      const bytes = toBytes(request.bytes);
      assertSqliteBytes(bytes);
      const SQL = await getSqlRuntime();
      const next = new SQL.Database(bytes);
      let schemaSummary: WorkerSchemaSummary;
      try {
        schemaSummary = getSchemaSummary(next);
      } catch (error) {
        try {
          next.close();
        } catch {
          /* The rejected database is dropped whole. */
        }
        throw error;
      }
      replaceDatabase(next);
      return reply({ id: request.id, ok: true, type: "openDb", result: { schemaSummary } });
    }

    case "importCsv": {
      const SQL = await getSqlRuntime();
      const next = new SQL.Database();
      let result: ImportCsvResult;
      try {
        result = importCsv(next, request.csvText, request.tableName, getSchemaSummary);
      } catch (error) {
        try {
          next.close();
        } catch {
          /* Failed imports are thrown away whole. */
        }
        throw error;
      }
      replaceDatabase(next);
      return reply({ id: request.id, ok: true, type: "importCsv", result });
    }

    case "getSchemaSummary": {
      return reply({
        id: request.id,
        ok: true,
        type: "getSchemaSummary",
        result: db === null ? EMPTY_SUMMARY : getSchemaSummary(db),
      });
    }

    case "execQuery": {
      return reply({
        id: request.id,
        ok: true,
        type: "execQuery",
        result: execQuery(requireDatabase(), request.sql, request.params),
      });
    }

    case "dryRunMutation": {
      return reply({
        id: request.id,
        ok: true,
        type: "dryRunMutation",
        result: dryRunMutation(
          requireDatabase(),
          request.sql,
          request.previewTable,
          request.previewSql,
        ),
      });
    }

    case "applyMutation": {
      const result: ApplyMutationResult = applyMutation(requireDatabase(), request.sql);
      const { payload, transfer } = toTransferable(result.snapshot);
      return {
        message: {
          id: request.id,
          ok: true,
          type: "applyMutation",
          result: { ...result, snapshot: payload },
        },
        transfer,
      };
    }

    case "restoreSnapshot": {
      const bytes = toBytes(request.bytes);
      assertSqliteBytes(bytes);
      const SQL = await getSqlRuntime();
      const next = new SQL.Database(bytes);
      let schemaSummary: WorkerSchemaSummary;
      try {
        schemaSummary = getSchemaSummary(next);
      } catch (error) {
        try {
          next.close();
        } catch {
          /* The rejected database is dropped whole. */
        }
        throw error;
      }
      replaceDatabase(next);
      return reply({ id: request.id, ok: true, type: "restoreSnapshot", result: { schemaSummary } });
    }

    case "exportDb": {
      const { payload, transfer } = toTransferable(requireDatabase().export());
      return {
        message: { id: request.id, ok: true, type: "exportDb", result: payload },
        transfer,
      };
    }

    default: {
      throw new Error("Unsupported database request.");
    }
  }
}

async function handleMessage(request: WorkerRequest): Promise<void> {
  const id = typeof request?.id === "string" ? request.id : "";
  try {
    const { message, transfer } = await handleRequest(request);
    scope.postMessage(message, transfer);
  } catch (error) {
    scope.postMessage({ id, ok: false, error: describeError(error) });
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handleMessage(event.data);
};

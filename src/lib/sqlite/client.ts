import type {
  ApplyMutationResult,
  DryRunResult,
  ImportCsvResult,
  OpenDbResult,
  QueryResult,
  RestoreSnapshotResult,
  SqlParams,
  WorkerRequest,
  WorkerResponse,
  WorkerSchemaSummary,
} from "./types";

const DEFAULT_TIMEOUT_MS = 30_000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: number;
}

/** Browser-only bridge to the SQLite worker: request correlation, timeouts, and transfers. */
export class SqliteClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly timeoutMs: number;
  private sequence = 0;
  private stopped = false;

  constructor(options: { timeoutMs?: number } = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  openDb(bytes: Uint8Array): Promise<OpenDbResult> {
    const copy = new Uint8Array(bytes);
    return this.send<OpenDbResult>({ id: this.nextId(), type: "openDb", bytes: copy }, [copy.buffer]);
  }

  importCsv(csvText: string, tableName: string): Promise<ImportCsvResult> {
    return this.send<ImportCsvResult>({ id: this.nextId(), type: "importCsv", csvText, tableName });
  }

  getSchemaSummary(): Promise<WorkerSchemaSummary> {
    return this.send<WorkerSchemaSummary>({ id: this.nextId(), type: "getSchemaSummary" });
  }

  execQuery(sql: string, params?: SqlParams): Promise<QueryResult> {
    return this.send<QueryResult>({ id: this.nextId(), type: "execQuery", sql, params });
  }

  dryRunMutation(sql: string, previewTable?: string, previewSql?: string): Promise<DryRunResult> {
    return this.send<DryRunResult>({
      id: this.nextId(),
      type: "dryRunMutation",
      sql,
      previewTable,
      previewSql,
    });
  }

  applyMutation(sql: string): Promise<ApplyMutationResult> {
    return this.send<ApplyMutationResult>({ id: this.nextId(), type: "applyMutation", sql });
  }

  restoreSnapshot(bytes: Uint8Array): Promise<RestoreSnapshotResult> {
    const copy = new Uint8Array(bytes);
    return this.send<RestoreSnapshotResult>({ id: this.nextId(), type: "restoreSnapshot", bytes: copy }, [
      copy.buffer,
    ]);
  }

  async exportDb(): Promise<Uint8Array> {
    const result = await this.send<Uint8Array>({ id: this.nextId(), type: "exportDb" });
    return result instanceof Uint8Array ? result : new Uint8Array(result);
  }

  /** Drops the in-memory database and starts a fresh worker; pending work is rejected. */
  reset(): void {
    this.rejectAll("The database worker was reset.");
    this.destroyWorker();
  }

  terminate(): void {
    this.stopped = true;
    this.rejectAll("The database worker was stopped.");
    this.destroyWorker();
  }

  private send<R>(message: WorkerRequest, transfer: Transferable[] = []): Promise<R> {
    const worker = this.ensureWorker();
    return new Promise<R>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pending.delete(message.id);
        reject(new Error(`The database worker did not answer within ${Math.round(this.timeoutMs / 1000)} seconds.`));
      }, this.timeoutMs);

      this.pending.set(message.id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      });

      try {
        worker.postMessage(message, transfer);
      } catch (error) {
        this.settle(message.id);
        reject(error instanceof Error ? error : new Error("The database worker rejected the request."));
      }
    });
  }

  private nextId(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    this.sequence += 1;
    return `request-${Date.now()}-${this.sequence}`;
  }

  private ensureWorker(): Worker {
    if (this.stopped) {
      throw new Error("The database worker has stopped. Reload the page to start a new session.");
    }
    if (!this.worker) this.worker = this.createWorker();
    return this.worker;
  }

  private createWorker(): Worker {
    const worker = new Worker(new URL("../../workers/sqlite.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handleResponse(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.rejectAll("The database worker stopped unexpectedly.");
    };
    worker.onmessageerror = () => {
      this.rejectAll("The database worker sent a response that could not be read.");
    };
    return worker;
  }

  private handleResponse(response: WorkerResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.settle(response.id);

    if (response.ok) {
      pending.resolve(response.result);
      return;
    }
    pending.reject(new Error(response.error.trim() === "" ? "The database query failed." : response.error));
  }

  private settle(id: string): PendingRequest | undefined {
    const pending = this.pending.get(id);
    if (!pending) return undefined;
    window.clearTimeout(pending.timeout);
    this.pending.delete(id);
    return pending;
  }

  private rejectAll(message: string): void {
    for (const [id, pending] of [...this.pending.entries()]) {
      window.clearTimeout(pending.timeout);
      this.pending.delete(id);
      pending.reject(new Error(message));
    }
  }

  private destroyWorker(): void {
    if (!this.worker) return;
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
    this.worker = null;
  }
}

let singleton: SqliteClient | null = null;

/** Lazily creates the browser singleton; never touches `Worker` during SSR. */
export function getSqliteClient(): SqliteClient {
  if (typeof window === "undefined") {
    throw new Error("The SQLite worker only runs in the browser.");
  }
  if (!singleton) singleton = new SqliteClient();
  return singleton;
}

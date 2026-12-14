import type { WorkerSchemaSummary } from "@/lib/sqlite/types";

export interface StreamWorkbenchOptions {
  fileName: string;
  schemaSummary: WorkerSchemaSummary;
  instruction?: string;
  currentProgram?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onChunk?: (accumulated: string, delta: string) => void;
}

export interface StreamWorkbenchResult {
  program: string;
  provider: string;
  fallback: boolean;
}

export interface RequestSqlRepairOptions {
  fileName: string;
  schemaSummary: WorkerSchemaSummary;
  badSql: string;
  error: string;
  widgetKind: "read" | "mutation";
  widgetTitle?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface RequestSqlRepairResult {
  sql: string;
  provider: string;
}

/** Generous enough for a reasoning model, short enough that a stalled stream never hangs the UI. */
const DEFAULT_TIMEOUT_MS = 35_000;
const REPAIR_TIMEOUT_MS = 25_000;
const PROVIDER_HEADER = "X-DropDB-Provider";

/** Aborts `target` when `source` aborts; returns the cleanup for the listener. */
function forwardAbort(source: AbortSignal | undefined, target: AbortController): () => void {
  if (source === undefined) return () => undefined;
  if (source.aborted) {
    target.abort();
    return () => undefined;
  }
  const onAbort = () => target.abort();
  source.addEventListener("abort", onAbort);
  return () => source.removeEventListener("abort", onAbort);
}

async function describeFailure(response: Response): Promise<string> {
  const fallback = `The workbench generator responded with ${response.status}.`;
  try {
    const text = (await response.text()).trim();
    if (text === "") return fallback;
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && "error" in parsed) {
      const message = (parsed as { error?: unknown }).error;
      if (typeof message === "string" && message.trim() !== "") return message.trim();
    }
    return text.length > 200 ? fallback : text;
  } catch {
    return fallback;
  }
}

async function readProgram(
  response: Response,
  onChunk: StreamWorkbenchOptions["onChunk"],
): Promise<string> {
  if (response.body === null) return await response.text();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let program = "";

  const push = (delta: string): void => {
    if (delta === "") return;
    program += delta;
    onChunk?.(program, delta);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) push(decoder.decode(value, { stream: true }));
    }
    push(decoder.decode());
  } finally {
    reader.releaseLock();
  }

  return program;
}

/**
 * Streams a tailored OpenUI Lang program from `POST /api/workbench`.
 *
 * The request body carries the schema summary only — never rows, samples, or database bytes.
 * Cancellation propagates as an `AbortError` so callers can ignore their own cancelled streams,
 * while a stalled response becomes a plain timeout error.
 */
export async function streamWorkbenchProgram(
  options: StreamWorkbenchOptions,
): Promise<StreamWorkbenchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const detach = forwardAbort(options.signal, controller);

  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const response = await fetch("/api/workbench", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/plain" },
      body: JSON.stringify({
        fileName: options.fileName,
        schemaSummary: options.schemaSummary,
        ...(options.instruction ? { instruction: options.instruction } : {}),
        ...(options.currentProgram ? { currentProgram: options.currentProgram } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) throw new Error(await describeFailure(response));

    const provider = response.headers.get(PROVIDER_HEADER)?.trim() || "unknown";
    const program = await readProgram(response, options.onChunk);
    if (program.trim() === "") {
      throw new Error("The workbench generator returned an empty program.");
    }

    return { program, provider, fallback: provider === "fallback" };
  } catch (error) {
    if (timedOut) {
      const seconds = Math.max(1, Math.round(timeoutMs / 1000));
      throw new Error(`The workbench generator did not finish within ${seconds} seconds.`);
    }
    if (error instanceof Error) throw error;
    throw new Error("The workbench request failed.");
  } finally {
    if (timer !== null) clearTimeout(timer);
    detach();
  }
}

function readRepairedSql(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") return null;
  const sql = (payload as { sql?: unknown }).sql;
  if (typeof sql !== "string" || sql.trim() === "") return null;
  return sql;
}

function readProvider(payload: unknown): string {
  if (payload === null || typeof payload !== "object") return "unknown";
  const provider = (payload as { provider?: unknown }).provider;
  return typeof provider === "string" && provider.trim() !== "" ? provider.trim() : "unknown";
}

/**
 * Asks `POST /api/sql-fix` for one replacement statement after a widget query failed.
 *
 * The body carries the schema summary, the failing SQL, and the driver error only — never rows.
 * A caller abort propagates as an `AbortError`; a timeout or bad payload becomes a plain error.
 */
export async function requestSqlRepair(
  options: RequestSqlRepairOptions,
): Promise<RequestSqlRepairResult> {
  const timeoutMs = options.timeoutMs ?? REPAIR_TIMEOUT_MS;
  const controller = new AbortController();
  const detach = forwardAbort(options.signal, controller);

  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const response = await fetch("/api/sql-fix", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        fileName: options.fileName,
        schemaSummary: options.schemaSummary,
        badSql: options.badSql,
        error: options.error,
        widgetKind: options.widgetKind,
        ...(options.widgetTitle ? { widgetTitle: options.widgetTitle } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) throw new Error(await describeFailure(response));

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error("The SQL repair returned an unexpected response.");
    }

    const sql = readRepairedSql(payload);
    if (sql === null) throw new Error("The SQL repair did not return a usable statement.");

    return { sql, provider: readProvider(payload) };
  } catch (error) {
    if (timedOut) {
      const seconds = Math.max(1, Math.round(timeoutMs / 1000));
      throw new Error(`The SQL repair did not finish within ${seconds} seconds.`);
    }
    if (error instanceof Error) throw error;
    throw new Error("The SQL repair request failed.");
  } finally {
    if (timer !== null) clearTimeout(timer);
    detach();
  }
}

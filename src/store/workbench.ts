"use client";

import { useMemo } from "react";
import { create } from "zustand";
import type { ActiveFilters } from "@/lib/db/query";
import { DEFAULT_FILTERS } from "@/lib/db/query";
import type { SampleId, TabKey } from "@/lib/db/types";
import { exportSqliteBinary, exportTableCsv } from "@/lib/export";
import { buildFallbackProgram } from "@/lib/openui/fallback";
import { parseOpenUiProgram } from "@/lib/openui/schema";
import { streamWorkbenchProgram } from "@/lib/openui/stream";
import { clearSqlRepairAttempts } from "@/hooks/useLocalSql";
import { getSqliteClient } from "@/lib/sqlite/client";
import { quoteIdent } from "@/lib/sqlite/introspect";
import { loadDroppedFile, loadSampleDatabase } from "@/lib/sqlite/loader";
import {
  clearPersistedSession,
  loadPersistedMeta,
  loadPersistedSession,
  savePersistedMeta,
  savePersistedSession,
  type PersistedChangeRecord,
  type PersistedSessionMeta,
  type SourceKind,
} from "@/lib/sqlite/persistence";
import type { WorkerSchemaSummary } from "@/lib/sqlite/types";
import {
  buildWorkbenchFromSchema,
  getSampleWorkbenchSpec,
  matchSampleSpec,
} from "@/lib/sqlite/workbench-spec";
import type { SqlMutationSpec, WorkbenchSpec } from "@/lib/sqlite/workbench-spec";

export interface ChangeRecord {
  id: string;
  sourceId: string;
  kind: "mutation" | "cell";
  label: string;
  detail: string;
  sql: string;
  table: string;
  affectedRows: number;
  status: "applied" | "undone";
  snapshot?: Uint8Array;
}

export interface DrawerTarget {
  widgetId: string;
  title: string;
  sql: string;
  table: string;
  /** True for chart widgets so SqlDrawer primary CTA shows "Save to chart", else "Save SQL". */
  isChart?: boolean;
}

export type Screen = "landing" | "workbench";

export type WorkerStatus = "idle" | "loading" | "ready" | "error";

export type OpenUiStatus = "idle" | "streaming" | "ready" | "fallback" | "error";

export type HydrationStatus = "idle" | "checking" | "restoring" | "done";

export interface PersistedSessionSummary {
  sessionKey: string;
  fileLabel: string;
  sampleId: SampleId | null;
  tableCount: number;
  rowCount: number;
  dirtyCount: number;
  savedAt: number;
}

/** What the landing screen can offer: a live session to return to, or a saved one to replay. */
export interface ResumableSession {
  fileLabel: string;
  tableCount: number;
  rowCount: number;
  dirtyCount: number;
  isLive: boolean;
}

export interface WorkbenchState {
  screen: Screen;
  /** Identifies the live database; a persisted session is only resumable for the same key. */
  sessionKey: string | null;
  openingFile: boolean;
  dropError: string | null;
  hydrationStatus: HydrationStatus;
  persistedSummary: PersistedSessionSummary | null;
  sampleId: SampleId | null;
  /** How this database was opened, so the topbar offers the export that matches it. */
  sourceKind: SourceKind | null;
  fileLabel: string | null;
  workbenchSpec: WorkbenchSpec | null;
  workerSchema: WorkerSchemaSummary | null;
  workerStatus: WorkerStatus;
  workerError: string | null;
  loadMs: number | null;
  baseSnapshot: Uint8Array | null;
  dbRevision: number;
  changes: ChangeRecord[];
  tab: TabKey;
  filters: ActiveFilters;
  activeTable: string;
  drawer: DrawerTarget | null;
  lastDrawer: DrawerTarget | null;
  savedSql: Record<string, string>;
  mutating: boolean;
  openUiProgram: string | null;
  openUiStatus: OpenUiStatus;
  openUiProvider: string | null;
  openUiErrors: string[];
  /** Bumped by every database load so one session's repair budget never leaks into the next. */
  dbSessionId: number;
  reshaping: boolean;
  reshapeError: string | null;
  lastInstruction: string | null;
  setScreen: (screen: Screen) => void;
  clearDropError: () => void;
  load: (id: SampleId) => void;
  loadFile: (file: File) => Promise<boolean>;
  checkPersistedSession: () => Promise<PersistedSessionSummary | null>;
  resumeSession: () => Promise<boolean>;
  closeSession: () => void;
  generateFromIntent: (instruction: string, options?: { targetTab?: TabKey }) => Promise<boolean>;
  resetToIntent: () => void;
  regenerateWorkbench: (instruction?: string) => Promise<void>;
  runActionCommand: (instruction: string) => Promise<boolean>;
  cancelReshape: () => void;
  clearReshapeError: () => void;
  setOpenUiErrors: (errors: string[]) => void;
  applyMutation: (spec: SqlMutationSpec) => Promise<void>;
  editCell: (table: string, rowId: number, column: string, value: string | number | null) => Promise<void>;
  undoChange: (id: string) => Promise<void>;
  restoreChange: (id: string) => Promise<void>;
  undoLatest: () => Promise<boolean>;
  discardAll: () => Promise<void>;
  exportActiveDb: () => Promise<boolean>;
  exportActiveCsv: () => Promise<boolean>;
  /** Leaves the workbench without touching the loaded database or its changes. */
  goHome: () => void;
  setTab: (tab: TabKey) => void;
  setFilter: (patch: Partial<ActiveFilters>) => void;
  toggleDimension: (value: string, meta?: { param?: string | null; label?: string | null }) => void;
  setQuery: (query: string) => void;
  resetFilters: () => void;
  setActiveTable: (table: string) => void;
  openDrawer: (target: DrawerTarget) => void;
  closeDrawer: () => void;
  saveWidgetSql: (widgetId: string, sql: string) => void;
  setWidgetSql: (widgetId: string, sql: string) => void;
  clearWorkerError: () => void;
}

/** Monotonic guard so a fast second load never applies a stale worker result. */
let activeLoadSeq = 0;

/** Worker calls run one at a time so rapid clicks replay in the order they were made. */
let opQueue: Promise<void> = Promise.resolve();

/** Number of queued or running mutations; `mutating` mirrors whether it is above zero. */
let inFlight = 0;

/** Per-session counter so two edits in the same millisecond still get unique ids. */
let cellSequence = 0;

/** Bumped on every generation request so late chunks from a cancelled stream are ignored. */
let activeStreamSeq = 0;

let activeStreamController: AbortController | null = null;

/** Aborts the in-flight workbench generation, if any, and invalidates its handlers. */
function cancelStream(): void {
  activeStreamSeq += 1;
  const controller = activeStreamController;
  activeStreamController = null;
  controller?.abort();
}

const META_SAVE_DELAY_MS = 200;

/** Pending debounced metadata write; cancelled whenever the database or session changes. */
let metaSaveTimer: ReturnType<typeof setTimeout> | null = null;

function cancelPendingMetaSave(): void {
  if (metaSaveTimer === null) return;
  clearTimeout(metaSaveTimer);
  metaSaveTimer = null;
}

/** Bumped per `loadFile` call so a superseded open discards its own worker result. */
let fileLoadToken = 0;

/** Shared while a resume runs so a double click can never replay the changes twice. */
let resumePromise: Promise<boolean> | null = null;

function newSessionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function summaryFromMeta(meta: PersistedSessionMeta): PersistedSessionSummary {
  return {
    sessionKey: meta.sessionKey,
    fileLabel: meta.fileLabel,
    sampleId: meta.sampleId,
    tableCount: meta.tableCount,
    rowCount: meta.rowCount,
    dirtyCount: meta.changes.filter((change) => change.status === "applied").length,
    savedAt: meta.savedAt,
  };
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return fallback;
}

/** Appends work to the queue and keeps the queue alive whatever the task does. */
function serial(task: () => Promise<void>): Promise<void> {
  const run = opQueue.then(task, task);
  opQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${value.replace(/'/g, "''")}'`;
}

/** The spec's own file name, when it carries one, so the session bar can label the database. */
function specFileLabel(spec: WorkbenchSpec | null): string | null {
  if (spec === null) return null;
  const file = "file" in spec && typeof spec.file === "string" ? spec.file : "";
  return file.trim() === "" ? null : file;
}

function defaultTableFor(spec: WorkbenchSpec | null, schema: WorkerSchemaSummary | null): string {
  const fromSpec = spec?.explorer?.defaultTable;
  if (typeof fromSpec === "string" && fromSpec.trim() !== "") return fromSpec;
  return schema?.tables[0]?.name ?? "";
}

/** Every session starts completely unfiltered; nothing is pre-selected for the user. */
function initialFilters(): ActiveFilters {
  return {
    ...DEFAULT_FILTERS,
    dimension: null,
    dimensionParam: null,
    dimensionLabel: null,
    status: "",
    range: "all",
    query: "",
  };
}

/** Picks the tab an Action Bar command is really about, so the reshaped views are already open. */
/** Only a prompt that opens with a cleanup verb sends the Intent Canvas to the Cleanup tab. */
const CLEANUP_INTENT_RE = /^\s*(audit|clean|cleanup|dedup|fix|remove|delete|find duplicates|scan)/i;
const CLEANUP_COMMAND_RE = /\b(?:dedup|duplicate|orphan|normaliz|clean|cleanup|missing|null|trim|fix|delete|remove)\w*\b/i;
const SCHEMA_COMMAND_RE = /\b(?:schema|relat|foreign key|ddl)\w*\b/i;
const EXPLORER_COMMAND_RE = /\b(?:edit|cell|browse|explore|row)\w*\b/i;

function reshapeTab(instruction: string): TabKey {
  if (CLEANUP_COMMAND_RE.test(instruction)) return "cleanup";
  if (SCHEMA_COMMAND_RE.test(instruction)) return "schema";
  if (EXPLORER_COMMAND_RE.test(instruction)) return "explorer";
  return "overview";
}

/** A program is only worth showing when it parses into a complete `Workspace` root with no errors. */
function isRenderableProgram(source: string): boolean {
  if (source.trim() === "") return false;
  try {
    const result = parseOpenUiProgram(source);
    return (
      result.root?.typeName === "Workspace" &&
      result.meta.errors.length === 0 &&
      !result.meta.incomplete
    );
  } catch {
    return false;
  }
}

function programErrors(source: string): string[] {
  if (source.trim() === "") return [];
  try {
    return parseOpenUiProgram(source).meta.errors.map((error) => error.message);
  } catch (error) {
    return [errorMessage(error, "The streamed workbench could not be parsed.")];
  }
}

/** Keeps a working local layout on screen when generation fails; `error` only when there is none. */
function localFallbackState(fallbackProgram: string, errors: string[]) {
  const usable = fallbackProgram.trim() !== "";
  return {
    openUiProgram: usable ? fallbackProgram : null,
    openUiStatus: (usable ? "fallback" : "error") as OpenUiStatus,
    openUiProvider: usable ? "fallback" : null,
    openUiErrors: errors,
  };
}

/**
 * Opens a freshly loaded database straight into a working dashboard. The deterministic fallback
 * program is cheap enough to build synchronously, so the first paint is already interactive.
 */
function initialLocalProgram(spec: WorkbenchSpec): {
  openUiProgram: string | null;
  openUiStatus: OpenUiStatus;
  openUiProvider: string | null;
} {
  const idle = { openUiProgram: null, openUiStatus: "idle" as OpenUiStatus, openUiProvider: null };
  // A database with no tables has nothing to lay out; the Intent Canvas explains that better.
  if (spec.primaryTable.trim() === "") return idle;
  try {
    const program = buildFallbackProgram(spec);
    if (!isRenderableProgram(program)) return idle;
    return { openUiProgram: program, openUiStatus: "ready", openUiProvider: "local" };
  } catch {
    return idle;
  }
}

function emptyState() {
  return {
    screen: "landing" as Screen,
    sessionKey: null as string | null,
    openingFile: false,
    dropError: null as string | null,
    hydrationStatus: "idle" as HydrationStatus,
    persistedSummary: null as PersistedSessionSummary | null,
    sampleId: null as SampleId | null,
    sourceKind: null as SourceKind | null,
    fileLabel: null as string | null,
    workbenchSpec: null as WorkbenchSpec | null,
    workerSchema: null as WorkerSchemaSummary | null,
    workerStatus: "idle" as WorkerStatus,
    workerError: null as string | null,
    loadMs: null as number | null,
    baseSnapshot: null as Uint8Array | null,
    dbRevision: 0,
    changes: [] as ChangeRecord[],
    tab: "overview" as TabKey,
    filters: initialFilters(),
    activeTable: "",
    drawer: null as DrawerTarget | null,
    lastDrawer: null as DrawerTarget | null,
    savedSql: {} as Record<string, string>,
    mutating: false,
    openUiProgram: null as string | null,
    openUiStatus: "idle" as OpenUiStatus,
    openUiProvider: null as string | null,
    openUiErrors: [] as string[],
    dbSessionId: 0,
    reshaping: false,
    reshapeError: null as string | null,
    lastInstruction: null as string | null,
  };
}

export const useWorkbench = create<WorkbenchState>()((set, get) => {
  function begin(): void {
    inFlight += 1;
    if (inFlight === 1) set({ mutating: true });
  }

  function end(): void {
    inFlight = Math.max(0, inFlight - 1);
    if (inFlight === 0) set({ mutating: false });
  }

  /**
   * Rebuilds the worker database from `baseSnapshot` and replays every change that ends up
   * applied, in the order the user made them. Snapshots recorded during the replay are the
   * pre-change state of each step, so undoing the latest change stays a single restore.
   */
  async function replayChanges(nextChanges: ChangeRecord[], seq: number): Promise<void> {
    const base = get().baseSnapshot;
    if (base === null) throw new Error("No base snapshot is available for this database.");
    const client = getSqliteClient();
    if (seq !== activeLoadSeq) return;

    const restored = await client.restoreSnapshot(base);
    let schemaSummary = restored.schemaSummary;

    const replayed: ChangeRecord[] = [];
    for (const change of nextChanges) {
      if (change.status !== "applied") {
        replayed.push(change);
        continue;
      }
      // A replacement database may have been opened while this replay was queued.
      if (seq !== activeLoadSeq) return;
      const applied = await client.applyMutation(change.sql);
      schemaSummary = applied.schemaSummary;
      replayed.push({
        ...change,
        affectedRows: applied.affectedRows,
        snapshot: applied.snapshot,
      });
    }

    if (seq !== activeLoadSeq) return;
    set({
      changes: replayed,
      workerSchema: schemaSummary,
      dbRevision: get().dbRevision + 1,
      workerError: null,
    });
  }

  async function settleChange(id: string, status: "applied" | "undone"): Promise<void> {
    if (get().workerStatus !== "ready") return;
    const seq = activeLoadSeq;

    begin();
    try {
      await serial(async () => {
        if (seq !== activeLoadSeq) return;
        const state = get();
        const target = state.changes.find((change) => change.id === id);
        if (target === undefined || target.status === status) return;

        const nextChanges = state.changes.map((change) =>
          change.id === id ? { ...change, status } : change,
        );

        const position = nextChanges.findIndex((change) => change.id === id);
        const hasAppliedAfter = nextChanges
          .slice(position + 1)
          .some((change) => change.status === "applied");
        const snapshot = target.snapshot;

        if (status === "undone" && !hasAppliedAfter && snapshot !== undefined) {
          const restored = await getSqliteClient().restoreSnapshot(snapshot);
          if (seq !== activeLoadSeq) return;
          set({
            changes: nextChanges,
            workerSchema: restored.schemaSummary,
            dbRevision: get().dbRevision + 1,
            workerError: null,
          });
          persistCurrentMeta(true);
          return;
        }

        await replayChanges(nextChanges, seq);
        persistCurrentMeta(true);
      });
    } catch (error) {
      if (seq === activeLoadSeq) {
        set({ workerError: errorMessage(error, "The change could not be rolled back.") });
      }
    } finally {
      end();
    }
  }

  /** Everything a reload needs to rebuild this exact session, or null when there is nothing to save. */
  function buildMeta(): PersistedSessionMeta | null {
    const state = get();
    if (state.workerStatus !== "ready" || state.sessionKey === null) return null;
    const schema = state.workerSchema;
    if (schema === null) return null;
    // A half-streamed program must never become the saved layout.
    if (state.openUiStatus === "streaming") return null;

    const status: PersistedSessionMeta["openUiStatus"] =
      state.openUiStatus === "ready" ? "ready" : state.openUiStatus === "fallback" ? "fallback" : "idle";
    const program = status === "idle" ? null : state.openUiProgram;
    const fileLabel = state.fileLabel ?? state.workbenchSpec?.file ?? "database.sqlite";
    const changes: PersistedChangeRecord[] = state.changes.map((change) => ({
      id: change.id,
      sourceId: change.sourceId,
      kind: change.kind,
      label: change.label,
      detail: change.detail,
      sql: change.sql,
      table: change.table,
      affectedRows: change.affectedRows,
      status: change.status,
    }));

    return {
      version: 1,
      sessionKey: state.sessionKey,
      savedAt: Date.now(),
      fileLabel,
      sourceKind:
        state.sourceKind ??
        (state.sampleId !== null ? "sample" : /\.csv$/i.test(fileLabel) ? "csv" : "sqlite"),
      sampleId: state.sampleId,
      tableCount: schema.tables.length,
      rowCount: schema.totalRows,
      tab: state.tab,
      filters: { ...state.filters },
      activeTable: state.activeTable,
      savedSql: { ...state.savedSql },
      changes,
      openUiProgram: program,
      openUiStatus: status,
      openUiProvider: program === null ? null : state.openUiProvider,
      lastInstruction: state.lastInstruction,
    };
  }

  /** Keeps `persistedSummary` honest without re-rendering the resume card on every keystroke. */
  function applySummary(summary: PersistedSessionSummary): void {
    const current = get().persistedSummary;
    if (
      current !== null &&
      current.sessionKey === summary.sessionKey &&
      current.fileLabel === summary.fileLabel &&
      current.sampleId === summary.sampleId &&
      current.tableCount === summary.tableCount &&
      current.rowCount === summary.rowCount &&
      current.dirtyCount === summary.dirtyCount
    ) {
      return;
    }
    set({ persistedSummary: summary });
  }

  function persistCurrentMeta(immediate: boolean): void {
    const meta = buildMeta();
    if (meta === null) return;
    cancelPendingMetaSave();
    if (immediate) {
      applySummary(summaryFromMeta(meta));
      void savePersistedMeta(meta);
      return;
    }
    metaSaveTimer = setTimeout(() => {
      metaSaveTimer = null;
      applySummary(summaryFromMeta(meta));
      void savePersistedMeta(meta);
    }, META_SAVE_DELAY_MS);
  }

  /** Reopens the saved database, replays its applied changes, and puts the workbench back as it was. */
  async function restoreSession(): Promise<boolean> {
    const seq = activeLoadSeq;
    cancelPendingMetaSave();
    set({ hydrationStatus: "restoring", workerError: null, dropError: null, openingFile: false });

    try {
      const saved = await loadPersistedSession();
      if (saved === null || seq !== activeLoadSeq) {
        if (seq === activeLoadSeq) set({ hydrationStatus: "done", persistedSummary: null });
        return false;
      }

      const { meta, baseBytes } = saved;
      const client = getSqliteClient();
      const opened = await client.openDb(baseBytes);
      if (seq !== activeLoadSeq) return false;
      let schemaSummary = opened.schemaSummary;

      const replayed: ChangeRecord[] = [];
      for (const change of meta.changes) {
        if (seq !== activeLoadSeq) return false;
        if (change.status !== "applied") {
          replayed.push({ ...change, snapshot: undefined });
          continue;
        }
        const applied = await client.applyMutation(change.sql);
        schemaSummary = applied.schemaSummary;
        replayed.push({ ...change, affectedRows: applied.affectedRows, snapshot: applied.snapshot });
      }
      if (seq !== activeLoadSeq) return false;

      cancelStream();
      clearSqlRepairAttempts();

      const workbenchSpec =
        meta.sampleId !== null
          ? { ...getSampleWorkbenchSpec(meta.sampleId), file: meta.fileLabel }
          : buildWorkbenchFromSchema(schemaSummary, meta.fileLabel);
      const activeTable = schemaSummary.tables.some((table) => table.name === meta.activeTable)
        ? meta.activeTable
        : defaultTableFor(workbenchSpec, schemaSummary);

      set({
        screen: "workbench",
        sessionKey: meta.sessionKey,
        openingFile: false,
        dropError: null,
        hydrationStatus: "done",
        persistedSummary: summaryFromMeta(meta),
        sampleId: meta.sampleId,
        sourceKind: meta.sourceKind,
        fileLabel: meta.fileLabel,
        workbenchSpec,
        workerSchema: schemaSummary,
        workerStatus: "ready",
        workerError: null,
        loadMs: null,
        baseSnapshot: baseBytes,
        changes: replayed,
        tab: meta.tab,
        filters: meta.filters,
        activeTable,
        drawer: null,
        lastDrawer: null,
        savedSql: meta.savedSql,
        openUiProgram: meta.openUiProgram,
        openUiStatus: meta.openUiStatus,
        openUiProvider: meta.openUiProvider,
        openUiErrors: [],
        reshaping: false,
        reshapeError: null,
        lastInstruction: meta.lastInstruction,
        dbRevision: get().dbRevision + 1,
        dbSessionId: get().dbSessionId + 1,
      });
      return true;
    } catch {
      if (seq === activeLoadSeq) {
        void clearPersistedSession();
        set({
          hydrationStatus: "done",
          persistedSummary: null,
          workerStatus: "idle",
          workerError: null,
        });
      }
      return false;
    }
  }

  return {
    ...emptyState(),

    load: (id) => {
      cancelPendingMetaSave();
      const seq = (activeLoadSeq += 1);
      cancelStream();
      clearSqlRepairAttempts();
      const spec = getSampleWorkbenchSpec(id);

      set({
        screen: "workbench",
        sessionKey: newSessionKey(),
        openingFile: false,
        dropError: null,
        hydrationStatus: "done",
        persistedSummary: null,
        sampleId: id,
        sourceKind: "sample",
        fileLabel: specFileLabel(spec),
        workbenchSpec: spec,
        changes: [],
        tab: "overview",
        filters: initialFilters(),
        activeTable: defaultTableFor(spec, null),
        workerStatus: "loading",
        workerSchema: null,
        baseSnapshot: null,
        workerError: null,
        loadMs: null,
        drawer: null,
        lastDrawer: null,
        savedSql: {},
        openUiProgram: null,
        openUiStatus: "idle",
        openUiProvider: null,
        openUiErrors: [],
        dbSessionId: get().dbSessionId + 1,
        reshaping: false,
        reshapeError: null,
        lastInstruction: null,
      });

      void loadSampleDatabase(id)
        .then(async (result) => {
          const baseSnapshot = await getSqliteClient().exportDb();
          if (seq !== activeLoadSeq) return;
          const schema = result.schemaSummary;
          set({
            workerStatus: "ready",
            workerSchema: schema,
            baseSnapshot,
            loadMs: result.loadMs,
            workerError: null,
            dbRevision: get().dbRevision + 1,
            fileLabel: get().fileLabel ?? result.fileName,
            activeTable: get().activeTable || defaultTableFor(spec, schema),
            ...initialLocalProgram(spec),
          });
          const meta = buildMeta();
          if (meta === null) return;
          applySummary(summaryFromMeta(meta));
          void savePersistedSession(baseSnapshot, meta);
        })
        .catch((error: unknown) => {
          if (seq !== activeLoadSeq) return;
          set({
            workerStatus: "error",
            workerError: errorMessage(error, "This database could not be opened."),
            workerSchema: null,
            baseSnapshot: null,
            loadMs: null,
          });
        });
    },

    /** Opens a dropped file without discarding the current session until the worker accepts it. */
    loadFile: async (file) => {
      const token = (fileLoadToken += 1);
      const seq = activeLoadSeq;
      set({ openingFile: true, dropError: null });

      try {
        const result = await loadDroppedFile(file);
        const baseSnapshot = await getSqliteClient().exportDb();
        if (token !== fileLoadToken || seq !== activeLoadSeq) return false;

        cancelPendingMetaSave();
        activeLoadSeq += 1;
        cancelStream();
        clearSqlRepairAttempts();

        const matched = result.kind === "sqlite" ? matchSampleSpec(result.schemaSummary) : null;
        const spec =
          matched === null
            ? buildWorkbenchFromSchema(result.schemaSummary, file.name)
            : { ...getSampleWorkbenchSpec(matched), file: file.name };

        set({
          screen: "workbench",
          sessionKey: newSessionKey(),
          openingFile: false,
          dropError: null,
          hydrationStatus: "done",
          persistedSummary: null,
          sampleId: matched,
          sourceKind: result.kind,
          fileLabel: file.name,
          workbenchSpec: spec,
          workerSchema: result.schemaSummary,
          baseSnapshot,
          workerStatus: "ready",
          loadMs: result.loadMs,
          changes: [],
          tab: "overview",
          filters: initialFilters(),
          activeTable: defaultTableFor(spec, result.schemaSummary),
          drawer: null,
          lastDrawer: null,
          savedSql: {},
          workerError: null,
          dbRevision: get().dbRevision + 1,
          dbSessionId: get().dbSessionId + 1,
          ...initialLocalProgram(spec),
          openUiErrors: [],
          reshaping: false,
          reshapeError: null,
          lastInstruction: null,
        });

        const meta = buildMeta();
        if (meta !== null) {
          applySummary(summaryFromMeta(meta));
          void savePersistedSession(baseSnapshot, meta);
        }
        return true;
      } catch (error) {
        // A newer open superseded this one; it owns `openingFile` and `dropError` now.
        if (token !== fileLoadToken || seq !== activeLoadSeq) return false;
        set({
          openingFile: false,
          dropError: errorMessage(error, "This file could not be opened."),
        });
        return false;
      }
    },

    checkPersistedSession: async () => {
      const state = get();
      if (state.workerStatus === "ready" || state.hydrationStatus !== "idle") {
        return state.persistedSummary;
      }
      const seq = activeLoadSeq;
      set({ hydrationStatus: "checking" });

      const meta = await loadPersistedMeta();
      if (seq !== activeLoadSeq) return get().persistedSummary;
      if (meta === null) {
        set({ hydrationStatus: "done", persistedSummary: null });
        return null;
      }
      const summary = summaryFromMeta(meta);
      set({ hydrationStatus: "done", persistedSummary: summary });
      return summary;
    },

    resumeSession: async () => {
      if (get().workerStatus === "ready") {
        set({ screen: "workbench" });
        return true;
      }
      if (resumePromise !== null) return resumePromise;
      resumePromise = restoreSession();
      try {
        return await resumePromise;
      } finally {
        resumePromise = null;
      }
    },

    closeSession: () => {
      cancelPendingMetaSave();
      activeLoadSeq += 1;
      cancelStream();
      clearSqlRepairAttempts();
      getSqliteClient().reset();
      set({
        ...emptyState(),
        mutating: inFlight > 0,
        dbSessionId: get().dbSessionId + 1,
        hydrationStatus: "done",
        persistedSummary: null,
      });
      void clearPersistedSession();
    },

    setScreen: (screen) => set({ screen }),

    clearDropError: () => set({ dropError: null }),

    applyMutation: async (spec) => {
      const state = get();
      if (state.workerStatus !== "ready" || state.mutating) return;

      const existing = state.changes.find((change) => change.id === spec.id);
      if (existing !== undefined) {
        if (existing.status === "applied") return;
        await get().restoreChange(spec.id);
        return;
      }

      const seq = activeLoadSeq;
      begin();
      try {
        await serial(async () => {
          if (seq !== activeLoadSeq) return;
          const applied = await getSqliteClient().applyMutation(spec.sql);
          if (seq !== activeLoadSeq) return;
          const change: ChangeRecord = {
            id: spec.id,
            sourceId: spec.id,
            kind: "mutation",
            label: spec.title,
            detail: `${applied.affectedRows} rows`,
            sql: spec.sql,
            table: spec.table,
            affectedRows: applied.affectedRows,
            status: "applied",
            snapshot: applied.snapshot,
          };
          set({
            changes: [...get().changes, change],
            workerSchema: applied.schemaSummary,
            dbRevision: get().dbRevision + 1,
            workerError: null,
          });
          persistCurrentMeta(true);
        });
      } catch (error) {
        if (seq === activeLoadSeq) {
          set({ workerError: errorMessage(error, "The change could not be applied.") });
        }
      } finally {
        end();
      }
    },

    editCell: async (table, rowId, column, value) => {
      if (get().workerStatus !== "ready") return;
      const row = Math.trunc(rowId);
      if (!Number.isFinite(row)) return;

      const sql = `UPDATE ${quoteIdent(table)} SET ${quoteIdent(column)} = ${sqlLiteral(value)} WHERE rowid = ${row};`;
      const id = `cell:${table}:${row}:${column}:${Date.now()}:${(cellSequence += 1)}`;
      const seq = activeLoadSeq;

      begin();
      try {
        await serial(async () => {
          if (seq !== activeLoadSeq) return;
          const applied = await getSqliteClient().applyMutation(sql);
          if (seq !== activeLoadSeq) return;
          const change: ChangeRecord = {
            id,
            sourceId: id,
            kind: "cell",
            label: `Edited ${column}`,
            detail: `${table} row ${row}`,
            sql,
            table,
            affectedRows: applied.affectedRows,
            status: "applied",
            snapshot: applied.snapshot,
          };
          set({
            changes: [...get().changes, change],
            workerSchema: applied.schemaSummary,
            dbRevision: get().dbRevision + 1,
            workerError: null,
          });
          persistCurrentMeta(true);
        });
      } catch (error) {
        if (seq === activeLoadSeq) {
          set({ workerError: errorMessage(error, "That cell could not be saved.") });
        }
      } finally {
        end();
      }
    },

    undoChange: async (id) => {
      await settleChange(id, "undone");
    },

    restoreChange: async (id) => {
      await settleChange(id, "applied");
    },

    undoLatest: async () => {
      const latest = [...get().changes].reverse().find((change) => change.status === "applied");
      if (latest === undefined || get().workerStatus !== "ready") return false;
      await settleChange(latest.id, "undone");
      return get().changes.find((change) => change.id === latest.id)?.status === "undone";
    },

    discardAll: async () => {
      const base = get().baseSnapshot;
      if (get().workerStatus !== "ready" || base === null) return;
      const seq = activeLoadSeq;

      begin();
      try {
        await serial(async () => {
          if (seq !== activeLoadSeq) return;
          const restored = await getSqliteClient().restoreSnapshot(base);
          if (seq !== activeLoadSeq) return;
          set({
            changes: [],
            workerSchema: restored.schemaSummary,
            dbRevision: get().dbRevision + 1,
            workerError: null,
          });
          persistCurrentMeta(true);
        });
      } catch (error) {
        if (seq === activeLoadSeq) {
          set({ workerError: errorMessage(error, "The changes could not be discarded.") });
        }
      } finally {
        end();
      }
    },

    exportActiveDb: async () => {
      if (get().workerStatus !== "ready") return false;
      try {
        const bytes = await getSqliteClient().exportDb();
        exportSqliteBinary(bytes, get().fileLabel ?? "database.sqlite");
        return true;
      } catch (error) {
        set({ workerError: errorMessage(error, "The .sqlite file could not be exported.") });
        return false;
      }
    },

    exportActiveCsv: async () => {
      const state = get();
      if (state.workerStatus !== "ready") return false;
      const table =
        state.activeTable || state.workbenchSpec?.primaryTable || state.workerSchema?.tables[0]?.name || "";
      if (table === "") return false;
      try {
        const result = await getSqliteClient().execQuery(`SELECT * FROM ${quoteIdent(table)}`);
        const baseName = (state.fileLabel ?? table).replace(/\.(csv|sqlite3?|db)$/i, "").trim() || table;
        exportTableCsv(baseName, result.columns, result.rows);
        return true;
      } catch (error) {
        set({ workerError: errorMessage(error, "The .csv file could not be exported.") });
        return false;
      }
    },

    /** Builds a brand-new program from a prompt; nothing streams until the user asks for it. */
    generateFromIntent: async (instruction, options) => {
      const state = get();
      if (state.workerStatus !== "ready" || state.workerSchema === null) return false;

      const trimmed = instruction.trim();
      const prompt =
        trimmed === ""
          ? "Build a balanced overview workbench for this database using its primary tables and columns"
          : trimmed;
      const targetTab = options?.targetTab ?? (CLEANUP_INTENT_RE.test(prompt) ? "cleanup" : "overview");
      const spec = state.workbenchSpec;
      const fallbackProgram = spec === null ? "" : buildFallbackProgram(spec);

      cancelStream();
      const controller = new AbortController();
      activeStreamController = controller;
      const generation = activeStreamSeq;
      const session = activeLoadSeq;
      const current = (): boolean => generation === activeStreamSeq && session === activeLoadSeq;

      set({
        tab: targetTab,
        filters: initialFilters(),
        savedSql: {},
        drawer: null,
        openUiProgram: null,
        openUiStatus: "streaming",
        openUiProvider: null,
        openUiErrors: [],
        reshaping: false,
        reshapeError: null,
        lastInstruction: prompt,
      });

      try {
        const streamed = await streamWorkbenchProgram({
          fileName: state.fileLabel ?? spec?.file ?? "database.sqlite",
          schemaSummary: state.workerSchema,
          instruction: prompt,
          signal: controller.signal,
          onChunk: (accumulated) => {
            if (!current() || !accumulated.includes("root = Workspace(")) return;
            set({ openUiProgram: accumulated });
          },
        });
        if (!current()) return false;
        if (isRenderableProgram(streamed.program)) {
          set({
            openUiProgram: streamed.program,
            openUiStatus: "ready",
            openUiProvider: streamed.provider,
            openUiErrors: [],
          });
          clearSqlRepairAttempts();
          persistCurrentMeta(true);
          return true;
        }
        set(localFallbackState(fallbackProgram, programErrors(streamed.program)));
        persistCurrentMeta(true);
        return false;
      } catch (error) {
        if (!current()) return false;
        if (error instanceof Error && error.name === "AbortError") {
          set({ openUiStatus: "idle", openUiProgram: null });
          persistCurrentMeta(true);
          return false;
        }
        set(localFallbackState(fallbackProgram, []));
        persistCurrentMeta(true);
        return false;
      } finally {
        if (activeStreamController === controller) activeStreamController = null;
      }
    },

    /** Clears the generated layout but keeps the open database and its unsaved changes. */
    resetToIntent: () => {
      cancelStream();
      clearSqlRepairAttempts();
      set({
        tab: "overview",
        filters: initialFilters(),
        drawer: null,
        openUiProgram: null,
        openUiStatus: "idle",
        openUiProvider: null,
        openUiErrors: [],
        savedSql: {},
        reshaping: false,
        reshapeError: null,
        lastInstruction: null,
      });
      persistCurrentMeta(true);
    },

    regenerateWorkbench: async (instruction) => {
      const trimmed = instruction?.trim() ?? "";
      if (get().openUiProgram === null) {
        await get().generateFromIntent(trimmed);
        return;
      }
      await get().runActionCommand(trimmed === "" ? "Rebuild this workbench cleanly" : trimmed);
    },

    setOpenUiErrors: (errors) => set({ openUiErrors: errors }),

    runActionCommand: async (instruction) => {
      const trimmed = instruction.trim();
      if (trimmed === "") return false;
      const state = get();
      if (state.workerSchema === null) return false;

      // The previous layout stays on screen for the whole reshape: zero blank flash.
      cancelStream();
      const controller = new AbortController();
      activeStreamController = controller;
      const generation = activeStreamSeq;
      const session = activeLoadSeq;

      set({
        tab: reshapeTab(trimmed),
        reshaping: true,
        reshapeError: null,
        lastInstruction: trimmed,
      });

      try {
        const streamed = await streamWorkbenchProgram({
          fileName:
            state.fileLabel ?? state.workbenchSpec?.file ?? "database.sqlite",
          schemaSummary: state.workerSchema,
          instruction: trimmed,
          currentProgram: state.openUiProgram ?? undefined,
          signal: controller.signal,
        });
        if (generation !== activeStreamSeq || session !== activeLoadSeq) return false;

        if (isRenderableProgram(streamed.program)) {
          set({
            openUiProgram: streamed.program,
            openUiProvider: streamed.provider,
            openUiStatus: "ready",
            openUiErrors: [],
            savedSql: {},
            reshaping: false,
            reshapeError: null,
          });
          clearSqlRepairAttempts();
          persistCurrentMeta(true);
          return true;
        }

        set({
          reshaping: false,
          reshapeError:
            "The updated layout could not be applied. Your current workspace is unchanged.",
        });
        persistCurrentMeta(true);
        return false;
      } catch (error) {
        if (generation !== activeStreamSeq || session !== activeLoadSeq) return false;
        if (error instanceof Error && error.name === "AbortError") {
          set({ reshaping: false });
          return false;
        }
        set({
          reshaping: false,
          reshapeError: errorMessage(error, "The workspace could not be reshaped."),
        });
        persistCurrentMeta(true);
        return false;
      } finally {
        if (activeStreamController === controller) activeStreamController = null;
      }
    },

    cancelReshape: () => {
      if (!get().reshaping) return;
      cancelStream();
      set({ reshaping: false, reshapeError: null });
    },

    clearReshapeError: () => set({ reshapeError: null }),

    /** Leaves the workbench without touching the open database, its layout, or its changes. */
    goHome: () => {
      const state = get();
      const patch: Partial<WorkbenchState> = {
        screen: "landing",
        drawer: null,
        dropError: null,
      };

      let cancelled = false;
      if (state.openUiStatus === "streaming") {
        cancelStream();
        cancelled = true;
        patch.openUiStatus = "idle";
        patch.openUiProgram = null;
        patch.openUiProvider = null;
      }
      if (state.reshaping) {
        if (!cancelled) cancelStream();
        patch.reshaping = false;
        patch.reshapeError = null;
      }
      if (state.workerStatus === "error" && state.workerSchema === null) {
        patch.workerStatus = "idle";
        patch.workerError = null;
      }
      set(patch);
    },

    setTab: (tab) => {
      set({ tab });
      persistCurrentMeta(false);
    },

    setFilter: (patch) => {
      set({ filters: { ...get().filters, ...patch } });
      persistCurrentMeta(false);
    },

    toggleDimension: (value, meta) => {
      const current = get().filters;
      const nextParam = meta?.param !== undefined ? (meta.param ? meta.param.replace(/^:/, "") : null) : current.dimensionParam ?? null;
      const sameSelection =
        current.dimension === value &&
        (meta?.param === undefined || (current.dimensionParam ?? null) === nextParam);
      set({
        filters: {
          ...current,
          dimension: sameSelection ? null : value,
          dimensionParam: sameSelection ? null : nextParam,
          dimensionLabel: sameSelection ? null : (meta?.label ?? current.dimensionLabel ?? null),
        },
      });
      persistCurrentMeta(false);
    },

    setQuery: (query) => {
      set({ filters: { ...get().filters, query } });
      persistCurrentMeta(false);
    },

    resetFilters: () => {
      set({ filters: initialFilters() });
      persistCurrentMeta(false);
    },

    setActiveTable: (table) => {
      set({ activeTable: table });
      persistCurrentMeta(false);
    },

    openDrawer: (target) => {
      const saved = get().savedSql[target.widgetId];
      const resolved = { ...target, sql: saved ?? target.sql };
      set({ drawer: resolved, lastDrawer: resolved });
    },

    closeDrawer: () => set({ drawer: null }),

    saveWidgetSql: (widgetId, sql) => {
      set({ savedSql: { ...get().savedSql, [widgetId]: sql }, drawer: null });
      persistCurrentMeta(false);
    },

    setWidgetSql: (widgetId, sql) => {
      set({ savedSql: { ...get().savedSql, [widgetId]: sql } });
      persistCurrentMeta(false);
    },

    clearWorkerError: () => set({ workerError: null }),
  };
});

export function selectDirtyCount(state: WorkbenchState): number {
  return state.changes.filter((change) => change.status === "applied").length;
}

export function selectLatestChange(state: WorkbenchState): ChangeRecord | null {
  const applied = state.changes.filter((change) => change.status === "applied");
  return applied.length > 0 ? applied[applied.length - 1] : null;
}

export function selectRowCount(state: WorkbenchState): number {
  return state.workerSchema?.totalRows ?? 0;
}

export function selectDimensionValues(state: WorkbenchState): string[] {
  return state.workbenchSpec?.filterSpec.dimension?.values ?? [];
}

export function selectSearchPlaceholder(state: WorkbenchState): string {
  return state.workbenchSpec?.filterSpec.search?.placeholder ?? "Search rows…";
}

/** What the landing screen can offer: a live session to return to, or a saved one to replay. */
export function selectResumableSession(state: WorkbenchState): ResumableSession | null {
  const schema = state.workerSchema;
  if (state.workerStatus === "ready" && schema !== null) {
    return {
      fileLabel: state.fileLabel ?? state.workbenchSpec?.file ?? "database.sqlite",
      tableCount: schema.tables.length,
      rowCount: schema.totalRows,
      dirtyCount: selectDirtyCount(state),
      isLive: true,
    };
  }
  const persisted = state.persistedSummary;
  if (persisted === null) return null;
  return {
    fileLabel: persisted.fileLabel,
    tableCount: persisted.tableCount,
    rowCount: persisted.rowCount,
    dirtyCount: persisted.dirtyCount,
    isLive: false,
  };
}

/**
 * Subscribes to primitives only, then memoises the derived object: a fresh object per render
 * would make the store snapshot unstable and re-render forever.
 */
export function useResumableSession(): ResumableSession | null {
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const workerSchema = useWorkbench((state) => state.workerSchema);
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const dirtyCount = useWorkbench(selectDirtyCount);
  const persistedSummary = useWorkbench((state) => state.persistedSummary);

  return useMemo(() => {
    if (workerStatus === "ready" && workerSchema !== null) {
      return {
        fileLabel: fileLabel ?? "database.sqlite",
        tableCount: workerSchema.tables.length,
        rowCount: workerSchema.totalRows,
        dirtyCount,
        isLive: true,
      };
    }
    if (persistedSummary === null) return null;
    return {
      fileLabel: persistedSummary.fileLabel,
      tableCount: persistedSummary.tableCount,
      rowCount: persistedSummary.rowCount,
      dirtyCount: persistedSummary.dirtyCount,
      isLive: false,
    };
  }, [workerStatus, workerSchema, fileLabel, dirtyCount, persistedSummary]);
}

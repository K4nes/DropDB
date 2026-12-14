"use client";

import { useEffect, useRef, useState } from "react";
import { requestSqlRepair } from "@/lib/openui/stream";
import { getSqliteClient } from "@/lib/sqlite/client";
import type { SqlParams, SqlRow } from "@/lib/sqlite/types";
import { useWorkbench } from "@/store/workbench";

export interface UseLocalSqlOptions {
  enabled?: boolean;
  widgetId?: string;
  widgetTitle?: string;
  widgetKind?: "read" | "mutation";
  selfHeal?: boolean;
}

export interface UseLocalSqlResult {
  data: SqlRow[];
  columns: string[];
  rowCount: number;
  loading: boolean;
  error: string | null;
  elapsedMs: number | null;
  healing: boolean;
  healedFailed: boolean;
  healedSql: string | null;
}

interface QuerySnapshot {
  key: string;
  data: SqlRow[];
  columns: string[];
  rowCount: number;
  error: string | null;
  elapsedMs: number | null;
  healing: boolean;
  healedFailed: boolean;
  healedSql: string | null;
}

const EMPTY_SNAPSHOT: QuerySnapshot = {
  key: "",
  data: [],
  columns: [],
  rowCount: 0,
  error: null,
  elapsedMs: null,
  healing: false,
  healedFailed: false,
  healedSql: null,
};

/** Repair attempts already spent, so one failing statement can never loop the model. */
const attemptedRepairs = new Set<string>();

/** Starts every database session with a clean repair budget. */
export function clearSqlRepairAttempts(): void {
  attemptedRepairs.clear();
}

function attemptKey(sessionId: number, widgetId: string, sql: string): string {
  return `${sessionId}\u0000${widgetId}\u0000${sql.trim()}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Keeps a healed banner only while the widget is still running the healed statement. */
function keepHealed(healed: string | null, sql: string): string | null {
  return healed !== null && healed.trim() === sql.trim() ? healed : null;
}

/** Stable serialization so a fresh params object with the same values reuses the last result. */
function serializeParams(params?: SqlParams): string {
  if (!params) return "";
  const keys = Object.keys(params).sort();
  return JSON.stringify(keys.map((key) => [key, params[key]]));
}

export function useLocalSql(
  sql: string | null | undefined,
  params?: SqlParams,
  options?: UseLocalSqlOptions,
): UseLocalSqlResult {
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const dbRevision = useWorkbench((state) => state.dbRevision);
  const dbSessionId = useWorkbench((state) => state.dbSessionId);
  const openUiStatus = useWorkbench((state) => state.openUiStatus);

  const widgetId = options?.widgetId;
  const widgetTitle = options?.widgetTitle;
  const widgetKind = options?.widgetKind;
  const selfHeal = options?.selfHeal;

  const enabled = options?.enabled !== false;
  const active = enabled && workerStatus === "ready" && typeof sql === "string" && sql.trim() !== "";
  const requestKey = `${dbRevision}\u0000${workerStatus}\u0000${sql ?? ""}\u0000${serializeParams(params)}`;

  const [snapshot, setSnapshot] = useState<QuerySnapshot>(EMPTY_SNAPSHOT);
  const requestRef = useRef(0);
  const lastKeyRef = useRef<string | null>(null);
  const repairRef = useRef<AbortController | null>(null);

  // Unmount only: a pending repair must never outlive its widget.
  useEffect(() => {
    return () => {
      repairRef.current?.abort();
      repairRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!active || typeof sql !== "string") {
      lastKeyRef.current = null;
      requestRef.current += 1;
      repairRef.current?.abort();
      repairRef.current = null;
      return;
    }
    if (lastKeyRef.current === requestKey) return;
    lastKeyRef.current = requestKey;

    repairRef.current?.abort();
    repairRef.current = null;

    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    const startedAt = performance.now();
    // Half-streamed programs carry truncated SQL, so a repair must never start mid-stream.
    const healable =
      selfHeal === true &&
      widgetId !== undefined &&
      widgetId !== "" &&
      openUiStatus !== "streaming";

    getSqliteClient()
      .execQuery(sql, params)
      .then((result) => {
        if (requestRef.current !== requestId) return;
        setSnapshot((previous) => ({
          key: requestKey,
          data: result.rows,
          columns: result.columns,
          rowCount: result.rowCount,
          error: null,
          elapsedMs: Math.round(performance.now() - startedAt),
          healing: false,
          healedFailed: false,
          healedSql: keepHealed(previous.healedSql, sql),
        }));
      })
      .catch((error: unknown) => {
        if (requestRef.current !== requestId) return;
        const message = errorText(error);
        const key = widgetId === undefined ? "" : attemptKey(dbSessionId, widgetId, sql);
        const schema = useWorkbench.getState().workerSchema;
        const eligible =
          healable &&
          useWorkbench.getState().openUiStatus !== "streaming" &&
          key !== "" &&
          schema !== null &&
          !attemptedRepairs.has(key);

        if (!eligible || schema === null || widgetId === undefined) {
          setSnapshot((previous) => ({
            key: requestKey,
            data: [],
            columns: [],
            rowCount: 0,
            error: message,
            elapsedMs: null,
            healing: false,
            healedFailed: key !== "" && attemptedRepairs.has(key),
            healedSql: keepHealed(previous.healedSql, sql),
          }));
          return;
        }

        // Claim the single attempt before any await so no twin request can start one too.
        attemptedRepairs.add(key);
        setSnapshot((previous) => ({
          ...previous,
          key: requestKey,
          healing: true,
          healedFailed: false,
          error: null,
        }));

        const controller = new AbortController();
        repairRef.current = controller;
        const state = useWorkbench.getState();

        requestSqlRepair({
          fileName: state.fileLabel ?? state.workbenchSpec?.file ?? "database.sqlite",
          schemaSummary: schema,
          badSql: sql,
          error: message,
          widgetKind: widgetKind ?? "read",
          widgetTitle,
          signal: controller.signal,
        })
          .then((repaired) => {
            repairRef.current = null;
            if (requestRef.current !== requestId) return;

            const repairedSql = repaired.sql;
            attemptedRepairs.add(attemptKey(dbSessionId, widgetId, repairedSql));

            if (repairedSql.trim() === sql.trim()) {
              setSnapshot((previous) => ({
                ...previous,
                key: requestKey,
                healing: false,
                healedFailed: true,
                error: "The suggested fix repeated the failing query.",
                healedSql: null,
              }));
              return;
            }

            setSnapshot((previous) => ({
              ...previous,
              key: requestKey,
              healing: false,
              healedFailed: false,
              error: null,
              healedSql: repairedSql,
            }));
            useWorkbench.getState().setWidgetSql(widgetId, repairedSql);
          })
          .catch((repairError: unknown) => {
            repairRef.current = null;
            if (requestRef.current !== requestId) return;
            if (isAbortError(repairError)) return;
            setSnapshot((previous) => ({
              ...previous,
              key: requestKey,
              healing: false,
              healedFailed: true,
              error: message,
              healedSql: keepHealed(previous.healedSql, sql),
            }));
          });
      });
  }, [active, requestKey, sql, params, dbSessionId, widgetId, widgetTitle, widgetKind, selfHeal, openUiStatus]);

  const loading = active && snapshot.key !== requestKey;
  const settled = active && !loading;

  return {
    data: snapshot.data,
    columns: snapshot.columns,
    rowCount: snapshot.rowCount,
    loading,
    error: loading ? null : snapshot.error,
    elapsedMs: snapshot.elapsedMs,
    healing: settled && snapshot.healing,
    healedFailed: settled && snapshot.healedFailed,
    healedSql: snapshot.healedSql,
  };
}

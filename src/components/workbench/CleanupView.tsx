"use client";

import { useEffect, useState } from "react";
import { MutationCard } from "@/components/openui/MutationCard";
import { CleanupEmptyPanel } from "@/components/openui/registry";
import { SessionBar } from "@/components/openui/SessionBar";
import { getSqliteClient } from "@/lib/sqlite/client";
import type { DryRunResult } from "@/lib/sqlite/types";
import type { SqlMutationSpec } from "@/lib/sqlite/workbench-spec";
import { useWorkbench } from "@/store/workbench";

interface DryRunSnapshot {
  key: string;
  result: DryRunResult | null;
  error: string | null;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "The preview could not be prepared.";
}

function LiveMutationCard({ spec }: { spec: SqlMutationSpec }) {
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const dbRevision = useWorkbench((state) => state.dbRevision);
  const mutating = useWorkbench((state) => state.mutating);
  const changes = useWorkbench((state) => state.changes);
  const applyMutation = useWorkbench((state) => state.applyMutation);
  const undoChange = useWorkbench((state) => state.undoChange);
  const openDrawer = useWorkbench((state) => state.openDrawer);

  const applied = changes.find((change) => change.id === spec.id && change.status === "applied");
  const requestKey = `${spec.id}\u0000${spec.sql}\u0000${spec.previewSql ?? ""}\u0000${workerStatus}\u0000${dbRevision}`;
  const [snapshot, setSnapshot] = useState<DryRunSnapshot | null>(null);

  useEffect(() => {
    if (applied !== undefined || workerStatus !== "ready") return;
    let cancelled = false;

    getSqliteClient()
      .dryRunMutation(spec.sql, spec.table, spec.previewSql)
      .then((result) => {
        if (!cancelled) setSnapshot({ key: requestKey, result, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSnapshot({ key: requestKey, result: null, error: messageOf(error) });
      });

    return () => {
      cancelled = true;
    };
  }, [applied, requestKey, spec.previewSql, spec.sql, spec.table, workerStatus]);

  const current = snapshot?.key === requestKey ? snapshot : null;
  const dryRun = applied !== undefined ? null : (current?.result ?? null);
  const dryRunError = applied !== undefined ? null : (current?.error ?? null);

  return (
    <MutationCard
      spec={spec}
      dryRun={dryRun}
      dryRunError={dryRunError}
      applied={applied !== undefined}
      appliedDetail={applied?.detail}
      mutating={mutating}
      onApply={() => void applyMutation(spec)}
      onUndo={() => void undoChange(spec.id)}
      onViewSql={() =>
        openDrawer({
          widgetId: `mutation-${spec.id}`,
          title: spec.title,
          sql: spec.sql,
          table: spec.table,
          isChart: false,
        })
      }
    />
  );
}

export function CleanupView() {
  const spec = useWorkbench((state) => state.workbenchSpec);
  const mutations = spec?.mutations ?? [];

  return (
    <div className="space-y-6">
      <SessionBar />

      {mutations.length === 0 ? (
        <CleanupEmptyPanel />
      ) : (
        <div className="space-y-6">
          {mutations.map((mutation) => (
            <LiveMutationCard key={mutation.id} spec={mutation} />
          ))}
        </div>
      )}
    </div>
  );
}

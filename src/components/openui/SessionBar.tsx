"use client";

import { useId, useState } from "react";
import { ChevronDown, FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, fmtNumber } from "@/lib/format";
import {
  selectDirtyCount,
  selectLatestChange,
  selectRowCount,
  useWorkbench,
} from "@/store/workbench";

export function SessionBar() {
  const [open, setOpen] = useState(false);
  const changes = useWorkbench((state) => state.changes);
  const mutating = useWorkbench((state) => state.mutating);
  const dirty = useWorkbench(selectDirtyCount);
  const rows = useWorkbench(selectRowCount);
  const latest = useWorkbench(selectLatestChange);
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const undoLatest = useWorkbench((state) => state.undoLatest);
  const discardAll = useWorkbench((state) => state.discardAll);
  const undoChange = useWorkbench((state) => state.undoChange);
  const restoreChange = useWorkbench((state) => state.restoreChange);

  const ordered = [...changes].reverse();
  const historyId = useId();

  return (
    <section
      aria-label="Session"
      className="panel overflow-hidden rounded-panel"
    >
      <div className="flex min-h-11 h-auto flex-wrap items-center gap-x-3 gap-y-2 px-3 py-1.5">
        <span
          className={cn(
            "type-compact",
            dirty > 0 ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]",
          )}
        >
          {dirty === 0
            ? "No unsaved changes"
            : `${dirty} unsaved ${dirty === 1 ? "change" : "changes"}`}
        </span>
        <span className="vsep" aria-hidden />
        <span className="num font-mono type-micro text-[var(--text-secondary)]">
          {fmtNumber(rows)} rows
        </span>
        {latest ? (
          <>
            <span className="vsep" aria-hidden />
            <span className="min-w-0 truncate type-compact text-[var(--text-muted)]" title={latest.label}>
              Latest: <span className="text-[var(--text-secondary)]">{latest.label}</span>
            </span>
          </>
        ) : null}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            tone="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={historyId}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Hide history" : "History"}
            <ChevronDown
              size={11}
              strokeWidth={2.2}
              aria-hidden
              className={cn("transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
            />
          </Button>
          <Button tone="secondary" size="sm" onClick={() => void undoLatest()} disabled={dirty === 0 || mutating}>
            Undo latest
          </Button>
          <Button
            tone="ghost"
            size="sm"
            onClick={() => void discardAll()}
            disabled={dirty === 0 || mutating}
            className="text-[var(--danger)] hover:text-[var(--danger)]"
          >
            Discard all
          </Button>
        </div>
      </div>

      <div className="history-grid" data-open={open}>
        <div data-history-body id={historyId} inert={!open}>
          <div className="border-t border-[var(--border-hairline)] px-3 py-2.5">
            {ordered.length === 0 ? (
              <p className="px-1.5 py-2 type-compact text-[var(--text-muted)]">
                Changes appear here as you edit cells or apply cleanup.
              </p>
            ) : (
              <div className="space-y-0.5">
                {ordered.map((change, index) => (
                  <div
                    key={change.id}
                    className="flex items-start gap-3 rounded-inner px-1.5 py-2 hover:bg-[var(--bg-row-hover)]"
                  >
                    <span className="num mt-[3px] w-5 shrink-0 font-mono type-micro text-[var(--text-disabled)]">
                      {String(ordered.length - index).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <span
                          title={change.label}
                          className={cn(
                            "type-compact",
                            change.status === "applied"
                              ? "text-[var(--text-primary)]"
                              : "text-[var(--text-muted)]",
                          )}
                        >
                          {change.label}
                        </span>
                        <span className="num font-mono type-micro text-[var(--text-muted)]">
                          {change.detail}
                        </span>
                        {change.status === "undone" ? (
                          <span className="type-micro text-[var(--text-disabled)]">Undone</span>
                        ) : null}
                      </div>
                      <p className="sql-code mt-1 truncate font-mono type-micro text-[var(--text-muted)]" title={change.sql}>
                        {change.sql.replace(/\s+/g, " ")}
                      </p>
                    </div>
                    <div className="shrink-0 pt-0.5">
                      {change.status === "applied" ? (
                        <Button tone="ghost" size="sm" onClick={() => void undoChange(change.id)} disabled={mutating}>
                          Undo
                        </Button>
                      ) : (
                        <Button tone="ghost" size="sm" onClick={() => void restoreChange(change.id)} disabled={mutating}>
                          Restore
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-1.5 flex items-center gap-2 border-t border-[var(--border-hairline)] px-1.5 pt-2.5 type-micro text-[var(--text-muted)]">
              <FileUp size={12} strokeWidth={2} aria-hidden />
              <span>Base</span>
              <span className="truncate font-mono type-micro text-[var(--text-secondary)]">
                {fileLabel}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

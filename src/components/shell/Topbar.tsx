"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Undo2 } from "lucide-react";
import { LogoMark } from "@/components/shell/LogoMark";
import { Button } from "@/components/ui/button";
import { SAMPLE_CATALOG } from "@/lib/db/samples";
import type { TabKey } from "@/lib/db/types";
import { cn } from "@/lib/format";
import { selectDirtyCount, useWorkbench, type Screen } from "@/store/workbench";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "explorer", label: "Explorer" },
  { key: "cleanup", label: "Cleanup" },
  { key: "schema", label: "Schema" },
];

interface TopbarProps {
  /** Route-derived screen; the store copy is not route-aware on its own. */
  screen?: Screen;
}

export function Topbar({ screen }: TopbarProps = {}) {
  const router = useRouter();
  const storeScreen = useWorkbench((state) => state.screen);
  const tab = useWorkbench((state) => state.tab);
  const setTab = useWorkbench((state) => state.setTab);
  const goHome = useWorkbench((state) => state.goHome);
  const dirty = useWorkbench(selectDirtyCount);
  const undoLatest = useWorkbench((state) => state.undoLatest);
  const exportActiveDb = useWorkbench((state) => state.exportActiveDb);
  const exportActiveCsv = useWorkbench((state) => state.exportActiveCsv);
  const sourceKind = useWorkbench((state) => state.sourceKind);
  const mutating = useWorkbench((state) => state.mutating);

  const [exported, setExported] = useState(false);
  const [undone, setUndone] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const exportedTimer = useRef<number | null>(null);
  const undoneTimer = useRef<number | null>(null);
  const announceTimer = useRef<number | null>(null);

  const activeScreen = screen ?? storeScreen;
  const inWorkbench = activeScreen === "workbench";
  const isCsv = sourceKind === "csv";

  useEffect(() => {
    return () => {
      if (exportedTimer.current !== null) window.clearTimeout(exportedTimer.current);
      if (undoneTimer.current !== null) window.clearTimeout(undoneTimer.current);
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    };
  }, []);

  /** Re-announces a repeated message by clearing the live region first. */
  function announce(message: string) {
    setStatusAnnouncement("");
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => setStatusAnnouncement(message), 60);
  }

  async function exportPrimary() {
    const ok = await (isCsv ? exportActiveCsv() : exportActiveDb());
    if (!ok) return;
    setExported(true);
    if (exportedTimer.current !== null) window.clearTimeout(exportedTimer.current);
    exportedTimer.current = window.setTimeout(() => setExported(false), 1_400);
    announce(isCsv ? "Exported CSV file" : "Exported SQLite file");
  }

  async function undoChange() {
    const ok = await undoLatest();
    if (!ok) return;
    setUndone(true);
    if (undoneTimer.current !== null) window.clearTimeout(undoneTimer.current);
    undoneTimer.current = window.setTimeout(() => setUndone(false), 1_200);
    announce("Undid latest change");
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
      <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center gap-x-2 px-4 sm:h-12 sm:flex-nowrap sm:px-8">
        <div className="flex h-12 min-w-0 flex-1 items-center gap-2 sm:h-full sm:flex-initial">
          <button
            type="button"
            onClick={() => {
              if (!inWorkbench) return;
              goHome();
              router.push("/");
            }}
            aria-label="DropDB home"
            className="press -ml-1.5 flex shrink-0 items-center gap-2 rounded-control px-1.5 py-1"
          >
            <LogoMark className="text-[var(--text-primary)]" />
            <span className="hidden type-compact font-semibold tracking-[-0.01em] text-[var(--text-primary)] sm:inline">
              DropDB
            </span>
          </button>

          {inWorkbench ? (
            <>
              <span className="hidden shrink-0 pl-1 type-compact text-[var(--text-disabled)] sm:inline">
                /
              </span>
              <DbSwitcher />
            </>
          ) : null}
        </div>

        {inWorkbench ? (
          <>
            <nav
              aria-label="Workbench views"
              className="scroll-slim order-3 flex h-10 min-w-0 basis-full items-stretch overflow-x-auto border-t border-[var(--border-hairline)] sm:order-none sm:ml-3 sm:h-12 sm:basis-auto sm:border-t-0"
            >
              {TABS.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(item.key)}
                    className={cn(
                      "relative flex h-full shrink-0 items-center gap-1.5 px-1.5 type-cell font-medium transition-colors duration-150 sm:px-2.5",
                      active
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
                    )}
                  >
                    {item.label}
                    {item.key === "cleanup" && dirty > 0 ? (
                      <span className="num font-mono type-micro text-[var(--text-muted)]">{dirty}</span>
                    ) : null}
                    {active ? (
                      <span className="absolute inset-x-1.5 bottom-0 h-[1.5px] rounded-full bg-[var(--text-primary)]" />
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </>
        ) : null}

        <div className="ml-auto flex shrink-0 items-center gap-2 sm:pl-2">
          {inWorkbench ? (
            <>
              <span role="status" aria-live="polite" className="sr-only">
                {statusAnnouncement}
              </span>
              {dirty > 0 ? (
                <Button
                  tone="secondary"
                  size="sm"
                  onClick={() => void undoChange()}
                  aria-label="Undo latest change"
                >
                  <span key={undone ? "done" : "idle"} className="blur-swap inline-flex items-center gap-1.5">
                    {undone ? (
                      <Check size={12} strokeWidth={2.2} aria-hidden />
                    ) : (
                      <Undo2 size={14} strokeWidth={2} aria-hidden />
                    )}
                    <span className="hidden sm:inline">{undone ? "Undone" : "Undo"}</span>
                  </span>
                </Button>
              ) : null}
              {isCsv ? (
                <Button
                  tone="ghost"
                  size="sm"
                  className="hidden md:inline-flex"
                  disabled={mutating}
                  onClick={() => void exportActiveDb()}
                >
                  Export .sqlite
                </Button>
              ) : null}
              <Button
                tone={dirty > 0 ? "primary" : "secondary"}
                size="sm"
                badge={dirty > 0 ? dirty : undefined}
                disabled={mutating}
                onClick={() => void exportPrimary()}
              >
                <span key={exported ? "done" : "idle"} className="blur-swap inline-flex items-center gap-1.5">
                  {exported ? (
                    <>
                      <Check size={12} strokeWidth={2.2} aria-hidden />
                      Exported
                    </>
                  ) : isCsv ? (
                    dirty > 0 ? "Export .csv" : "Export CSV"
                  ) : (
                    dirty > 0 ? "Export .sqlite" : "Export"
                  )}
                </span>
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}

function DbSwitcher() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const sampleId = useWorkbench((state) => state.sampleId);
  const load = useWorkbench((state) => state.load);
  const goHome = useWorkbench((state) => state.goHome);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative hidden sm:block" ref={rootRef}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "press flex h-[26px] max-w-[112px] items-center gap-1.5 rounded-control border border-transparent bg-[var(--bg-ghost)] pl-2 pr-1.5 shadow-[var(--shadow-border)] sm:max-w-[260px]",
          "type-compact text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]",
        )}
      >
        <span className="truncate font-mono type-micro tracking-[-0.01em]">{fileLabel}</span>
        <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Database"
          className="popover-enter absolute left-0 top-[calc(100%+6px)] z-50 w-[280px] rounded-panel border border-transparent bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-popover)]"
        >
          <div className="px-2 py-1.5 type-micro text-[var(--text-muted)]">Sample databases</div>
          {SAMPLE_CATALOG.map((sample) => {
            const active = sample.id === sampleId;
            return (
              <button
                key={sample.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  load(sample.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-inner px-2 py-1.5 text-left",
                  "hover:bg-[var(--bg-hover)]",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate type-compact text-[var(--text-primary)]">
                    {sample.name}
                  </span>
                  <span className="block truncate font-mono type-micro text-[var(--text-muted)]">
                    {sample.file}
                  </span>
                </span>
                <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
                  {sample.rowsLabel}
                </span>
                {active ? (
                  <Check size={12} strokeWidth={2} aria-hidden className="shrink-0 text-[var(--accent-text)]" />
                ) : null}
              </button>
            );
          })}
          <div className="my-1 h-px bg-[var(--border-hairline)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              goHome();
              setOpen(false);
              router.push("/");
            }}
            className="flex h-8 w-full items-center rounded-inner px-2 text-left type-compact text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            Drop another file
          </button>
        </div>
      ) : null}
    </div>
  );
}

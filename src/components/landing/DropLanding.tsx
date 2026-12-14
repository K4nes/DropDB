"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowRight, Database } from "lucide-react";
import { SampleDbCard } from "@/components/openui/SampleDbCard";
import { Button } from "@/components/ui/button";
import { SAMPLE_CATALOG } from "@/lib/db/samples";
import { cn, fmtNumber } from "@/lib/format";
import { useResumableSession, useWorkbench } from "@/store/workbench";

export function DropLanding() {
  const router = useRouter();
  const resumable = useResumableSession();
  const load = useWorkbench((state) => state.load);
  const loadFile = useWorkbench((state) => state.loadFile);
  const openingFile = useWorkbench((state) => state.openingFile);
  const dropError = useWorkbench((state) => state.dropError);
  const clearDropError = useWorkbench((state) => state.clearDropError);
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const workerError = useWorkbench((state) => state.workerError);
  const clearWorkerError = useWorkbench((state) => state.clearWorkerError);
  const hydrationStatus = useWorkbench((state) => state.hydrationStatus);
  const checkPersistedSession = useWorkbench((state) => state.checkPersistedSession);
  const closeSession = useWorkbench((state) => state.closeSession);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (workerStatus === "idle" && hydrationStatus === "idle") {
      void checkPersistedSession();
    }
  }, [workerStatus, hydrationStatus, checkPersistedSession]);

  async function accept(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    clearDropError();
    clearWorkerError();
    const ok = await loadFile(file);
    if (ok) router.push("/workbench");
  }

  const error = dropError ?? (!resumable ? workerError : null);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-6 sm:px-8">
      <div className="grid items-start gap-x-14 gap-y-12 pb-20 pt-10 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:pt-14">
        <div className="min-w-0">
          <h1 className="max-w-[16ch] type-display text-[2.5rem] font-medium leading-[1.04] tracking-[-0.04em] text-[var(--text-primary)] [overflow-wrap:break-word] [text-wrap:balance] sm:text-[3rem]">
            Drop a database or CSV.
          </h1>
          <p className="mt-4 max-w-[48ch] text-[1rem] leading-[1.55] text-[var(--text-secondary)]">
            Turn any .sqlite, .db, or .csv into an interactive dashboard, editor, and cleanup
            workspace — locally in your browser.
          </p>

          {resumable !== null ? (
            <section
              aria-label="Open database"
              className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-[var(--border-hairline)] py-3"
            >
              <Database
                size={13}
                strokeWidth={1.75}
                aria-hidden
                className="shrink-0 text-[var(--text-muted)]"
              />
              <span
                className="max-w-full truncate font-mono type-compact text-[var(--text-primary)]"
                title={resumable.fileLabel}
              >
                {resumable.fileLabel}
              </span>
              <span className="num font-mono type-micro text-[var(--text-muted)]">
                {fmtNumber(resumable.tableCount)} {resumable.tableCount === 1 ? "table" : "tables"}
              </span>
              <span className="num font-mono type-micro text-[var(--text-muted)]">
                {fmtNumber(resumable.rowCount)} {resumable.rowCount === 1 ? "row" : "rows"}
              </span>
              {resumable.dirtyCount > 0 ? (
                <span className="type-micro text-[var(--warn)]">
                  {resumable.dirtyCount} unsaved {resumable.dirtyCount === 1 ? "change" : "changes"}
                </span>
              ) : null}
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                <Button tone="secondary" size="sm" onClick={() => router.push("/workbench")}>
                  {resumable.isLive ? "Return to workbench" : "Resume workbench"}
                  <ArrowRight size={12} strokeWidth={2} aria-hidden />
                </Button>
                <Button tone="ghost" size="sm" onClick={closeSession} aria-label="Close saved database">
                  Close
                </Button>
              </div>
            </section>
          ) : null}

          <div
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void accept(event.dataTransfer.files);
            }}
            className={cn(
              "mt-7 flex flex-col items-center justify-center rounded-drop border border-dashed px-8 py-10 text-center transition-colors duration-150",
              dragging
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[var(--border-input)]",
            )}
          >
            <Database
              size={18}
              strokeWidth={1.6}
              aria-hidden
              className={cn(
                "transition-colors duration-150",
                dragging ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]",
              )}
            />
            <p className="mt-3 type-body font-medium text-[var(--text-primary)]">
              Drop a .sqlite, .db, or .csv file
            </p>
            <p className="mt-1 type-micro text-[var(--text-muted)]">Up to 100 MB, processed locally</p>
            <Button
              tone="primary"
              size="md"
              className="mt-4 min-w-[132px]"
              disabled={openingFile}
              onClick={() => inputRef.current?.click()}
            >
              {openingFile ? "Opening file…" : "Choose file"}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept=".sqlite,.sqlite3,.db,.csv"
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
              onChange={(event) => {
                void accept(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          <ul className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 type-micro text-[var(--text-muted)]">
            <li>Explore and cross-filter</li>
            <li>Preview and undo fixes</li>
            <li>Export updated file</li>
          </ul>

          {error ? (
            <p role="alert" className="mt-3 type-micro text-[var(--danger)]">
              {error}
            </p>
          ) : null}
        </div>

        <figure className="hidden min-w-0 md:block lg:sticky lg:top-16">
          <Image
            src="/product-overview.png"
            alt="The DropDB workbench after opening messy_crm.sqlite: a strip of four figures, a bar chart of ARR by plan, and a table of accounts."
            width={1440}
            height={860}
            priority
            sizes="(max-width: 1024px) 100vw, 640px"
            className="w-full rounded-card border border-[var(--border-hairline)]"
          />
          <figcaption className="mt-2.5 type-micro text-[var(--text-muted)]">
            messy_crm.sqlite in the workbench. Figures above are that file&apos;s own rows, queried in
            the browser.
          </figcaption>
        </figure>
      </div>

      <section className="border-t border-[var(--border-hairline)] pb-16 pt-7">
        <p className="type-micro text-[var(--text-muted)]">Or start with a sample</p>
        <div className="mt-2 grid grid-cols-1 gap-x-12 md:grid-cols-3">
          {SAMPLE_CATALOG.map((sample) => (
            <SampleDbCard
              key={sample.id}
              sample={sample}
              onSelect={() => {
                clearDropError();
                clearWorkerError();
                load(sample.id);
                router.push("/workbench");
              }}
            />
          ))}
        </div>
      </section>

      <footer className="flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t border-[var(--border-hairline)] py-6 type-micro text-[var(--text-muted)]">
        <span className="font-medium text-[var(--text-secondary)]">DropDB</span>
        <span>Your file never leaves the browser</span>
        <span className="font-mono sm:ml-auto">Burn the Chat · OpenUI buildathon</span>
      </footer>
    </div>
  );
}
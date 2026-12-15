"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { AlertTriangle, Database } from "lucide-react";
import productOverview from "../../../public/product-overview.png";
import { SampleDbCard } from "@/components/openui/SampleDbCard";
import { LogoLockup } from "@/components/shell/LogoMark";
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
    <div className="mx-auto w-full max-w-[1360px] px-4 sm:px-8">
      <div className="grid items-start gap-x-16 gap-y-10 pb-16 pt-12 lg:grid-cols-2 lg:pb-20 lg:pt-20">
        <div className="min-w-0">
          <h1 className="max-w-[14ch] text-[2.5rem] font-medium leading-[1.04] tracking-[-0.035em] text-[var(--text-primary)] [text-wrap:balance] sm:text-[3.25rem]">
            Drop a database or CSV.
          </h1>
          <p className="mt-5 max-w-[46ch] text-[1.0625rem] leading-[1.55] text-[var(--text-secondary)] [text-wrap:pretty]">
            Open any .sqlite, .db, or .csv file as a dashboard you can filter, edit, and clean up.
            Everything runs in your browser, so the file never leaves your machine.
          </p>

          {resumable !== null ? (
            <section
              aria-labelledby="resume-heading"
              className="mt-10 rounded-card border border-transparent bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-surface)]"
            >
              <h2 id="resume-heading" className="type-micro text-[var(--text-muted)]">
                Continue where you left off
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate font-mono type-body text-[var(--text-primary)]"
                    title={resumable.fileLabel}
                  >
                    {resumable.fileLabel}
                  </p>
                  <p className="mt-0.5 type-micro text-[var(--text-muted)]">
                    <span className="num">{fmtNumber(resumable.tableCount)}</span>{" "}
                    {resumable.tableCount === 1 ? "table" : "tables"},{" "}
                    <span className="num">{fmtNumber(resumable.rowCount)}</span>{" "}
                    {resumable.rowCount === 1 ? "row" : "rows"}
                    {resumable.dirtyCount > 0 ? (
                      <span className="text-[var(--warn)]">
                        , {resumable.dirtyCount} unsaved{" "}
                        {resumable.dirtyCount === 1 ? "change" : "changes"}
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button tone="secondary" size="md" onClick={() => router.push("/workbench")}>
                    Open workbench
                  </Button>
                  <Button tone="ghost" size="md" onClick={closeSession} aria-label="Close saved database">
                    Close
                  </Button>
                </div>
              </div>
            </section>
          ) : null}
        </div>

        <div className="min-w-0">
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
              "flex flex-col items-center justify-center rounded-drop border border-dashed px-8 py-12 text-center transition-colors duration-150",
              dragging
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[var(--border-input)] bg-[var(--bg-surface)]",
            )}
          >
            <Database
              size={20}
              strokeWidth={1.5}
              aria-hidden
              className={cn(
                "transition-colors duration-150",
                dragging ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]",
              )}
            />
            <p className="mt-3 type-body font-medium text-[var(--text-primary)]">
              Drop a .sqlite, .db, or .csv file
            </p>
            <p className="mt-1 type-compact text-[var(--text-muted)]">Up to 100 MB</p>
            <Button
              tone="primary"
              size="md"
              className="mt-5 min-w-[132px]"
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

          {error ? (
            <p role="alert" className="mt-3 type-compact text-[var(--danger)]">
              {error}
            </p>
          ) : null}

          <section aria-labelledby="samples-heading" className="mt-8">
            <h2 id="samples-heading" className="type-compact text-[var(--text-muted)]">
              No file at hand? Open a sample
            </h2>
            <ul className="-mx-3 mt-2">
              {SAMPLE_CATALOG.map((sample) => (
                <li key={sample.id}>
                  <SampleDbCard
                    sample={sample}
                    onSelect={() => {
                      clearDropError();
                      clearWorkerError();
                      load(sample.id);
                      router.push("/workbench");
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {/* Recapture this figure after the Midnight palette ships; the capture predates the current tokens. */}
      <figure className="hidden pb-20 md:block">
        <p className="mb-3 flex items-center gap-2 type-compact text-[var(--warn)]">
          <AlertTriangle size={12} strokeWidth={2} aria-hidden />
          Placeholder capture: this is the shipped workbench before the Midnight palette lands.
          Recapture it here once the tokens ship.
        </p>
        <Image
          src={productOverview}
          alt="The DropDB workbench after opening messy_crm.sqlite: four headline figures, a bar chart of ARR by plan, and a table of enterprise accounts."
          preload
          unoptimized
          className="h-auto w-full rounded-card border border-[var(--border-hairline)]"
        />
        <figcaption className="mt-3 type-compact text-[var(--text-muted)]">
          messy_crm.sqlite open in the workbench. Every figure is that file&apos;s own rows, queried in
          the browser.
        </figcaption>
      </figure>

      <footer className="flex flex-wrap items-center gap-x-6 gap-y-1 pb-10 type-micro text-[var(--text-muted)]">
        <LogoLockup size="sm" className="text-[var(--text-secondary)]" />
        <span>Your file never leaves the browser</span>
        <span className="sm:ml-auto">Built for the Burn the Chat OpenUI buildathon</span>
      </footer>
    </div>
  );
}

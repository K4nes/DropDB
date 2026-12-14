"use client";

import { useState } from "react";
import { ArrowUp, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SchemaPayloadModal } from "@/components/workbench/SchemaPayloadModal";
import type { TabKey } from "@/lib/db/types";
import { useWorkbench } from "@/store/workbench";

interface Suggestion {
  label: string;
  tab: TabKey;
  generative: boolean;
}

const FALLBACK_SUGGESTIONS: Suggestion[] = [
  { label: "Overview of this database", tab: "overview", generative: true },
  { label: "Find duplicate rows", tab: "cleanup", generative: true },
  { label: "Edit a row", tab: "explorer", generative: false },
  { label: "Inspect schema", tab: "schema", generative: false },
];

const NAVIGATION_LABEL = /^(edit a row|browse\b|inspect( the)? schema)/i;

function classify(entry: { label: string; tab: TabKey }): Suggestion {
  const generative =
    !NAVIGATION_LABEL.test(entry.label) && (entry.tab === "overview" || entry.tab === "cleanup");
  return { label: entry.label, tab: entry.tab, generative };
}

export function ActionBar() {
  const [value, setValue] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const setTab = useWorkbench((state) => state.setTab);
  const spec = useWorkbench((state) => state.workbenchSpec);
  const reshaping = useWorkbench((state) => state.reshaping);
  const reshapeError = useWorkbench((state) => state.reshapeError);
  const runActionCommand = useWorkbench((state) => state.runActionCommand);
  const cancelReshape = useWorkbench((state) => state.cancelReshape);
  const clearReshapeError = useWorkbench((state) => state.clearReshapeError);
  const resetToIntent = useWorkbench((state) => state.resetToIntent);

  const suggestions =
    spec && spec.suggestions.length > 0 ? spec.suggestions.map(classify) : FALLBACK_SUGGESTIONS;

  const statusMessage = reshaping ? "Updating workspace" : (reshapeError ?? announcement);

  function submit(command: string, options?: { targetTab?: TabKey }) {
    const trimmed = command.trim();
    if (trimmed === "" || reshaping) return;
    if (reshapeError !== null) clearReshapeError();
    setValue("");
    setAnnouncement("");
    void runActionCommand(trimmed, options).then((ok) => {
      setAnnouncement(ok ? "Workspace updated" : "");
    });
  }

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(value);
        }}
        aria-busy={reshaping || undefined}
        className="flex h-10 items-center gap-2.5 rounded-control border border-[var(--border-input)] bg-[var(--bg-surface)] pl-3 pr-1.5 transition-colors duration-150 focus-within:border-[var(--accent)]"
      >
        {reshaping ? (
          <Loader2
            size={14}
            strokeWidth={1.75}
            aria-hidden
            className="shrink-0 animate-spin text-[var(--text-muted)] motion-reduce:animate-none"
          />
        ) : (
          <Sparkles size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
        )}

        <input
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (reshapeError !== null) clearReshapeError();
          }}
          aria-label="Ask the workbench"
          placeholder={
            reshaping ? "Updating…" : "Chart monthly churn by plan, or deduplicate emails…"
          }
          className="h-full min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-[0.8125rem] sm:leading-[1.45]"
        />

        {reshaping ? (
          <Button
            tone="ghost"
            size="sm"
            className="shrink-0"
            onClick={() => {
              cancelReshape();
              setAnnouncement("");
            }}
          >
            Stop
          </Button>
        ) : (
          <button
            type="submit"
            aria-label="Run command"
            disabled={value.trim() === ""}
            className="press flex h-7 w-7 shrink-0 items-center justify-center rounded-inner bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ArrowUp size={13} strokeWidth={2} aria-hidden />
          </button>
        )}
      </form>

      <span role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </span>

      {reshapeError !== null ? (
        <p role="alert" className="mt-2 type-micro text-[var(--danger)]">
          {reshapeError}
        </p>
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {suggestions.map((suggestion) => (
          <button
            key={`${suggestion.tab}-${suggestion.label}`}
            type="button"
            disabled={suggestion.generative && reshaping}
            onClick={() => {
              if (suggestion.generative) {
                submit(suggestion.label, { targetTab: suggestion.tab });
                return;
              }
              if (reshapeError !== null) clearReshapeError();
              setTab(suggestion.tab);
            }}
            className="press h-7 shrink-0 rounded-pill bg-[var(--bg-ghost)] px-3 type-micro text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {suggestion.label}
          </button>
        ))}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <button
            type="button"
            disabled={reshaping}
            onClick={() => resetToIntent()}
            className="-mx-2 inline-flex h-7 items-center px-2 type-micro text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline disabled:opacity-40"
          >
            Change focus
          </button>
          <button
            type="button"
            onClick={() => setSchemaModalOpen(true)}
            className="-mx-2 inline-flex h-7 items-center px-2 type-micro text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
          >
            What&apos;s sent to AI
          </button>
        </div>
      </div>

      <SchemaPayloadModal open={schemaModalOpen} onClose={() => setSchemaModalOpen(false)} />
    </div>
  );
}
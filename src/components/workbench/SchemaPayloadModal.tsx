"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkbench } from "@/store/workbench";

interface SchemaPayloadModalProps {
  open: boolean;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const COPIED_RESET_MS = 1_400;

export function SchemaPayloadModal({ open, onClose }: SchemaPayloadModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const fileLabel = useWorkbench((state) => state.fileLabel);
  const workbenchSpec = useWorkbench((state) => state.workbenchSpec);
  const workerSchema = useWorkbench((state) => state.workerSchema);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);

  const payload = {
    fileName: fileLabel ?? workbenchSpec?.file ?? "database.sqlite",
    schemaSummary: workerSchema,
  };
  const json = JSON.stringify(payload, null, 2);

  /** Every closing path in this dialog resets the copy label, so a reopen never says "Copied". */
  const close = useCallback(() => {
    setCopied(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (triggerRef.current?.isConnected) triggerRef.current.focus({ preventScroll: true });
      triggerRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  async function copyPayload(): Promise<void> {
    try {
      // An insecure context has no clipboard at all, which throws here and leaves the label alone.
      await navigator.clipboard.writeText(json);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  /** Keeps Tab inside the dialog; the panel itself is the pre-first stop. */
  function trapFocus(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Tab") return;
    const focusables = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
    if (focusables === undefined || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || active === panelRef.current) {
        event.preventDefault();
        last.focus();
      }
      return;
    }
    if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={trapFocus}
        className="popover-enter flex max-h-[80dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-drop border border-transparent bg-[var(--bg-surface)] shadow-[var(--shadow-popover)] outline-none"
      >
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-2.5">
          <h2 id={titleId} className="type-heading font-medium text-[var(--text-primary)]">
            What&apos;s sent to AI
          </h2>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button tone="ghost" size="sm" onClick={() => void copyPayload()}>
              <span
                key={copied ? "copied" : "copy"}
                className="blur-swap inline-flex items-center gap-1.5"
              >
                {copied ? (
                  <Check size={12} strokeWidth={2.2} aria-hidden className="text-[var(--safe)]" />
                ) : (
                  <Copy size={12} strokeWidth={2} aria-hidden />
                )}
                {copied ? "Copied" : "Copy JSON"}
              </span>
            </Button>
            <Button tone="ghost" size="sm" square aria-label="Close" onClick={close}>
              <X size={13} strokeWidth={2} aria-hidden />
            </Button>
          </div>
        </header>

        <p
          id={descriptionId}
          className="border-b border-[var(--border-hairline)] px-4 py-2.5 type-compact leading-[1.45] text-[var(--text-secondary)]"
        >
          Only table definitions and column summary statistics are sent when you ask AI to build or
          reshape a view. Table rows stay in your browser.
        </p>

        <div className="scroll-slim min-h-0 flex-1 overflow-auto overscroll-contain bg-[var(--bg-canvas)] px-4 py-3">
          {workerSchema === null ? (
            <p className="type-compact leading-[1.45] text-[var(--text-muted)]">
              No database is open, so nothing is sent yet.
            </p>
          ) : (
            <pre className="sql-code font-mono type-micro leading-[1.6] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
              {json}
            </pre>
          )}
        </div>

        <span role="status" className="sr-only">
          {copied ? "Payload copied" : ""}
        </span>
      </div>
    </div>
  );
}

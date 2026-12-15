"use client";

import { useCallback, useEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { cn } from "@/lib/format";

type Tone = "primary" | "secondary" | "ghost" | "safe" | "danger";
type Size = "md" | "sm";

const TONES: Record<Tone, string> = {
  primary:
    "border-transparent bg-[var(--cta-bg)] text-[var(--cta-fg)] shadow-[var(--shadow-button-primary)] hover:bg-[var(--cta-bg-hover)]",
  secondary:
    "border-transparent bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-border)] hover:bg-[var(--bg-hover)] hover:shadow-[var(--shadow-border-hover)]",
  ghost:
    "border-transparent bg-[var(--bg-ghost)] text-[var(--text-secondary)] shadow-[var(--shadow-border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
  safe: "border-transparent bg-[var(--safe-soft)] text-[var(--safe)] shadow-[var(--safe-ring)] hover:bg-[var(--safe-soft-hover)]",
  danger:
    "border-transparent bg-[var(--bg-ghost)] text-[var(--danger)] shadow-[var(--danger-ring)] hover:bg-[var(--danger-soft)]",
};

const SIZES: Record<Size, string> = {
  md: "h-8 gap-1.5 rounded-control px-3 type-cell",
  sm: "h-[26px] gap-1.5 rounded-inner px-2 type-compact",
};

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  tone?: Tone;
  size?: Size;
  badge?: number;
  square?: boolean;
  /** Turns the button into a 1.2s hold-to-confirm control. */
  hold?: {
    label: string;
    onConfirm: () => void;
    durationMs?: number;
  };
  children?: ReactNode;
}

export function Button({
  tone = "ghost",
  size = "sm",
  badge,
  square = false,
  hold,
  className,
  children,
  onClick,
  type = "button",
  disabled,
  ...rest
}: ButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const frame = useRef<number | null>(null);
  const startedAt = useRef(0);
  const completed = useRef(false);
  const duration = hold?.durationMs ?? 1200;

  const stopFrame = useCallback(() => {
    if (frame.current !== null) {
      window.cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  }, []);

  const startHold = useCallback(() => {
    if (!hold || disabled) return;
    completed.current = false;
    stopFrame();
    setHolding(true);
    setProgress(0);
    startedAt.current = performance.now();
    const tick = (now: number) => {
      const next = Math.min(1, (now - startedAt.current) / duration);
      setProgress(next);
      if (next >= 1) {
        frame.current = null;
        completed.current = true;
        setHolding(false);
        setProgress(0);
        hold.onConfirm();
        return;
      }
      frame.current = window.requestAnimationFrame(tick);
    };
    frame.current = window.requestAnimationFrame(tick);
  }, [disabled, duration, hold, stopFrame]);

  const cancelHold = useCallback(() => {
    stopFrame();
    if (!completed.current) {
      setHolding(false);
      setProgress(0);
    }
  }, [stopFrame]);

  useEffect(() => () => stopFrame(), [stopFrame]);

  useEffect(() => {
    if (disabled) cancelHold();
  }, [cancelHold, disabled]);

  const isPrimary = tone === "primary";
  const resolvedTone = hold ? "danger" : tone;

  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-label={hold?.label ?? rest["aria-label"]}
      className={cn(
        "press relative inline-flex items-center justify-center overflow-hidden border font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-40",
        hold ? "select-none" : "select-text",
        isPrimary && badge !== undefined ? "pr-2" : undefined,
        SIZES[size],
        TONES[resolvedTone],
        square && (size === "md" ? "w-8 px-0" : "w-[26px] px-0"),
        className,
      )}
      data-holding={holding || undefined}
      data-progress={hold ? Math.round(progress * 100) : undefined}
      onClick={(event) => {
        if (hold) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      onPointerDown={(event) => {
        rest.onPointerDown?.(event);
        if (hold && event.button === 0) startHold();
      }}
      onPointerUp={(event) => {
        rest.onPointerUp?.(event);
        if (hold) cancelHold();
      }}
      onPointerLeave={(event) => {
        rest.onPointerLeave?.(event);
        if (hold) cancelHold();
      }}
      onKeyDown={(event) => {
        rest.onKeyDown?.(event);
        if (!hold) return;
        if (event.key === "Escape") cancelHold();
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(event) => {
        rest.onKeyUp?.(event);
        if (hold) cancelHold();
      }}
      onBlur={(event) => {
        rest.onBlur?.(event);
        if (hold) cancelHold();
      }}
    >
      {hold ? (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0",
            holding
              ? "transition-none"
              : "transition-[clip-path] duration-[180ms] ease-[var(--ease-out)] motion-reduce:transition-none",
          )}
          style={{
            background: "var(--danger-hold)",
            clipPath: `inset(0 ${100 - progress * 100}% 0 0)`,
          }}
        />
      ) : null}
      <span className="relative z-10 inline-flex items-center gap-1.5">
        {children}
        {badge !== undefined ? (
          <span
            className={cn(
              "num ml-px inline-flex h-4 min-w-4 items-center justify-center rounded-cap px-1 font-mono type-micro leading-none",
              isPrimary
                ? "bg-[var(--warn)] text-[var(--cta-badge-fg)]"
                : "bg-[var(--warn-soft)] text-[var(--warn)]",
            )}
          >
            {badge}
          </span>
        ) : null}
      </span>
    </button>
  );
}

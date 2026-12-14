"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/format";

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label?: string;
  ariaLabel: string;
  className?: string;
  align?: "left" | "right";
}

export function Select({
  value,
  options,
  onChange,
  label,
  ariaLabel,
  className,
  align = "left",
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function choose(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  }

  return (
    <div className={cn("relative", className)} ref={rootRef}>
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        onClick={() => {
          setOpen((previous) => !previous);
          setActive(selectedIndex);
        }}
        onKeyDown={(event) => {
          if (!open) {
            if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpen(true);
              setActive(selectedIndex);
            }
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
            return;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => Math.min(options.length - 1, index + 1));
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(0, index - 1));
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            choose(active);
            return;
          }
          if (event.key === "Tab") setOpen(false);
        }}
        className={cn(
          "flex h-[26px] items-center gap-1.5 rounded-inner border border-[var(--border-input)] pl-2 pr-1.5 type-compact transition-colors duration-150",
          "hover:border-[var(--border-input-hover)]",
          open && "border-transparent shadow-[0_0_0_1px_var(--accent)]",
          className,
        )}
      >
        {label ? <span className="text-[var(--text-muted)]">{label}</span> : null}
        <span className="text-[var(--text-primary)]">{selected?.label ?? "—"}</span>
        <ChevronDown
          size={12}
          strokeWidth={2}
          aria-hidden
          className={cn(
            "text-[var(--text-muted)] transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          id={listId}
          aria-label={ariaLabel}
          style={{ "--transform-origin": align === "right" ? "top right" : "top left" } as CSSProperties}
          className={cn(
            "popover-enter scroll-slim absolute top-[calc(100%+6px)] z-50 max-h-60 min-w-full overflow-y-auto rounded-panel border border-transparent bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-popover)]",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {options.map((option, index) => (
            <button
              key={option.value}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={option.value === value}
              onPointerEnter={() => setActive(index)}
              onClick={() => choose(index)}
              className={cn(
                "flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-inner px-2 text-left type-compact",
                index === active && "bg-[var(--bg-hover)]",
                option.value === value ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
              )}
            >
              <span className="flex-1">{option.label}</span>
              {option.value === value ? (
                <Check size={12} strokeWidth={2} aria-hidden className="text-[var(--accent-text)]" />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

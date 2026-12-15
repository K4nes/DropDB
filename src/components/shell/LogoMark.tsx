import type { SVGProps } from "react";
import { cn } from "@/lib/format";

/**
 * DropDB brand mark geometry on a 32×32 viewBox: a sculptural droplet carved into
 * three database platters using pure negative space (no masks, no background fills),
 * so it scales cleanly from 14px favicons to hero lockups on any surface.
 */
export const DROPDB_MARK_PATHS = [
  "M 16 2.4 C 17.92 5.01 21.64 9.13 23.78 13.6 Q 16 18.4 8.22 13.6 C 10.36 9.13 14.08 5.01 16 2.4 Z",
  "M 7.35 15.7 Q 16 20.5 24.65 15.7 C 25.12 17.06 25.4 18.44 25.4 19.8 Q 16 24.6 6.6 19.8 C 6.6 18.44 6.88 17.06 7.35 15.7 Z",
  "M 6.84 21.9 Q 16 26.7 25.16 21.9 A 9.4 9.4 0 0 1 6.84 21.9 Z",
] as const;

export interface LogoMarkProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Pixel width and height. Defaults to 20. */
  size?: number;
  /** `mark` renders the transparent monochrome symbol; `badge` frames it in an obsidian app tile. */
  variant?: "mark" | "badge";
  /** Accessible label. Omit when decorative beside a visible "DropDB" wordmark. */
  title?: string;
}

export function LogoMark({
  size = 20,
  variant = "mark",
  title,
  className,
  ...rest
}: LogoMarkProps) {
  const decorative = !title;

  if (variant === "badge") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role={decorative ? undefined : "img"}
        aria-hidden={decorative || undefined}
        className={cn("shrink-0", className)}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7.5"
          fill="var(--bg-canvas)"
          stroke="currentColor"
          strokeOpacity="0.12"
        />
        <g transform="translate(4.8 4.8) scale(0.7)">
          {DROPDB_MARK_PATHS.map((d, index) => (
            <path key={index} d={d} fill="currentColor" />
          ))}
        </g>
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      className={cn("shrink-0", className)}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {DROPDB_MARK_PATHS.map((d, index) => (
        <path key={index} d={d} fill="currentColor" />
      ))}
    </svg>
  );
}

const LOCKUP_SIZES = {
  sm: { icon: 15, text: "type-micro font-semibold tracking-[-0.01em]", gap: "gap-1.5" },
  md: { icon: 20, text: "type-compact font-semibold tracking-[-0.015em]", gap: "gap-2" },
  lg: { icon: 26, text: "type-heading font-semibold tracking-[-0.02em]", gap: "gap-2.5" },
} as const;

export interface LogoLockupProps {
  size?: keyof typeof LOCKUP_SIZES;
  variant?: "mark" | "badge";
  hideWordmarkOnMobile?: boolean;
  className?: string;
}

export function LogoLockup({
  size = "md",
  variant = "mark",
  hideWordmarkOnMobile = false,
  className,
}: LogoLockupProps) {
  const preset = LOCKUP_SIZES[size];
  return (
    <span className={cn("inline-flex items-center text-[var(--text-primary)]", preset.gap, className)}>
      <LogoMark size={preset.icon} variant={variant} />
      <span className={cn(preset.text, hideWordmarkOnMobile && "hidden sm:inline")}>DropDB</span>
    </span>
  );
}

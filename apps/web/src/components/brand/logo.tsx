import * as React from "react";
import { cn } from "@/lib/utils";

export interface LogoMarkProps extends React.SVGProps<SVGSVGElement> {
  /** Rendered edge length in pixels. */
  size?: number;
  /** Accessible name; omit for a decorative mark. */
  title?: string;
}

/**
 * The agentsOnAir mark: an agent's helmet with a dark visor, smiling eyes,
 * and the orange "on air" lamp in the corner.
 */
export function LogoMark({
  size = 32,
  title,
  className,
  ...props
}: LogoMarkProps) {
  const id = React.useId().replace(/:/g, "");
  const shell = `aoa-mark-shell-${id}`;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn("shrink-0", className)}
      {...props}
    >
      <defs>
        <radialGradient id={shell} cx="35%" cy="25%" r="85%">
          <stop offset="0" stopColor="#FFFBF5" />
          <stop offset="0.6" stopColor="#E6E0D6" />
          <stop offset="1" stopColor="#A39B90" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="#0E0D0C" />
      <rect
        x="0.75"
        y="0.75"
        width="62.5"
        height="62.5"
        rx="14.25"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.1"
        strokeWidth="1.5"
      />
      <rect
        x="10"
        y="12"
        width="44"
        height="40"
        rx="19"
        fill={`url(#${shell})`}
      />
      <rect x="15" y="21" width="34" height="21" rx="10.5" fill="#0E0D0C" />
      <path
        d="M21 34 Q 24.5 28.5 28 34 M36 34 Q 39.5 28.5 43 34"
        fill="none"
        stroke="#FFF4E8"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle
        cx="49"
        cy="50"
        r="7"
        fill="#FF6A2B"
        stroke="#0E0D0C"
        strokeWidth="2.5"
      />
    </svg>
  );
}

export interface LogoProps {
  className?: string;
  size?: number;
  /** Small mono line under the wordmark. */
  tagline?: string;
  /** Hide the wordmark, keeping only the mark. */
  compact?: boolean;
}

/** Mark plus wordmark, used in the console sidebar and auth header. */
export function Logo({
  className,
  size = 32,
  tagline,
  compact = false,
}: LogoProps) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark size={size} />
      {!compact && (
        <span className="flex flex-col">
          <span className="flex items-baseline gap-[3px]">
            <span className="font-wide text-[15px] font-bold leading-none text-foreground">
              agentsOnAir
            </span>
            <span
              aria-hidden="true"
              className="h-[5px] w-[5px] rounded-full bg-signal-500 shadow-[0_0_6px_var(--color-signal-500)]"
            />
          </span>
          {tagline && (
            <span className="eyebrow mt-1.5 text-[9.5px] text-muted-foreground">
              {tagline}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

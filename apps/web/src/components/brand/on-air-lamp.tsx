import * as React from "react";
import { cn } from "@/lib/utils";

export interface OnAirLampProps {
  /** Lit when something is live; dark when idle. */
  live?: boolean;
  /** Text inside the lamp. */
  label?: string;
  className?: string;
}

/**
 * A studio "on air" sign: the brand's signal for live work. Lit, it glows
 * orange; off, it sits dark with a grey outline.
 */
export function OnAirLamp({
  live = true,
  label = "On air",
  className,
}: OnAirLampProps) {
  return (
    <span
      className={cn(
        "eyebrow inline-flex items-center gap-2 rounded-[4px] border px-2.5 py-1.5",
        live
          ? "aoa-lamp border-signal-500/70 bg-signal-500/10 text-signal-300"
          : "border-border bg-muted/40 text-muted-foreground",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          live
            ? "bg-signal-400 shadow-[0_0_8px_var(--color-signal-400)] motion-safe:animate-aoa-blink"
            : "bg-muted-foreground/60"
        )}
      />
      {label}
    </span>
  );
}

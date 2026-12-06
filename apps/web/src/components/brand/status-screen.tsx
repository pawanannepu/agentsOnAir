import * as React from "react";
import { cn } from "@/lib/utils";
import { LogoMark } from "./logo";
import { Mascot, type MascotMood } from "./mascot";

export interface StatusScreenProps {
  /** Large code set beside the mascot, e.g. "404". The middle digit becomes the mascot's head. */
  code: string;
  eyebrow: string;
  title: React.ReactNode;
  description: React.ReactNode;
  actions?: React.ReactNode;
  /** Extra mono detail line (path, error digest). */
  detail?: React.ReactNode;
  mood?: MascotMood;
  /** Fill the viewport (true) or sit inside the console shell (false). */
  fullScreen?: boolean;
}

/**
 * Full-bleed status page used by 404 and error boundaries: the code set huge
 * with the mascot's head standing in for its middle character.
 */
export function StatusScreen({
  code,
  eyebrow,
  title,
  description,
  actions,
  detail,
  mood = "lost",
  fullScreen = true,
}: StatusScreenProps) {
  const first = code.slice(0, 1);
  const last = code.slice(2);

  return (
    <div
      className={cn(
        "relative flex w-full flex-col",
        fullScreen ? "min-h-screen p-3" : "min-h-[calc(100vh-10rem)]"
      )}
    >
      <div className="aoa-frame bg-blueprint relative flex flex-1 flex-col overflow-hidden rounded-[2px] bg-[oklch(12.2%_0.004_60)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[38%] h-[620px] w-[620px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,oklch(70%_0.195_44/0.12),transparent_62%)]"
        />

        {fullScreen && (
          <div className="relative flex items-center justify-between px-6 pt-6 sm:px-10">
            <span className="flex items-center gap-2.5">
              <LogoMark size={28} />
              <span className="flex items-baseline gap-[3px]">
                <span className="font-wide text-[15px] font-bold leading-none text-foreground">
                  agentsOnAir
                </span>
                <span
                  aria-hidden="true"
                  className="h-[5px] w-[5px] rounded-full bg-signal-500 shadow-[0_0_6px_var(--color-signal-500)]"
                />
              </span>
            </span>
            <span className="eyebrow text-[10px] text-muted-foreground">
              {eyebrow}
            </span>
          </div>
        )}

        <div className="relative flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
          <div
            aria-hidden="true"
            className="font-display aoa-enter flex items-center text-[clamp(7rem,22vw,17rem)] leading-none text-bone"
          >
            <span>{first}</span>
            <Mascot
              mood={mood}
              headOnly
              className="aoa-float mx-[-0.04em] h-[0.78em] w-auto"
            />
            <span>{last}</span>
          </div>

          <span className="sr-only">{code}</span>
          {!fullScreen && (
            <p className="eyebrow mt-6 text-[10px] text-muted-foreground">
              {eyebrow}
            </p>
          )}
          <h1
            className="font-wide aoa-enter mt-6 text-3xl font-extrabold text-foreground sm:text-4xl"
            style={{ "--d": "100ms" } as React.CSSProperties}
          >
            {title}
          </h1>
          <p
            className="aoa-enter mt-3 max-w-md text-[15px] leading-relaxed text-muted-foreground"
            style={{ "--d": "160ms" } as React.CSSProperties}
          >
            {description}
          </p>
          {detail && (
            <p className="mt-4 max-w-full truncate rounded-md border border-border bg-background/70 px-3 py-1.5 font-mono text-xs text-muted-foreground">
              {detail}
            </p>
          )}
          {actions && (
            <div
              className="aoa-enter mt-8 flex flex-wrap items-center justify-center gap-3"
              style={{ "--d": "220ms" } as React.CSSProperties}
            >
              {actions}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

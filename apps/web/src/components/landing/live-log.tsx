"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface LogLine {
  tag: string;
  text: string;
  tone?: "muted" | "ok" | "live";
}

/**
 * A sandbox log in the console's own format. Lines stream in once when the
 * log scrolls into view, then rest; under reduced motion they all appear at once.
 */
export function LiveLog({
  lines,
  className,
  intervalMs = 520,
}: {
  lines: LogLine[];
  className?: string;
  intervalMs?: number;
}) {
  const ref = React.useRef<HTMLOListElement>(null);
  // Start with the first line; the rest stream in once the log is on screen.
  const [shown, setShown] = React.useState(1);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          setShown(lines.length);
          return;
        }
        timer = setInterval(() => {
          setShown((n) => {
            if (n >= lines.length) {
              clearInterval(timer);
              return n;
            }
            return n + 1;
          });
        }, intervalMs);
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearInterval(timer);
    };
  }, [lines.length, intervalMs]);

  return (
    <ol
      ref={ref}
      className={cn(
        "space-y-1.5 font-mono text-[12px] leading-snug",
        className
      )}
    >
      {lines.map((line, i) => {
        const visible = i < shown;
        const isLast = i === shown - 1 && line.tone === "live";
        return (
          <li
            key={`${line.tag}-${i}`}
            className={cn(
              "transition-opacity duration-300",
              visible ? "opacity-100" : "opacity-0",
              line.tone === "live"
                ? "-mx-4 border-l-2 border-signal-500 bg-signal-500/[0.07] px-3.5 py-0.5"
                : "border-l-2 border-transparent"
            )}
          >
            <span
              className={cn(
                line.tone === "live"
                  ? "text-signal-300"
                  : line.tone === "ok"
                    ? "text-success"
                    : "text-muted-foreground"
              )}
            >
              [{line.tag}]
            </span>{" "}
            <span className="text-stone-200">{line.text}</span>
            {isLast && (
              <span
                aria-hidden="true"
                className="ml-1 inline-block h-3 w-1.5 translate-y-0.5 bg-signal-400 motion-safe:animate-aoa-blink"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

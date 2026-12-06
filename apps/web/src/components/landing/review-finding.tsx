"use client";

import * as React from "react";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Verdict = "open" | "accepted" | "dismissed";

/** An inline review finding with working Accept / Dismiss controls. */
export function ReviewFinding() {
  const [verdict, setVerdict] = React.useState<Verdict>("open");

  return (
    <div className="mx-3 my-2 overflow-hidden rounded-md border border-signal-500/40 bg-[oklch(16%_0.012_50)] font-sans shadow-[0_18px_40px_-20px_oklch(0%_0_0/0.9)] sm:mx-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-3.5 py-2">
        <span className="eyebrow rounded-[3px] bg-signal-500/15 px-1.5 py-1 text-[9.5px] text-signal-300">
          Major
        </span>
        <span className="eyebrow text-[9.5px] text-muted-foreground">
          agentsOnAir reviewer · relay/retry.py:14
        </span>
      </div>
      <div className="space-y-2.5 px-3.5 py-3 text-[13px] leading-relaxed text-stone-200">
        <p>
          The final attempt&apos;s exception is swallowed, so{" "}
          <code className="rounded bg-muted px-1 font-mono text-[12px] text-bone">
            worker.py:88
          </code>{" "}
          never sees the failure and marks the delivery as sent.
        </p>
        <pre className="overflow-x-auto rounded border border-border bg-[oklch(11%_0.004_60)] px-3 py-2 font-mono text-[11.5px] leading-relaxed">
          <span className="text-muted-foreground">suggested change</span>
          {"\n"}
          <span className="text-success">
            + raise RelayError(attempts) from last_error
          </span>
        </pre>
        <div
          className="flex flex-wrap items-center gap-2 pt-0.5"
          aria-live="polite"
        >
          {verdict === "open" ? (
            <>
              <button
                type="button"
                onClick={() => setVerdict("accepted")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-[background-color,transform] hover:bg-signal-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97]"
              >
                <Check className="h-3.5 w-3.5" /> Accept fix
              </button>
              <button
                type="button"
                onClick={() => setVerdict("dismissed")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card/60 px-3 text-xs text-foreground transition-[background-color,border-color,transform] hover:border-stone-500 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97]"
              >
                <X className="h-3.5 w-3.5" /> Dismiss
              </button>
            </>
          ) : (
            <>
              <span
                className={cn(
                  "eyebrow inline-flex items-center gap-1.5 rounded-[3px] px-2 py-1.5 text-[10px]",
                  verdict === "accepted"
                    ? "bg-success/10 text-success"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {verdict === "accepted" ? "Accepted" : "Dismissed"} · noted for
                future reviews
              </span>
              <button
                type="button"
                onClick={() => setVerdict("open")}
                className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Undo
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

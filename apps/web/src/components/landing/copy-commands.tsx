"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";

/** A shell block with a copy-to-clipboard control. */
export function CopyCommands({ commands }: { commands: string[] }) {
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(commands.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-[oklch(9.5%_0.003_60)] shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.95)]">
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <span className="eyebrow text-[10px] text-muted-foreground">
          terminal · self-host
        </span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Commands copied" : "Copy commands"}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-[1.9]">
        {commands.map((cmd) => (
          <div key={cmd}>
            <span className="select-none text-signal-500">$ </span>
            <span className="text-stone-200">{cmd}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

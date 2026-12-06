import * as React from "react";
import Link from "next/link";
import { ShieldCheck, Terminal } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Mascot } from "@/components/brand/mascot";
import { OnAirLamp } from "@/components/brand/on-air-lamp";

const BROADCAST_LINES: { tag: string; text: string; live?: boolean }[] = [
  { tag: "workspace", text: "cloned agentsOnAir/core @ main" },
  { tag: "agent:llm", text: "plan: add retry to webhook relay" },
  { tag: "tool:pytest", text: "48 passed in 6.2s" },
  { tag: "agent:reviewer", text: "reviewing diff, 3 files", live: true },
];

/** The broadcast panel beside every auth screen on wide displays. */
function BroadcastPanel() {
  return (
    <aside
      aria-hidden="true"
      className="relative hidden p-3 lg:sticky lg:top-0 lg:block lg:h-dvh lg:self-start"
    >
      <div className="aoa-frame bg-blueprint relative flex h-full flex-col overflow-hidden rounded-[2px] bg-[oklch(12.2%_0.004_60)] px-10 pb-[clamp(1.25rem,4vh,2.5rem)] pt-[clamp(1.25rem,4vh,2.25rem)] xl:px-14">
        {/* warm studio light behind the mascot */}
        <div className="pointer-events-none absolute -bottom-40 -right-24 h-[640px] w-[640px] rounded-full bg-[radial-gradient(circle,oklch(70%_0.195_44/0.16),transparent_62%)]" />

        <div className="relative flex items-center justify-between">
          <OnAirLamp />
          <span className="eyebrow text-[10px] text-muted-foreground">
            Ch. 01 / Autonomous engineering
          </span>
        </div>

        <h2 className="font-display aoa-enter relative mt-[clamp(1.5rem,7vh,5rem)] text-[clamp(2.75rem,min(6.2vw,10vh),6.6rem)] text-bone">
          Your agents,
          <br />
          on air<span className="text-signal-500">.</span>
        </h2>
        <p
          className="aoa-enter relative mt-[clamp(1rem,3vh,1.5rem)] max-w-md text-[15px] leading-relaxed text-muted-foreground"
          style={{ "--d": "120ms" } as React.CSSProperties}
        >
          Agents plan, write, test and review pull requests inside isolated
          microVM sandboxes. You watch every line live and approve what ships.
        </p>

        <div className="relative flex flex-1 flex-col justify-end pt-6">
          {/* live log card, in the console's own log format */}
          <div
            className="aoa-enter relative z-10 mb-2 w-[min(62%,360px)] overflow-hidden rounded-lg border border-border bg-[oklch(9.5%_0.003_60/0.92)] shadow-[0_24px_60px_-20px_oklch(0%_0_0/0.9)] backdrop-blur"
            style={{ "--d": "240ms" } as React.CSSProperties}
          >
            <div className="flex items-center justify-between border-b border-border px-3.5 py-2">
              <span className="eyebrow flex items-center gap-2 text-[9.5px] text-muted-foreground">
                <Terminal className="h-3 w-3" />
                sandbox / e2b-7f3a
              </span>
              <span className="flex gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-stone-700" />
                <span className="h-1.5 w-1.5 rounded-full bg-stone-700" />
                <span className="h-1.5 w-1.5 rounded-full bg-signal-500" />
              </span>
            </div>
            <ul className="space-y-1.5 px-3.5 py-3 font-mono text-[11.5px] leading-snug">
              {BROADCAST_LINES.map((line) => (
                <li
                  key={line.tag}
                  className={
                    line.live
                      ? "-mx-3.5 border-l-2 border-signal-500 bg-signal-500/[0.07] px-3 py-0.5"
                      : "border-l-2 border-transparent"
                  }
                >
                  <span
                    className={
                      line.live ? "text-signal-300" : "text-muted-foreground"
                    }
                  >
                    [{line.tag}]
                  </span>{" "}
                  <span className="text-stone-200">{line.text}</span>
                  {line.live && (
                    <span className="ml-1 inline-block h-3 w-1.5 translate-y-0.5 bg-signal-400 motion-safe:animate-aoa-blink" />
                  )}
                </li>
              ))}
            </ul>
          </div>

          <Mascot className="aoa-float pointer-events-none absolute -bottom-14 -right-10 h-[min(calc(100%+2rem),520px)] w-auto max-w-[62%] xl:-right-4" />
        </div>
      </div>
    </aside>
  );
}

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative grid min-h-screen bg-background font-sans text-foreground antialiased lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
      <div className="relative flex min-h-screen flex-col">
        {/* Minimal branded auth header without Sidebar */}
        <header className="relative z-10 flex h-16 items-center justify-between px-6 sm:px-10">
          <Link
            href="/sign-in"
            className="rounded-md transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Logo size={32} tagline="autonomous engineering console" />
          </Link>

          <div className="eyebrow flex items-center gap-2 text-[10px] text-muted-foreground">
            <Terminal className="h-3.5 w-3.5 text-signal-400" />
            <span className="hidden sm:inline">Isolated Sandbox Execution</span>
          </div>
        </header>

        {/* Centered auth flow container */}
        <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-10">
          <div className="aoa-enter flex w-full max-w-md flex-col items-center">
            {children}
          </div>
        </main>

        {/* Trust & compliance footer */}
        <footer className="relative z-10 flex items-center justify-between gap-4 border-t border-border/60 px-6 py-3.5 font-mono text-[11px] text-muted-foreground sm:px-10">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-signal-400" />
            Tenant isolated workspaces · Immutable audit trail
          </span>
          <span className="hidden sm:inline lg:hidden xl:inline">
            E2B Firecracker microVMs
          </span>
        </footer>
      </div>

      <BroadcastPanel />
    </div>
  );
}

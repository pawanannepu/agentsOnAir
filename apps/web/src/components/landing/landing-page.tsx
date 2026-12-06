import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Ban,
  Boxes,
  CircleDollarSign,
  GitBranch,
  GitPullRequest,
  Globe,
  Hand,
  MessageSquareCode,
  ScanSearch,
  ShieldCheck,
  Terminal,
  Timer,
  Wrench,
} from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Mascot } from "@/components/brand/mascot";
import { OnAirLamp } from "@/components/brand/on-air-lamp";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CopyCommands } from "./copy-commands";
import { GitHubMark } from "./github-mark";
import { GITHUB_URL, LANDING_NAV } from "./links";
import { LiveLog, type LogLine } from "./live-log";
import { ReviewFinding } from "./review-finding";
import { SiteHeader } from "./site-header";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

const WRAP = "mx-auto w-full max-w-[1240px] px-5 sm:px-8";

/* ------------------------------------------------------------------ */

function Chapter({
  n,
  label,
  className,
}: {
  n: string;
  label: string;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "eyebrow flex items-center gap-3 text-[10.5px] text-muted-foreground",
        className
      )}
    >
      <span className="text-signal-400">Ch. {n}</span>
      <span aria-hidden="true" className="h-px w-8 bg-border" />
      {label}
    </p>
  );
}

function SectionTitle({
  n,
  label,
  title,
  lead,
  id,
}: {
  n: string;
  label: string;
  title: React.ReactNode;
  lead: string;
  id: string;
}) {
  return (
    <div className="max-w-2xl">
      <Chapter n={n} label={label} />
      <h2
        id={id}
        className="font-display mt-5 text-[2.5rem] text-bone sm:text-5xl lg:text-[3.6rem]"
      >
        {title}
      </h2>
      <p className="mt-5 max-w-xl text-[15.5px] leading-relaxed text-muted-foreground">
        {lead}
      </p>
    </div>
  );
}

/** A console window frame around live product UI. */
function AppFrame({
  path,
  children,
  className,
}: {
  path: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border border-border bg-card shadow-[0_40px_90px_-40px_oklch(0%_0_0/0.95)]",
        className
      )}
    >
      <div className="flex items-center gap-3 border-b border-border bg-[oklch(15.5%_0.004_60)] px-4 py-2.5">
        <span aria-hidden="true" className="flex gap-1.5">
          <span className="h-2 w-2 rounded-full bg-stone-700" />
          <span className="h-2 w-2 rounded-full bg-stone-700" />
          <span className="h-2 w-2 rounded-full bg-signal-500" />
        </span>
        <span className="eyebrow truncate text-[10px] text-muted-foreground">
          {path}
        </span>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */

const HERO_LOG: LogLine[] = [
  { tag: "trigger", text: "issue #412 · add retry" },
  { tag: "sandbox", text: "microVM up · repo cloned" },
  { tag: "agent:forge", text: "edited 2 files" },
  { tag: "tool:pytest", text: "48 passed in 6.2s", tone: "ok" },
  { tag: "agent:reviewer", text: "reading diff", tone: "live" },
];

function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="relative pb-10 pt-6 lg:flex lg:min-h-[calc(100svh-4rem)] lg:items-center"
    >
      <div className={WRAP}>
        <div className="aoa-frame bg-blueprint relative overflow-hidden rounded-[2px] bg-[oklch(12.4%_0.004_60)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-32 -top-40 h-[720px] w-[720px] rounded-full bg-[radial-gradient(circle,oklch(70%_0.195_44/0.16),transparent_62%)]"
          />
          <div className="relative grid items-center gap-12 px-6 py-12 sm:px-10 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] lg:py-14 xl:px-14">
            <div>
              <div className="aoa-enter flex flex-wrap items-center gap-3">
                <OnAirLamp label="On air" />
                <span className="eyebrow text-[10px] text-muted-foreground">
                  Open source · Self-hosted
                </span>
              </div>
              <h1
                id="hero-title"
                className="font-display aoa-enter mt-7 text-[2.6rem] text-bone sm:text-[3.6rem] xl:text-[4.3rem]"
                style={delay(80)}
              >
                Coding agents that open reviewed pull requests
                <span className="text-signal-500">.</span>
              </h1>
              <p
                className="aoa-enter mt-6 max-w-xl text-[16px] leading-relaxed text-muted-foreground"
                style={delay(160)}
              >
                Point an agent at a GitHub issue. It writes the change and runs
                your tests inside a sealed E2B microVM, a second agent reviews
                it, and only then does a pull request open. Your protected
                branches are never pushed to.
              </p>
              <div
                className="aoa-enter mt-9 flex flex-col gap-3 sm:flex-row"
                style={delay(240)}
              >
                <Button asChild size="lg" className="group h-11 px-6">
                  <Link href="/sign-up">
                    Start a workspace
                    <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="h-11 px-6"
                >
                  <a
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <GitHubMark className="h-4 w-4" />
                    Read the source
                  </a>
                </Button>
              </div>
            </div>

            <div
              className="aoa-enter relative mx-auto w-full max-w-[460px] pb-10"
              style={delay(200)}
            >
              <Mascot
                framed
                className="aoa-float h-auto w-full drop-shadow-[0_40px_60px_rgba(0,0,0,0.6)]"
              />
              <div className="absolute -bottom-2 right-0 w-[min(82%,330px)] sm:-right-6 overflow-hidden rounded-lg border border-border bg-[oklch(9.5%_0.003_60/0.94)] shadow-[0_24px_60px_-20px_oklch(0%_0_0/0.9)] backdrop-blur sm:-left-10">
                <div className="flex items-center justify-between border-b border-border px-4 py-2">
                  <span className="eyebrow flex items-center gap-2 text-[9.5px] text-muted-foreground">
                    <Terminal className="h-3 w-3" />
                    sandbox / e2b-7f3a
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-signal-500 shadow-[0_0_6px_var(--color-signal-500)]" />
                </div>
                <LiveLog lines={HERO_LOG} className="px-4 py-3 text-[11px]" />
              </div>
            </div>
          </div>

          {/* Defaults strip: real settings, not marketing numbers */}
          <dl className="relative grid grid-cols-2 border-t border-dashed border-[oklch(95%_0.01_80/0.14)] bg-background/70 backdrop-blur lg:grid-cols-4">
            {[
              ["Sandbox", "E2B microVM, Docker fallback"],
              ["Review cycles", "1 to 10 per task, 3 by default"],
              ["Run time cap", "10 minutes by default"],
              ["Approval pause", "Diffs over 500 changed lines"],
            ].map(([k, v], i) => (
              <div
                key={k}
                className={cn(
                  "px-6 py-4 sm:px-10 xl:px-14",
                  i % 2 === 1 &&
                    "border-l border-dashed border-[oklch(95%_0.01_80/0.14)]",
                  i === 2 &&
                    "max-lg:border-t lg:border-l border-dashed border-[oklch(95%_0.01_80/0.14)]",
                  i === 3 &&
                    "max-lg:border-t border-dashed border-[oklch(95%_0.01_80/0.14)]"
                )}
              >
                <dt className="eyebrow text-[9.5px] text-muted-foreground">
                  {k}
                </dt>
                <dd className="mt-2 text-[13.5px] font-medium text-foreground">
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const LOOP_STEPS = [
  {
    icon: MessageSquareCode,
    title: "Trigger",
    text: "Label an issue or comment @agentsonair with what you want done.",
  },
  {
    icon: Boxes,
    title: "Sandbox",
    text: "A fresh microVM clones the repository and installs its dependencies.",
  },
  {
    icon: Wrench,
    title: "Forge writes",
    text: "The builder agent plans the change, edits the code and runs your tests.",
  },
  {
    icon: ScanSearch,
    title: "Reviewer checks",
    text: "An independent agent reads the diff and the code around it. Blocking findings go back to Forge.",
    loop: true,
  },
  {
    icon: GitPullRequest,
    title: "Pull request",
    text: "A verified PR opens on its own agentsonair/task branch for humans to merge.",
  },
];

function LoopSection() {
  return (
    <section
      id="loop"
      aria-labelledby="loop-title"
      className="scroll-mt-16 py-24 lg:py-32"
    >
      <div className={WRAP}>
        <SectionTitle
          id="loop-title"
          n="02"
          label="The loop"
          title={
            <>
              One issue in, one tested pull request out
              <span className="text-signal-500">.</span>
            </>
          }
          lead="Every task runs the same five steps. The builder and the critic are separate agents, so the code that ships has been checked by something other than the thing that wrote it."
        />

        <div className="relative mt-16">
          {/* signal track with a travelling pulse */}
          <div
            aria-hidden="true"
            className="absolute left-[10%] right-[10%] top-[27px] hidden h-px bg-border lg:block"
          >
            <span className="aoa-travel absolute -top-[3px] h-[7px] w-[7px] rounded-full bg-signal-500 shadow-[0_0_10px_2px_var(--color-signal-500)]" />
          </div>

          <ol className="relative grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {LOOP_STEPS.map((step, i) => {
              const Icon = step.icon;
              return (
                <li
                  key={step.title}
                  className="group flex flex-col rounded-lg border border-border bg-card p-5 transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-stone-600"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background text-signal-400 transition-colors group-hover:border-signal-500/60">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="eyebrow text-[10px] text-muted-foreground">
                      0{i + 1}
                    </span>
                  </div>
                  <h3 className="font-wide mt-5 text-[17px] font-semibold text-foreground">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                    {step.text}
                  </p>
                  {step.loop && (
                    <p className="eyebrow mt-auto pt-4 text-[9.5px] text-signal-300">
                      ↺ back to Forge, up to 10 cycles
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const INSPECTOR_LOG: LogLine[] = [
  { tag: "agent:forge", text: "plan: wrap send() in retry with backoff" },
  { tag: "tool:edit", text: "relay/retry.py  +38 −4" },
  { tag: "tool:edit", text: "relay/worker.py  +6 −2" },
  { tag: "tool:pytest", text: "tests/relay  21 passed in 2.9s", tone: "ok" },
  { tag: "agent:reviewer", text: "1 major finding · sent back to forge" },
  { tag: "agent:forge", text: "re-raise final error · rerunning tests" },
  { tag: "tool:pytest", text: "tests/relay  22 passed in 3.1s", tone: "ok" },
  {
    tag: "agent:reviewer",
    text: "cycle 2 of 3 · reading worker.py",
    tone: "live",
  },
];

const INSPECTOR_STEPS = [
  { label: "Sandbox provisioned", state: "done" },
  { label: "Forge · cycle 1", state: "done" },
  { label: "Reviewer · cycle 1", state: "done" },
  { label: "Forge · cycle 2", state: "done" },
  { label: "Reviewer · cycle 2", state: "live" },
  { label: "Open pull request", state: "todo" },
] as const;

function LiveSection() {
  return (
    <section
      id="live"
      aria-labelledby="live-title"
      className="scroll-mt-16 border-y border-border/60 bg-[oklch(12.4%_0.004_60)] py-24 lg:py-32"
    >
      <div
        className={cn(
          WRAP,
          "grid items-center gap-14 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]"
        )}
      >
        <div>
          <SectionTitle
            id="live-title"
            n="03"
            label="Live runs"
            title={
              <>
                Watch every line as it&apos;s written
                <span className="text-signal-500">.</span>
              </>
            }
            lead="Each task streams its plan, edits and test output to the console as it happens. When the agent is unsure it stops and asks; when it wants to do something risky, an admin approves it first."
          />
          <ul className="mt-8 space-y-3 text-[14px] text-stone-300">
            {[
              "Answer clarifying questions without leaving the run",
              "Approve or reject risky commands, like force pushes",
              "Keep the partial diff when a run halts on a cap",
            ].map((t) => (
              <li key={t} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-signal-500"
                />
                {t}
              </li>
            ))}
          </ul>
        </div>

        <AppFrame path="console / tasks / tsk_7f3a">
          <div className="grid md:grid-cols-[220px_minmax(0,1fr)]">
            <aside className="border-b border-border p-4 md:border-b-0 md:border-r">
              <OnAirLamp label="Running" className="text-[9.5px]" />
              <p className="mt-4 text-[13.5px] font-semibold leading-snug text-foreground">
                Add retry with backoff to the webhook relay
              </p>
              <p className="eyebrow mt-2 text-[9.5px] text-muted-foreground">
                acme/web-platform · #412
              </p>
              <div className="mt-5">
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Task budget</span>
                  <span className="font-mono text-foreground">
                    $1.84 / $5.00
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full w-[37%] rounded-full bg-signal-500" />
                </div>
              </div>
              <ol className="mt-5 space-y-2.5">
                {INSPECTOR_STEPS.map((s) => (
                  <li
                    key={s.label}
                    className="flex items-center gap-2.5 text-[12px]"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-2 w-2 rounded-full",
                        s.state === "done" && "bg-success",
                        s.state === "live" &&
                          "bg-signal-400 shadow-[0_0_8px_var(--color-signal-400)] motion-safe:animate-aoa-blink",
                        s.state === "todo" && "border border-stone-600"
                      )}
                    />
                    <span
                      className={
                        s.state === "todo"
                          ? "text-muted-foreground"
                          : "text-stone-200"
                      }
                    >
                      {s.label}
                    </span>
                  </li>
                ))}
              </ol>
            </aside>
            <div className="flex min-w-0 flex-col bg-[oklch(10.5%_0.003_60)]">
              <div className="eyebrow flex items-center gap-2 border-b border-border px-4 py-2 text-[9.5px] text-muted-foreground">
                <Terminal className="h-3 w-3" /> transcript · streaming
              </div>
              <LiveLog
                lines={INSPECTOR_LOG}
                className="flex-1 px-4 py-4"
                intervalMs={420}
              />
              <div className="m-4 mt-0 rounded-md border border-[oklch(84%_0.15_88/0.35)] bg-[oklch(84%_0.15_88/0.06)] p-3.5">
                <p className="eyebrow text-[9.5px] text-status-waiting">
                  Agent question
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-stone-200">
                  Should the relay give up after 5 attempts, or keep retrying
                  until the 10-minute cap?
                </p>
                <div aria-hidden="true" className="mt-3 flex gap-2">
                  <span className="rounded-md border border-border bg-card px-2.5 py-1.5 text-[11.5px] text-foreground">
                    Stop after 5
                  </span>
                  <span className="rounded-md border border-border bg-card px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                    Reply…
                  </span>
                </div>
              </div>
            </div>
          </div>
        </AppFrame>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const DIFF: { n: number; kind: " " | "+" | "-"; code: string }[] = [
  { n: 9, kind: " ", code: "def send_with_retry(event, attempts=5):" },
  { n: 10, kind: "-", code: "    return send(event)" },
  { n: 10, kind: "+", code: "    for attempt in range(attempts):" },
  { n: 11, kind: "+", code: "        try:" },
  { n: 12, kind: "+", code: "            return send(event)" },
  { n: 13, kind: "+", code: "        except RelayTimeout as err:" },
  { n: 14, kind: "+", code: "            sleep(backoff(attempt))" },
];

function ReviewSection() {
  return (
    <section
      id="review"
      aria-labelledby="review-title"
      className="scroll-mt-16 py-24 lg:py-32"
    >
      <div
        className={cn(
          WRAP,
          "grid items-center gap-14 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]"
        )}
      >
        <AppFrame
          path="github · acme/web-platform · pull/418"
          className="order-2 lg:order-1"
        >
          <div className="border-b border-border px-4 py-2.5 font-mono text-[11.5px] text-muted-foreground">
            relay/retry.py
          </div>
          <div className="overflow-x-auto bg-[oklch(10.5%_0.003_60)] py-2 font-mono text-[12px] leading-[1.75]">
            {DIFF.map((line, i) => (
              <React.Fragment key={i}>
                <div
                  className={cn(
                    "flex min-w-max pr-4",
                    line.kind === "+" && "bg-[oklch(78%_0.13_152/0.09)]",
                    line.kind === "-" && "bg-[oklch(64%_0.21_25/0.12)]"
                  )}
                >
                  <span className="w-10 shrink-0 select-none pr-2 text-right text-stone-600">
                    {line.n}
                  </span>
                  <span
                    className={cn(
                      "w-5 shrink-0 select-none",
                      line.kind === "+" && "text-success",
                      line.kind === "-" && "text-status-failed"
                    )}
                  >
                    {line.kind}
                  </span>
                  <span
                    className={cn(
                      "whitespace-pre",
                      line.kind === "-" ? "text-stone-400" : "text-stone-200"
                    )}
                  >
                    {line.code}
                  </span>
                </div>
                {i === DIFF.length - 1 && <ReviewFinding />}
              </React.Fragment>
            ))}
          </div>
        </AppFrame>

        <div className="order-1 lg:order-2">
          <SectionTitle
            id="review-title"
            n="04"
            label="Code review"
            title={
              <>
                Reviews that read the rest of the repo
                <span className="text-signal-500">.</span>
              </>
            }
            lead="Comment @agentsonair review on any pull request, yours or a teammate's. The reviewer looks past the changed lines to the symbols they touch, ranks each finding from Critical to Info, and suggests the fix inline."
          />
          <p className="mt-5 max-w-xl text-[15.5px] leading-relaxed text-muted-foreground">
            Accept or dismiss a finding and the reviewer remembers. Repeat the
            same call often enough and it becomes a team preference, next to the
            rules you write per organization or per repository.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const GUARDRAILS = [
  {
    icon: CircleDollarSign,
    title: "Spending caps",
    text: "A cap per task and a monthly cap per organization, checked before every cycle.",
    setting: "max_task_cost_cents: 500",
  },
  {
    icon: Timer,
    title: "Time limits",
    text: "Runs stop after 1 to 60 minutes of active work. Waiting on a human doesn't count.",
    setting: "timeout_minutes: 10",
  },
  {
    icon: GitBranch,
    title: "Protected branches",
    text: "Agents only push to their own task branches. Main is never touched.",
    setting: "branch: agentsonair/task-*",
  },
  {
    icon: Hand,
    title: "Approval gates",
    text: "Destructive shell commands, force pushes and large diffs wait for an admin.",
    setting: "large_diff_threshold: 500",
  },
  {
    icon: Globe,
    title: "Network egress",
    text: "Turn the network off after install, allow a list of hosts, or leave it open.",
    setting: "egress: off_after_install",
  },
  {
    icon: ShieldCheck,
    title: "Tenant isolation",
    text: "Every repository, task, log and budget is scoped to one organization.",
    setting: "scope: org",
  },
];

function GuardrailsSection() {
  return (
    <section
      id="guardrails"
      aria-labelledby="guardrails-title"
      className="scroll-mt-16 border-y border-border/60 bg-[oklch(12.4%_0.004_60)] py-24 lg:py-32"
    >
      <div className={WRAP}>
        <div className="flex items-end justify-between gap-10">
          <SectionTitle
            id="guardrails-title"
            n="05"
            label="Guardrails"
            title={
              <>
                Autonomy with the brakes wired in
                <span className="text-signal-500">.</span>
              </>
            }
            lead="Admins set the limits once per organization and tighten them per repository. When an agent hits one, it stops cleanly and keeps its work for you to inspect."
          />
          <Mascot
            mood="alarmed"
            headOnly
            className="hidden h-36 w-auto shrink-0 md:block"
          />
        </div>

        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GUARDRAILS.map((g) => {
            const Icon = g.icon;
            return (
              <li
                key={g.title}
                className="group flex flex-col rounded-lg border border-border bg-card/70 p-6 transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-stone-600"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-md border border-signal-500/30 bg-signal-500/10 text-signal-400">
                  <Icon className="h-5 w-5" />
                </span>
                <h3 className="font-wide mt-5 text-[17px] font-semibold text-foreground">
                  {g.title}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
                  {g.text}
                </p>
                <code className="mt-auto block pt-5 font-mono text-[11.5px] text-stone-400">
                  {g.setting}
                </code>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const STACK = ["Next.js", "FastAPI", "PostgreSQL 16", "Redis", "E2B", "Docker"];

const PROVIDERS = ["Anthropic", "OpenAI", "OpenRouter"];

function SelfHostSection() {
  return (
    <section
      id="self-host"
      aria-labelledby="self-host-title"
      className="scroll-mt-16 py-24 lg:py-32"
    >
      <div className={cn(WRAP, "grid items-center gap-14 lg:grid-cols-2")}>
        <div>
          <SectionTitle
            id="self-host-title"
            n="06"
            label="Open source"
            title={
              <>
                Read every line. Run it on your machines
                <span className="text-signal-500">.</span>
              </>
            }
            lead="The console, the agent engine and the sandbox runner are all in one public repository. Bring your own model keys and keep your code, logs and spend inside your own infrastructure."
          />
          <dl className="mt-8 space-y-4">
            <div>
              <dt className="eyebrow text-[9.5px] text-muted-foreground">
                Model providers
              </dt>
              <dd className="mt-2 flex flex-wrap gap-2">
                {PROVIDERS.map((p) => (
                  <span
                    key={p}
                    className="rounded-[4px] border border-border bg-card px-2.5 py-1 text-[12.5px] text-foreground"
                  >
                    {p}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt className="eyebrow text-[9.5px] text-muted-foreground">
                Stack
              </dt>
              <dd className="mt-2 flex flex-wrap gap-2">
                {STACK.map((s) => (
                  <span
                    key={s}
                    className="rounded-[4px] border border-border px-2.5 py-1 font-mono text-[11.5px] text-stone-300"
                  >
                    {s}
                  </span>
                ))}
              </dd>
            </div>
          </dl>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="mt-9 h-11 px-6"
          >
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              <GitHubMark className="h-4 w-4" />
              View the repository
            </a>
          </Button>
        </div>

        <CopyCommands
          commands={[
            `git clone ${GITHUB_URL}.git`,
            "cd agentsOnAir",
            "docker compose up -d",
            "pnpm install && uv sync --directory apps/agent",
            "pnpm dev",
          ]}
        />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function CloseSection() {
  return (
    <section aria-labelledby="close-title" className="pb-24">
      <div className={WRAP}>
        <div className="aoa-frame bg-blueprint relative overflow-hidden rounded-[2px] bg-[oklch(12.4%_0.004_60)] px-6 py-16 sm:px-12 lg:py-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-48 left-1/2 h-[560px] w-[760px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,oklch(70%_0.195_44/0.18),transparent_62%)]"
          />
          <div className="relative flex flex-col items-center text-center">
            <Mascot headOnly className="aoa-float h-28 w-auto" />
            <h2
              id="close-title"
              className="font-display mt-8 text-[2.8rem] text-bone sm:text-6xl lg:text-[5rem]"
            >
              Put your agents on air<span className="text-signal-500">.</span>
            </h2>
            <p className="mt-5 max-w-lg text-[15.5px] leading-relaxed text-muted-foreground">
              Create a workspace, connect a repository through the GitHub App,
              and assign the first issue.
            </p>
            <div className="mt-9 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
              <Button asChild size="lg" className="group h-11 px-6">
                <Link href="/sign-up">
                  Start a workspace
                  <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="h-11 px-6">
                <Link href="/sign-in">Sign in</Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t border-border/60">
      <div
        className={cn(
          WRAP,
          "flex flex-col gap-8 py-10 md:flex-row md:items-center md:justify-between"
        )}
      >
        <Logo size={28} tagline="autonomous engineering console" />
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-[13px] text-muted-foreground">
            {LANDING_NAV.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="inline-flex min-h-11 items-center underline-offset-4 hover:text-foreground hover:underline"
                >
                  {item.label}
                </a>
              </li>
            ))}
            <li>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 underline-offset-4 hover:text-foreground hover:underline"
              >
                <GitHubMark className="h-3.5 w-3.5" />
                GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div
        className={cn(
          WRAP,
          "flex items-center gap-2 border-t border-border/60 py-5 font-mono text-[11px] text-muted-foreground"
        )}
      >
        <Ban aria-hidden="true" className="h-3.5 w-3.5 text-signal-400" />
        Never pushes to protected branches · Tenant isolated workspaces
      </div>
    </footer>
  );
}

/** The public landing page, served at "/" to signed-out visitors. */
export function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="flex-1">
        <Hero />
        <LoopSection />
        <LiveSection />
        <ReviewSection />
        <GuardrailsSection />
        <SelfHostSection />
        <CloseSection />
      </main>
      <SiteFooter />
    </div>
  );
}

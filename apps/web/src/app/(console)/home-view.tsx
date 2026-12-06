"use client";

import * as React from "react";
import Link from "next/link";
import {
  FolderGit2,
  PlusCircle,
  Play,
  CheckCircle2,
  Clock,
  ArrowRight,
  Cpu,
  Layers,
} from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/brand/mascot";
import { OnAirLamp } from "@/components/brand/on-air-lamp";
import { EmptyState } from "@/components/brand/empty-state";
import { cn } from "@/lib/utils";
import { agentFetchJson, peekAgentCache } from "@/lib/review-api";
import {
  getTaskBadgeProps,
  mapApiTaskToItem,
  type TaskItem,
  type TaskListApiResponse,
} from "@/lib/task-api";

export interface HomeMetrics {
  activeTasks: number;
  awaitingReview: number;
  completedTasks: number;
  connectedRepos: number;
}

export interface HomeViewProps {
  canLoadFromApi?: boolean;
  initialTasks?: TaskItem[];
  initialMetrics?: HomeMetrics;
  getToken?: () => Promise<string | null>;
}

const DEFAULT_METRICS: HomeMetrics = {
  activeTasks: 0,
  awaitingReview: 0,
  completedTasks: 0,
  connectedRepos: 0,
};

// Rules between metric cells: 1 column on phones, 2 on tablets, 4 on desktop.
const METRIC_CELL_BORDERS = [
  "",
  "border-t sm:border-t-0 sm:border-l",
  "border-t lg:border-t-0 lg:border-l",
  "border-t sm:border-l lg:border-t-0",
];

const RECENT_TASKS_PATH = "/api/v1/tasks?limit=5";
const REPO_COUNT_PATH = "/api/v1/repositories?limit=1";

function metricsFromOverview(
  tasksData: TaskListApiResponse,
  reposTotal: number | undefined,
  prev: HomeMetrics
): HomeMetrics {
  const counts = tasksData.counts ?? {};
  return {
    activeTasks:
      (counts.in_progress ?? 0) + (counts.running ?? 0) + (counts.queued ?? 0),
    awaitingReview:
      (counts.awaiting_approval ?? 0) + (counts.awaiting_input ?? 0),
    completedTasks: (counts.completed ?? 0) + (counts.succeeded ?? 0),
    connectedRepos: reposTotal ?? prev.connectedRepos,
  };
}

export function HomeView({
  canLoadFromApi = false,
  initialTasks = [],
  initialMetrics = DEFAULT_METRICS,
  getToken,
}: HomeViewProps) {
  // Paint the last known overview instantly on revisit; the effect below
  // always refetches real data and swaps it in.
  const [cached] = React.useState(() => {
    if (!canLoadFromApi) return undefined;
    const tasksData = peekAgentCache<TaskListApiResponse>(RECENT_TASKS_PATH);
    if (!tasksData) return undefined;
    const repos = peekAgentCache<{ total?: number }>(REPO_COUNT_PATH);
    return {
      tasks: (tasksData.items ?? []).map(mapApiTaskToItem),
      metrics: metricsFromOverview(tasksData, repos?.total, initialMetrics),
    };
  });
  const [recentTasks, setRecentTasks] = React.useState<TaskItem[]>(
    cached?.tasks ?? initialTasks
  );
  const [metrics, setMetrics] = React.useState<HomeMetrics>(
    cached?.metrics ?? initialMetrics
  );
  const [isLoading, setIsLoading] = React.useState(canLoadFromApi && !cached);
  const hasLoadedRef = React.useRef(Boolean(cached));

  React.useEffect(() => {
    if (!canLoadFromApi) {
      return;
    }
    let active = true;

    const loadOverview = async () => {
      if (!hasLoadedRef.current) {
        setIsLoading(true);
      }
      try {
        const [tasksRes, reposRes] = await Promise.all([
          agentFetchJson<TaskListApiResponse>(RECENT_TASKS_PATH, { getToken }),
          agentFetchJson<{ total?: number }>(REPO_COUNT_PATH, { getToken }),
        ]);
        if (!active) return;

        if (tasksRes.ok) {
          const tasksData = tasksRes.data;
          setRecentTasks((tasksData.items ?? []).map(mapApiTaskToItem));
          setMetrics((prev) =>
            metricsFromOverview(
              tasksData,
              reposRes.ok ? (reposRes.data.total ?? 0) : undefined,
              prev
            )
          );
          hasLoadedRef.current = true;
        } else if (reposRes.ok) {
          setMetrics((prev) => ({
            ...prev,
            connectedRepos: reposRes.data.total ?? 0,
          }));
        }
      } catch {
        // Keep clean empty state when engine is unreachable
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    void loadOverview();
    return () => {
      active = false;
    };
  }, [canLoadFromApi, getToken]);

  const isLive = metrics.activeTasks > 0;
  const metricCells: {
    label: string;
    value: number;
    note: React.ReactNode;
    icon: React.ComponentType<{ className?: string }>;
    accent?: boolean;
  }[] = [
    {
      label: "Active Agent Tasks",
      value: metrics.activeTasks,
      icon: Play,
      accent: isLive,
      note: isLive ? (
        <>
          <span className="h-1.5 w-1.5 rounded-full bg-signal-400 shadow-[0_0_6px_var(--color-signal-400)] motion-safe:animate-aoa-blink" />
          Running in E2B microVM
        </>
      ) : (
        "No active sandboxes"
      ),
    },
    {
      label: "Awaiting Review",
      value: metrics.awaitingReview,
      icon: Clock,
      note:
        metrics.awaitingReview > 0
          ? "Ready for human approval"
          : "No tasks awaiting approval",
    },
    {
      label: "Verified Pull Requests",
      value: metrics.completedTasks,
      icon: CheckCircle2,
      note:
        metrics.completedTasks > 0
          ? "Completed autonomous runs"
          : "No completed tasks yet",
    },
    {
      label: "Connected Repos",
      value: metrics.connectedRepos,
      icon: FolderGit2,
      note:
        metrics.connectedRepos > 0
          ? "GitHub App installed"
          : "No repositories connected",
    },
  ];

  return (
    <div className="space-y-10">
      {/* Mission control band: headline, live lamp, mascot, metrics */}
      <section className="aoa-frame bg-blueprint relative overflow-hidden rounded-[2px] bg-[oklch(12.4%_0.004_60)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-32 h-[520px] w-[520px] rounded-full bg-[radial-gradient(circle,oklch(70%_0.195_44/0.14),transparent_62%)]"
        />
        <div className="relative grid gap-8 px-6 pb-8 pt-7 md:px-9 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <OnAirLamp
              live={isLive}
              label={isLive ? "On air" : "Standing by"}
            />
            <h1 className="font-display mt-6 text-[2.6rem] text-bone sm:text-6xl xl:text-[4.25rem]">
              Developer Mission Control
            </h1>
            <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              Autonomous engineering, test execution, and code review in
              isolated microVM sandboxes.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button asChild className="group h-10 px-5">
                <Link href="/tasks?new=1">
                  <PlusCircle className="h-4 w-4 mr-1.5 transition-transform duration-200 group-hover:rotate-90 motion-reduce:transition-none" />
                  New Task
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-10 px-5">
                <Link href="/repositories">
                  <FolderGit2 className="h-4 w-4 mr-1.5" />
                  Manage Repos
                </Link>
              </Button>
            </div>
          </div>
          <Mascot
            mood={isLive ? "live" : "resting"}
            framed
            className="hidden h-[220px] w-auto self-center drop-shadow-[0_24px_40px_rgba(0,0,0,0.55)] lg:block"
          />
        </div>

        {/* Metric strip */}
        <dl className="relative grid grid-cols-1 border-t border-dashed border-[oklch(95%_0.01_80/0.14)] bg-background/70 backdrop-blur sm:grid-cols-2 lg:grid-cols-4">
          {metricCells.map((cell, idx) => {
            const Icon = cell.icon;
            return (
              <div
                key={cell.label}
                className={cn(
                  "flex flex-col gap-3 border-border px-6 py-5 md:px-9",
                  METRIC_CELL_BORDERS[idx]
                )}
              >
                <dt className="eyebrow flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                  <span>{cell.label}</span>
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5",
                      cell.accent
                        ? "text-signal-400"
                        : "text-muted-foreground/70"
                    )}
                  />
                </dt>
                <dd className="space-y-1.5">
                  <div
                    className={cn(
                      "font-display text-5xl tabular-nums",
                      cell.accent ? "text-signal-400" : "text-foreground"
                    )}
                  >
                    {cell.value}
                  </div>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {cell.note}
                  </p>
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      {/* Main Content: Recent Tasks & System Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Tasks List */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-wide text-xl font-bold text-foreground">
              Recent Execution Tasks
            </h2>
            <Link
              href="/tasks"
              className="eyebrow group flex items-center gap-1.5 text-[10px] text-muted-foreground transition-colors hover:text-signal-400"
            >
              View all tasks
              <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>

          <div className="divide-y divide-border rounded-xl border border-border bg-card overflow-hidden">
            {isLoading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading recent tasks...
              </div>
            ) : recentTasks.length === 0 ? (
              <EmptyState
                title="No recent execution tasks yet."
                description="Start a task and the agent's run shows up here, live."
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link href="/tasks?new=1">Start a task</Link>
                  </Button>
                }
              />
            ) : (
              recentTasks.map((task) => {
                const badge = getTaskBadgeProps(task.status);
                return (
                  <Link
                    key={task.id}
                    href={`/tasks/${task.id}`}
                    className="group flex flex-col justify-between gap-3 p-4 transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant={badge.variant} pulse={badge.pulse}>
                          {badge.label}
                        </Badge>
                        <span className="text-xs text-muted-foreground font-mono">
                          {task.repo}
                        </span>
                      </div>
                      <h3 className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-bone">
                        {task.title}
                      </h3>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground font-mono">
                        <span>branch: {task.branch}</span>
                        <span>•</span>
                        <span>duration: {task.duration}</span>
                      </div>
                    </div>

                    <div className="text-xs text-muted-foreground sm:text-right shrink-0">
                      {task.createdAt}
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </div>

        {/* System Architecture and Sandboxes Panel */}
        <div className="space-y-4">
          <h2 className="font-wide text-xl font-bold text-foreground">
            Platform Infrastructure
          </h2>

          <div className="space-y-3">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-signal-400" />
                  Sandbox Execution Runtime
                </CardTitle>
                <CardDescription className="text-xs">
                  Isolated microVM environment with hardware boundary.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/50">
                  <span className="text-muted-foreground">
                    Primary Provider
                  </span>
                  <span className="font-mono font-medium text-foreground">
                    E2B Firecracker microVM
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/50">
                  <span className="text-muted-foreground">Local Fallback</span>
                  <span className="font-mono font-medium text-foreground">
                    Docker Engine
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Timeout Cap</span>
                  <span className="font-mono text-foreground">10 minutes</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Layers className="h-4 w-4 text-stone-300" />
                  Engine Services
                </CardTitle>
                <CardDescription className="text-xs">
                  FastAPI service with LangGraph & Redis Pub/Sub.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/50">
                  <span className="text-muted-foreground">FastAPI Engine</span>
                  <span className="text-signal-400 font-mono font-medium flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-signal-400" />
                    Online (port 8000)
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/50">
                  <span className="text-muted-foreground">Persistence</span>
                  <span className="font-mono text-foreground">
                    PostgreSQL 16 (UUIDv7)
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Queue Broker</span>
                  <span className="font-mono text-foreground">
                    Redis 7 (ARQ Workers)
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

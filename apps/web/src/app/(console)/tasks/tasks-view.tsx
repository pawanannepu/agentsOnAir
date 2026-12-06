"use client";

import * as React from "react";
import { EmptyState } from "@/components/brand/empty-state";
import Link from "next/link";
import {
  PlusCircle,
  ArrowUpRight,
  RotateCcw,
  Trash2,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useBreadcrumbs } from "@/components/layout/breadcrumb-context";
import { agentFetchJson, peekAgentCache } from "@/lib/review-api";
import {
  getTaskBadgeProps,
  mapApiTaskToItem,
  type TaskItem,
  type TaskListApiResponse,
  type TaskStatus,
} from "@/lib/task-api";
import {
  CreateTaskDialog,
  type RepoOption,
} from "@/components/tasks/create-task-dialog";

export type { TaskItem, TaskStatus };

const TASKS_PATH = "/api/v1/tasks?limit=100";

export interface TasksViewProps {
  canLoadFromApi?: boolean;
  defaultOpenCreate?: boolean;
  initialTasks?: TaskItem[];
  initialRepositories?: RepoOption[];
  getToken?: () => Promise<string | null>;
}

export function TasksView({
  canLoadFromApi = false,
  defaultOpenCreate = false,
  initialTasks = [],
  initialRepositories = [],
  getToken,
}: TasksViewProps) {
  // Paint the last known tasks instantly on revisit; the effect below always
  // refetches real data and swaps it in.
  const [cachedTasks] = React.useState(() =>
    canLoadFromApi
      ? peekAgentCache<TaskListApiResponse>(TASKS_PATH)?.items?.map(
          mapApiTaskToItem
        )
      : undefined
  );
  const [tasks, setTasks] = React.useState<TaskItem[]>(
    cachedTasks ?? initialTasks
  );
  const [isLoading, setIsLoading] = React.useState(
    canLoadFromApi && !cachedTasks
  );
  const hasLoadedRef = React.useRef(Boolean(cachedTasks));
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [filterTab, setFilterTab] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(defaultOpenCreate);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const [taskToDelete, setTaskToDelete] = React.useState<TaskItem | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [rerunningTaskId, setRerunningTaskId] = React.useState<string | null>(
    null
  );

  useBreadcrumbs([{ label: "Tasks" }]);

  React.useEffect(() => {
    if (!canLoadFromApi) {
      return;
    }
    let active = true;

    const loadTasks = async () => {
      // Only show the skeleton before the first data; later reloads are quiet.
      if (!hasLoadedRef.current) {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const res = await agentFetchJson<TaskListApiResponse>(TASKS_PATH, {
          getToken,
        });
        if (!res.ok) {
          if (active) {
            const msg =
              res.status === 403
                ? "Organization access denied."
                : res.message || `Failed to load tasks (${res.status}).`;
            setLoadError(msg);
            toast.error(msg);
          }
          return;
        }
        if (active) {
          setTasks((res.data.items ?? []).map(mapApiTaskToItem));
          hasLoadedRef.current = true;
        }
      } catch {
        if (active) {
          const msg = "Unable to reach agent engine to load tasks.";
          setLoadError(msg);
          toast.error(msg);
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    void loadTasks();
    return () => {
      active = false;
    };
  }, [canLoadFromApi, getToken, reloadNonce]);

  const filteredTasks = React.useMemo(() => {
    return tasks.filter((task) => {
      const matchesTab =
        filterTab === "all" ||
        (filterTab === "running" &&
          (task.status === "running" || task.status === "in_progress")) ||
        (filterTab === "awaiting" &&
          (task.status === "awaiting_approval" ||
            task.status === "awaiting_input")) ||
        (filterTab === "succeeded" &&
          (task.status === "succeeded" || task.status === "completed")) ||
        (filterTab === "failed" && task.status === "failed");

      const matchesSearch =
        search === "" ||
        task.title.toLowerCase().includes(search.toLowerCase()) ||
        task.repo.toLowerCase().includes(search.toLowerCase()) ||
        task.branch.toLowerCase().includes(search.toLowerCase());

      return matchesTab && matchesSearch;
    });
  }, [tasks, filterTab, search]);

  const hasRunningTasks = React.useMemo(
    () =>
      tasks.some(
        (task) => task.status === "running" || task.status === "in_progress"
      ),
    [tasks]
  );

  const emptyMessage =
    tasks.length === 0 && filterTab === "all" && search === ""
      ? "No agent tasks yet. Connect a repository or create a task to get started."
      : "No agent tasks found matching your filter.";

  const isTaskActive = (status: TaskStatus): boolean =>
    status === "queued" ||
    status === "running" ||
    status === "in_progress" ||
    status === "awaiting_input" ||
    status === "awaiting_approval";

  const canRerunTask = (status: TaskStatus): boolean =>
    status === "failed" || status === "cancelled";

  const handleRerunTask = async (task: TaskItem) => {
    if (rerunningTaskId === task.id) {
      return;
    }
    if (!canLoadFromApi) {
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: "queued" } : t))
      );
      toast.success(`Re-queued "${task.title}" for execution.`);
      return;
    }

    setRerunningTaskId(task.id);
    try {
      const res = await agentFetchJson<{ task_id: string; status: string }>(
        `/api/v1/tasks/${task.id}/rerun`,
        { method: "POST", getToken }
      );
      if (!res.ok) {
        toast.error(res.message || `Failed to re-run task (${res.status}).`);
        return;
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: "queued" } : t))
      );
      toast.success(`Re-queued "${task.title}" for execution.`);
      setReloadNonce((n) => n + 1);
    } catch {
      toast.error("Unable to reach agent engine to re-run task.");
    } finally {
      setRerunningTaskId((curr) => (curr === task.id ? null : curr));
    }
  };

  const handleConfirmDelete = async () => {
    if (!taskToDelete || isDeleting) {
      return;
    }
    const targetId = taskToDelete.id;
    if (!canLoadFromApi) {
      setTasks((prev) => prev.filter((t) => t.id !== targetId));
      setTaskToDelete(null);
      setDeleteError(null);
      toast.success("Task deleted.");
      return;
    }

    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await agentFetchJson<{ task_id: string; status: string }>(
        `/api/v1/tasks/${targetId}`,
        { method: "DELETE", getToken }
      );
      if (!res.ok) {
        const message = res.message || `Failed to delete task (${res.status}).`;
        setDeleteError(message);
        toast.error(message);
        return;
      }
      setTasks((prev) => prev.filter((t) => t.id !== targetId));
      setTaskToDelete(null);
      toast.success("Task deleted.");
    } catch {
      const message = "Unable to reach agent engine to delete task.";
      setDeleteError(message);
      toast.error(message);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header with Title and Create Button */}
      <div className="flex flex-col justify-between gap-5 border-b border-dashed border-[oklch(95%_0.01_80/0.14)] pb-7 sm:items-start lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-[2.4rem] text-bone lg:text-[3.1rem]">
            Agent Tasks
          </h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
            Monitor autonomous tasks, sandbox runs, and review statuses across
            all connected repositories.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => setCreateOpen(true)}
          className="group gap-1.5 shrink-0"
        >
          <PlusCircle className="h-4 w-4 transition-transform duration-200 group-hover:rotate-90 motion-reduce:transition-none" />
          <span>New Task</span>
        </Button>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col justify-between gap-3 pt-2 xl:flex-row xl:items-center">
        <Tabs
          value={filterTab}
          onValueChange={setFilterTab}
          className="min-w-0"
        >
          <TabsList className="bg-muted/60">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="running" className="gap-1.5">
              <span>Running</span>
              {hasRunningTasks && (
                <span
                  aria-hidden="true"
                  data-testid="running-tasks-dot"
                  className="h-1.5 w-1.5 rounded-full bg-signal-400"
                />
              )}
            </TabsTrigger>
            <TabsTrigger value="awaiting">Needs Review</TabsTrigger>
            <TabsTrigger value="succeeded">Succeeded</TabsTrigger>
            <TabsTrigger value="failed">Failed</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="relative w-full xl:w-72">
          <Input
            placeholder="Search by title, repo, or branch..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 text-xs"
          />
        </div>
      </div>

      {/* Tasks Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[120px]">Status</TableHead>
              <TableHead>Task Title</TableHead>
              <TableHead className="hidden md:table-cell">Repository</TableHead>
              <TableHead className="hidden lg:table-cell">Branch</TableHead>
              <TableHead className="hidden sm:table-cell">Duration</TableHead>
              <TableHead className="text-right">Created</TableHead>
              <TableHead className="w-[96px] text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="h-32 text-center text-muted-foreground"
                >
                  Loading agent tasks...
                </TableCell>
              </TableRow>
            ) : loadError ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="h-32 text-center text-destructive text-xs"
                >
                  {loadError}
                </TableCell>
              </TableRow>
            ) : filteredTasks.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="text-center text-muted-foreground"
                >
                  <EmptyState
                    title={emptyMessage}
                    mood={tasks.length === 0 ? "resting" : "lost"}
                    className="py-8"
                  />
                </TableCell>
              </TableRow>
            ) : (
              filteredTasks.map((task) => {
                const badge = getTaskBadgeProps(task.status);
                return (
                  <TableRow key={task.id} className="group">
                    <TableCell>
                      <Badge variant={badge.variant} pulse={badge.pulse}>
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      <Link
                        href={`/tasks/${task.id}`}
                        className="flex items-center gap-1.5 hover:text-signal-400 transition-colors"
                      >
                        <span className="truncate max-w-md">{task.title}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-signal-400 shrink-0" />
                      </Link>
                    </TableCell>
                    <TableCell className="hidden md:table-cell font-mono text-xs text-muted-foreground">
                      {task.repo}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell font-mono text-xs text-muted-foreground">
                      {task.branch}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell font-mono text-xs text-muted-foreground">
                      {task.duration}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {task.createdAt}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        {canRerunTask(task.status) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={rerunningTaskId === task.id}
                            onClick={() => void handleRerunTask(task)}
                            aria-label={`Re-run task ${task.title}`}
                            title="Re-run task"
                            className="h-7 w-7 p-0 text-signal-400 hover:text-signal-300 hover:bg-signal-500/10"
                          >
                            {rerunningTaskId === task.id ? (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <RotateCcw
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            )}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDeleteError(null);
                            setTaskToDelete(task);
                          }}
                          aria-label={`Delete task ${task.title}`}
                          title="Delete task"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <CreateTaskDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        canLoadFromApi={canLoadFromApi}
        initialRepositories={initialRepositories}
        getToken={getToken}
        onTaskCreated={() => setReloadNonce((n) => n + 1)}
      />

      <Dialog
        open={taskToDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isDeleting) {
            setTaskToDelete(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-rose-400" aria-hidden="true" />
              <span>Delete Task</span>
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{" "}
              <span className="font-medium text-foreground">
                &ldquo;{taskToDelete?.title}&rdquo;
              </span>
              ? This removes the task from your workspace task list.
              {taskToDelete && isTaskActive(taskToDelete.status)
                ? " This task is currently active and its execution will be cancelled."
                : ""}
            </DialogDescription>
          </DialogHeader>

          {deleteError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{deleteError}</span>
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDeleting}
              onClick={() => {
                setTaskToDelete(null);
                setDeleteError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
              className="gap-1.5"
            >
              {isDeleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isDeleting ? "Deleting..." : "Delete Task"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

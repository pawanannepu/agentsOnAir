"use client";

import * as React from "react";
import Link from "next/link";
import { PlusCircle, ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useBreadcrumbs } from "@/components/layout/breadcrumb-context";
import { agentFetchJson } from "@/lib/review-api";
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
  const [tasks, setTasks] = React.useState<TaskItem[]>(initialTasks);
  const [isLoading, setIsLoading] = React.useState(canLoadFromApi);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [filterTab, setFilterTab] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(defaultOpenCreate);
  const [reloadNonce, setReloadNonce] = React.useState(0);

  useBreadcrumbs([{ label: "Tasks" }]);

  React.useEffect(() => {
    if (!canLoadFromApi) {
      return;
    }
    let active = true;

    const loadTasks = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await agentFetchJson<TaskListApiResponse>(
          "/api/v1/tasks?limit=100",
          { getToken }
        );
        if (!res.ok) {
          if (active) {
            setLoadError(
              res.status === 403
                ? "Organization access denied."
                : res.message || `Failed to load tasks (${res.status}).`
            );
          }
          return;
        }
        if (active) {
          setTasks((res.data.items ?? []).map(mapApiTaskToItem));
        }
      } catch {
        if (active) {
          setLoadError("Unable to reach agent engine to load tasks.");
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

  return (
    <div className="space-y-6">
      {/* Header with Title and Create Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Agent Tasks
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
        <Tabs value={filterTab} onValueChange={setFilterTab}>
          <TabsList className="bg-muted/60">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="running" className="gap-1.5">
              <span>Running</span>
              {hasRunningTasks && (
                <span
                  aria-hidden="true"
                  data-testid="running-tasks-dot"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                />
              )}
            </TabsTrigger>
            <TabsTrigger value="awaiting">Needs Review</TabsTrigger>
            <TabsTrigger value="succeeded">Succeeded</TabsTrigger>
            <TabsTrigger value="failed">Failed</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="relative w-full sm:w-72">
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="h-32 text-center text-muted-foreground"
                >
                  Loading agent tasks...
                </TableCell>
              </TableRow>
            ) : loadError ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="h-32 text-center text-destructive text-xs"
                >
                  {loadError}
                </TableCell>
              </TableRow>
            ) : filteredTasks.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="h-32 text-center text-muted-foreground"
                >
                  {emptyMessage}
                </TableCell>
              </TableRow>
            ) : (
              filteredTasks.map((task) => {
                const badge = getTaskBadgeProps(task.status);
                return (
                  <TableRow key={task.id} className="group cursor-pointer">
                    <TableCell>
                      <Badge variant={badge.variant} pulse={badge.pulse}>
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      <Link
                        href={`/tasks/${task.id}`}
                        className="flex items-center gap-1.5 hover:text-emerald-400 transition-colors"
                      >
                        <span className="truncate max-w-md">{task.title}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-emerald-400 shrink-0" />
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
    </div>
  );
}

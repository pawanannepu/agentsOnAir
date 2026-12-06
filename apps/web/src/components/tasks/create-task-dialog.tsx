"use client";

import * as React from "react";
import Link from "next/link";
import { FolderGit2, Loader2, PlusCircle, AlertCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";

export interface RepoOption {
  id: string;
  full_name: string;
  default_branch: string;
}

export interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canLoadFromApi?: boolean;
  initialRepositories?: RepoOption[];
  getToken?: () => Promise<string | null>;
  onTaskCreated?: (created: { id: string; status: string }) => void;
}

interface FormErrors {
  repoId?: string;
  title?: string;
  baseBranch?: string;
  description?: string;
  submit?: string;
}

export function CreateTaskDialog({
  open,
  onOpenChange,
  canLoadFromApi = false,
  initialRepositories = [],
  getToken,
  onTaskCreated,
}: CreateTaskDialogProps) {
  const [repositories, setRepositories] =
    React.useState<RepoOption[]>(initialRepositories);
  const [isLoadingRepos, setIsLoadingRepos] = React.useState(false);
  const [reposError, setReposError] = React.useState<string | null>(null);

  const [repoId, setRepoId] = React.useState<string>(
    initialRepositories[0]?.id ?? ""
  );
  const [title, setTitle] = React.useState("");
  const [baseBranch, setBaseBranch] = React.useState(
    initialRepositories[0]?.default_branch ?? "main"
  );
  const [branchEdited, setBranchEdited] = React.useState(false);
  const [description, setDescription] = React.useState("");
  const [errors, setErrors] = React.useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const repoRef = React.useRef<HTMLSelectElement>(null);
  const titleRef = React.useRef<HTMLInputElement>(null);
  const branchRef = React.useRef<HTMLInputElement>(null);
  const descriptionRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (!open || !canLoadFromApi) {
      return;
    }
    let active = true;

    const loadRepos = async () => {
      setIsLoadingRepos(true);
      setReposError(null);
      try {
        const res = await agentFetchJson<{ items?: RepoOption[] }>(
          "/api/v1/repositories?limit=100",
          { getToken }
        );
        if (!active) return;
        if (!res.ok) {
          setReposError(
            res.message || `Failed to load repositories (${res.status}).`
          );
          return;
        }
        const items = res.data.items ?? [];
        setRepositories(items);
        if (items.length > 0) {
          const first = items[0]!;
          setRepoId((prev) => prev || first.id);
          setBaseBranch((prev) =>
            branchEdited ? prev : first.default_branch || "main"
          );
        }
      } catch {
        if (active) {
          setReposError("Unable to reach agent engine to load repositories.");
        }
      } finally {
        if (active) {
          setIsLoadingRepos(false);
        }
      }
    };

    void loadRepos();
    return () => {
      active = false;
    };
  }, [open, canLoadFromApi, getToken, branchEdited]);

  const resetForm = React.useCallback(() => {
    setTitle("");
    setDescription("");
    setBranchEdited(false);
    setErrors({});
    const firstRepo = repositories[0];
    setRepoId(firstRepo?.id ?? "");
    setBaseBranch(firstRepo?.default_branch ?? "main");
  }, [repositories]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setErrors({});
    }
    onOpenChange(nextOpen);
  };

  const handleRepoChange = (nextRepoId: string) => {
    setRepoId(nextRepoId);
    setErrors((prev) => ({ ...prev, repoId: undefined, submit: undefined }));
    if (!branchEdited) {
      const selected = repositories.find((r) => r.id === nextRepoId);
      if (selected?.default_branch) {
        setBaseBranch(selected.default_branch);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const nextErrors: FormErrors = {};
    if (!repoId.trim()) {
      nextErrors.repoId = "Select a connected repository.";
    }
    if (!title.trim()) {
      nextErrors.title = "Enter a short task title.";
    }
    if (!baseBranch.trim()) {
      nextErrors.baseBranch = "Specify a target base branch.";
    }
    if (!description.trim()) {
      nextErrors.description = "Describe what the autonomous agent should do.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.repoId) {
        repoRef.current?.focus();
      } else if (nextErrors.title) {
        titleRef.current?.focus();
      } else if (nextErrors.baseBranch) {
        branchRef.current?.focus();
      } else if (nextErrors.description) {
        descriptionRef.current?.focus();
      }
      return;
    }

    setIsSubmitting(true);
    setErrors({});
    try {
      const res = await agentFetchJson<{ id: string; status: string }>(
        "/api/v1/tasks",
        {
          method: "POST",
          body: {
            repo_id: repoId,
            title: title.trim(),
            description: description.trim(),
            base_branch: baseBranch.trim(),
          },
          getToken,
        }
      );

      if (!res.ok) {
        setErrors({
          submit: res.message || `Failed to create task (${res.status}).`,
        });
        toast.error(res.message || "Failed to create task.");
        return;
      }

      toast.success("Task created and queued for execution.");
      resetForm();
      onOpenChange(false);
      onTaskCreated?.(res.data);
    } catch {
      const msg = "Unable to reach agent engine to create task.";
      setErrors({ submit: msg });
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasRepos = repositories.length > 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PlusCircle className="h-4 w-4 text-signal-400" />
            <span>New Autonomous Task</span>
          </DialogTitle>
          <DialogDescription>
            Queue an autonomous engineering task in an isolated sandbox for a
            connected repository.
          </DialogDescription>
        </DialogHeader>

        {isLoadingRepos ? (
          <div className="flex items-center gap-2 py-8 justify-center text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading connected repositories...</span>
          </div>
        ) : reposError ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{reposError}</span>
          </div>
        ) : !hasRepos ? (
          <div className="rounded-lg border border-border bg-muted/30 p-5 text-center space-y-3">
            <FolderGit2 className="h-7 w-7 text-stone-300 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No repositories connected yet
              </p>
              <p className="text-xs text-muted-foreground">
                Connect a GitHub repository first so the agent has a codebase to
                work in.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button asChild size="sm">
                <Link
                  href="/repositories"
                  onClick={() => handleOpenChange(false)}
                >
                  Go to Repositories
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="new-task-repo"
                className="block text-xs font-medium text-foreground"
              >
                Repository <span aria-hidden="true">*</span>
              </label>
              <select
                ref={repoRef}
                id="new-task-repo"
                name="repo_id"
                required
                value={repoId}
                onChange={(e) => handleRepoChange(e.target.value)}
                aria-invalid={errors.repoId ? "true" : undefined}
                aria-describedby={
                  errors.repoId ? "new-task-repo-error" : undefined
                }
                className="flex h-9 w-full cursor-pointer rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors duration-150 hover:border-stone-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.full_name}
                  </option>
                ))}
              </select>
              {errors.repoId && (
                <p
                  id="new-task-repo-error"
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {errors.repoId}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label
                  htmlFor="new-task-title"
                  className="block text-xs font-medium text-foreground"
                >
                  Task Title <span aria-hidden="true">*</span>
                </label>
                <Input
                  ref={titleRef}
                  id="new-task-title"
                  name="title"
                  required
                  maxLength={255}
                  autoFocus
                  placeholder="e.g. fix(auth): handle expired refresh token"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (errors.title) {
                      setErrors((prev) => ({ ...prev, title: undefined }));
                    }
                  }}
                  aria-invalid={errors.title ? "true" : undefined}
                  aria-describedby={
                    errors.title ? "new-task-title-error" : undefined
                  }
                />
                {errors.title && (
                  <p
                    id="new-task-title-error"
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {errors.title}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="new-task-branch"
                  className="block text-xs font-medium text-foreground"
                >
                  Base Branch <span aria-hidden="true">*</span>
                </label>
                <Input
                  ref={branchRef}
                  id="new-task-branch"
                  name="base_branch"
                  required
                  placeholder="main"
                  value={baseBranch}
                  onChange={(e) => {
                    setBranchEdited(true);
                    setBaseBranch(e.target.value);
                    if (errors.baseBranch) {
                      setErrors((prev) => ({ ...prev, baseBranch: undefined }));
                    }
                  }}
                  aria-invalid={errors.baseBranch ? "true" : undefined}
                  aria-describedby={
                    errors.baseBranch ? "new-task-branch-error" : undefined
                  }
                  className="font-mono text-xs"
                />
                {errors.baseBranch && (
                  <p
                    id="new-task-branch-error"
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {errors.baseBranch}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="new-task-description"
                className="block text-xs font-medium text-foreground"
              >
                Instructions <span aria-hidden="true">*</span>
              </label>
              <Textarea
                ref={descriptionRef}
                id="new-task-description"
                name="description"
                required
                rows={4}
                placeholder="Describe the bug fix, feature, or test suite the agent should implement and verify..."
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (errors.description) {
                    setErrors((prev) => ({ ...prev, description: undefined }));
                  }
                }}
                aria-invalid={errors.description ? "true" : undefined}
                aria-describedby={
                  errors.description ? "new-task-description-error" : undefined
                }
              />
              {errors.description && (
                <p
                  id="new-task-description-error"
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {errors.description}
                </p>
              )}
            </div>

            {errors.submit && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {errors.submit}
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Creating Task...</span>
                  </>
                ) : (
                  <span>Create Task</span>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

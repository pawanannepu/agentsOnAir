"use client";

import * as React from "react";
import { AlertCircle, FolderGit2, Loader2, ShieldAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import type { GuardrailPolicyDto } from "@/app/(console)/repositories/repositories-view";

export interface ConnectedRepositoryDto {
  id: string;
  name: string;
  full_name: string;
  default_branch: string;
  is_private: boolean;
  active_tasks?: number;
  effective_policy?: GuardrailPolicyDto;
}

export interface ConnectRepositoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canLoadFromApi?: boolean;
  isAdmin?: boolean;
  getToken?: () => Promise<string | null>;
  onConnected?: (repo: ConnectedRepositoryDto) => void;
}

interface FormErrors {
  fullName?: string;
  defaultBranch?: string;
  submit?: string;
}

function normalizeOwnerRepo(raw: string): string | null {
  let cleaned = raw.trim().replace(/^\/+|\/+$/g, "");
  if (cleaned.startsWith("https://github.com/")) {
    cleaned = cleaned
      .slice("https://github.com/".length)
      .replace(/^\/+|\/+$/g, "");
  } else if (cleaned.startsWith("http://github.com/")) {
    cleaned = cleaned
      .slice("http://github.com/".length)
      .replace(/^\/+|\/+$/g, "");
  }
  if (cleaned.endsWith(".git")) {
    cleaned = cleaned.slice(0, -4);
  }
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length !== 2) {
    return null;
  }
  return `${parts[0]}/${parts[1]}`;
}

export function ConnectRepositoryDialog({
  open,
  onOpenChange,
  canLoadFromApi = false,
  isAdmin = true,
  getToken,
  onConnected,
}: ConnectRepositoryDialogProps) {
  const [fullName, setFullName] = React.useState("");
  const [defaultBranch, setDefaultBranch] = React.useState("main");
  const [isPrivate, setIsPrivate] = React.useState(true);
  const [errors, setErrors] = React.useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const fullNameRef = React.useRef<HTMLInputElement>(null);
  const branchRef = React.useRef<HTMLInputElement>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setErrors({});
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const nextErrors: FormErrors = {};
    const normalized = normalizeOwnerRepo(fullName);
    if (!fullName.trim()) {
      nextErrors.fullName =
        "Enter a repository in owner/repo format or GitHub URL.";
    } else if (!normalized) {
      nextErrors.fullName = "Repository must be in 'owner/repo' format.";
    }
    if (!defaultBranch.trim()) {
      nextErrors.defaultBranch = "Enter a default branch name.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.fullName) {
        fullNameRef.current?.focus();
      } else if (nextErrors.defaultBranch) {
        branchRef.current?.focus();
      }
      return;
    }

    if (!canLoadFromApi) {
      const mockRepo: ConnectedRepositoryDto = {
        id: `repo_${Date.now()}`,
        name: normalized!.split("/")[1]!,
        full_name: normalized!,
        default_branch: defaultBranch.trim(),
        is_private: isPrivate,
        active_tasks: 0,
      };
      toast.success(`Connected ${mockRepo.full_name}.`);
      setFullName("");
      setDefaultBranch("main");
      setIsPrivate(true);
      setErrors({});
      onOpenChange(false);
      onConnected?.(mockRepo);
      return;
    }

    setIsSubmitting(true);
    setErrors({});
    try {
      const res = await agentFetchJson<ConnectedRepositoryDto>(
        "/api/v1/repositories",
        {
          method: "POST",
          body: {
            full_name: normalized,
            default_branch: defaultBranch.trim(),
            is_private: isPrivate,
          },
          getToken,
        }
      );

      if (!res.ok) {
        const msg =
          res.status === 403
            ? "Organization admin role is required to connect repositories."
            : res.message || `Failed to connect repository (${res.status}).`;
        setErrors({ submit: msg });
        toast.error(msg);
        return;
      }

      toast.success(`Connected ${res.data.full_name}.`);
      setFullName("");
      setDefaultBranch("main");
      setIsPrivate(true);
      setErrors({});
      onOpenChange(false);
      onConnected?.(res.data);
    } catch {
      const msg = "Unable to reach agent engine to connect repository.";
      setErrors({ submit: msg });
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderGit2 className="h-4 w-4 text-blue-400" />
            <span>Connect Repository</span>
          </DialogTitle>
          <DialogDescription>
            Authorize a GitHub repository for autonomous engineering tasks,
            guardrails, and pull request reviews.
          </DialogDescription>
        </DialogHeader>

        {canLoadFromApi && !isAdmin ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-200">
              <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium">Admin permission required</p>
                <p className="text-amber-200/80">
                  Only organization administrators can connect or configure
                  repositories. Ask an admin to connect this repository.
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenChange(false)}
              >
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="connect-repo-name"
                className="block text-xs font-medium text-foreground"
              >
                Repository (owner/repo or GitHub URL){" "}
                <span aria-hidden="true">*</span>
              </label>
              <Input
                ref={fullNameRef}
                id="connect-repo-name"
                name="full_name"
                required
                autoFocus
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="e.g. acme/web-platform or https://github.com/acme/web-platform"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (errors.fullName) {
                    setErrors((prev) => ({ ...prev, fullName: undefined }));
                  }
                }}
                aria-invalid={errors.fullName ? "true" : undefined}
                aria-describedby={
                  errors.fullName ? "connect-repo-name-error" : undefined
                }
                className="font-mono text-xs"
              />
              {errors.fullName && (
                <p
                  id="connect-repo-name-error"
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {errors.fullName}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="connect-repo-branch"
                  className="block text-xs font-medium text-foreground"
                >
                  Default Branch <span aria-hidden="true">*</span>
                </label>
                <Input
                  ref={branchRef}
                  id="connect-repo-branch"
                  name="default_branch"
                  required
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="main"
                  value={defaultBranch}
                  onChange={(e) => {
                    setDefaultBranch(e.target.value);
                    if (errors.defaultBranch) {
                      setErrors((prev) => ({
                        ...prev,
                        defaultBranch: undefined,
                      }));
                    }
                  }}
                  aria-invalid={errors.defaultBranch ? "true" : undefined}
                  aria-describedby={
                    errors.defaultBranch
                      ? "connect-repo-branch-error"
                      : undefined
                  }
                  className="font-mono text-xs"
                />
                {errors.defaultBranch && (
                  <p
                    id="connect-repo-branch-error"
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {errors.defaultBranch}
                  </p>
                )}
              </div>

              <fieldset className="space-y-1.5">
                <legend className="text-xs font-medium text-foreground">
                  Visibility
                </legend>
                <div className="flex items-center gap-4 h-9">
                  <label
                    htmlFor="connect-repo-private"
                    className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer"
                  >
                    <input
                      id="connect-repo-private"
                      type="radio"
                      name="visibility"
                      value="private"
                      checked={isPrivate}
                      onChange={() => setIsPrivate(true)}
                      className="accent-emerald-400 cursor-pointer"
                    />
                    <span>Private</span>
                  </label>
                  <label
                    htmlFor="connect-repo-public"
                    className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer"
                  >
                    <input
                      id="connect-repo-public"
                      type="radio"
                      name="visibility"
                      value="public"
                      checked={!isPrivate}
                      onChange={() => setIsPrivate(false)}
                      className="accent-emerald-400 cursor-pointer"
                    />
                    <span>Public</span>
                  </label>
                </div>
              </fieldset>
            </div>

            {errors.submit && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errors.submit}</span>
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
                    <span>Connecting...</span>
                  </>
                ) : (
                  <span>Connect Repository</span>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

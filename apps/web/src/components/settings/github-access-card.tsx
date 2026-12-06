"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderGit2,
  Loader2,
  Trash2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";

export interface GitHubTokenStatusDto {
  configured: boolean;
  has_env_fallback: boolean;
  key_version?: number | null;
  updated_at?: string | null;
}

export interface GitHubAccessCardProps {
  canPersistToApi?: boolean;
  getToken?: () => Promise<string | null>;
}

export function GitHubAccessCard({
  canPersistToApi = false,
  getToken,
}: GitHubAccessCardProps) {
  const [status, setStatus] = React.useState<GitHubTokenStatusDto>({
    configured: false,
    has_env_fallback: false,
  });
  const [isLoading, setIsLoading] = React.useState(canPersistToApi);
  const [tokenInput, setTokenInput] = React.useState("");
  const [revealed, setRevealed] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [isRemoving, setIsRemoving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    const loadStatus = async () => {
      setIsLoading(true);
      try {
        const res = await agentFetchJson<GitHubTokenStatusDto>(
          "/api/v1/organizations/github-token",
          { getToken }
        );
        if (
          res.ok &&
          res.data &&
          typeof res.data.configured === "boolean" &&
          active
        ) {
          setStatus(res.data);
        }
      } catch {
        // Non-blocking initial load
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken]);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (cleaned.length < 8 || /\s/.test(cleaned)) {
      setErrorMsg(
        "Enter a valid GitHub token (at least 8 characters, no spaces)."
      );
      inputRef.current?.focus();
      return;
    }

    if (!canPersistToApi) {
      setStatus((prev) => ({
        ...prev,
        configured: true,
        key_version: (prev.key_version ?? 0) + 1,
      }));
      setTokenInput("");
      setErrorMsg(null);
      toast.success("GitHub token saved.");
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await agentFetchJson<GitHubTokenStatusDto>(
        "/api/v1/organizations/github-token",
        {
          method: "PUT",
          getToken,
          body: { token: cleaned },
        }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to save GitHub token.");
        return;
      }
      setStatus(res.data);
      setTokenInput("");
      setRevealed(false);
      toast.success("GitHub token encrypted and saved.");
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!canPersistToApi) {
      setStatus((prev) => ({ ...prev, configured: false }));
      toast.success("GitHub token removed.");
      return;
    }
    setIsRemoving(true);
    try {
      const res = await agentFetchJson<GitHubTokenStatusDto>(
        "/api/v1/organizations/github-token",
        { method: "DELETE", getToken }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to remove GitHub token.");
        return;
      }
      setStatus(res.data);
      toast.success("GitHub token removed.");
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <FolderGit2 className="h-4 w-4 text-stone-300" />
              GitHub Repository Access (Optional PAT)
            </CardTitle>
            <CardDescription className="text-xs">
              Public GitHub repos clone without a token. Add a GitHub Personal
              Access Token (repo scope) to clone private repos, push branches,
              and open real Pull Requests.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {status.configured ? (
              <Badge variant="succeeded" className="text-[11px]">
                <CheckCircle2 className="h-3 w-3" />
                Configured
                {status.key_version ? ` · v${status.key_version}` : ""}
              </Badge>
            ) : status.has_env_fallback ? (
              <Badge variant="outline" className="text-[11px]">
                Server Env Configured
              </Badge>
            ) : (
              <Badge variant="queued" className="text-[11px]">
                Public repos only
              </Badge>
            )}
            {status.configured && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isRemoving}
                onClick={() => void handleRemove()}
                aria-label="Remove GitHub token"
                className="h-7 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
              >
                {isRemoving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                <span>Remove</span>
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading GitHub access configuration...</span>
          </div>
        ) : (
          <form onSubmit={handleSave} noValidate className="space-y-1.5">
            <label
              htmlFor="github-pat-input"
              className="block text-xs font-medium text-foreground"
            >
              GitHub Personal Access Token
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Input
                  ref={inputRef}
                  id="github-pat-input"
                  name="github_pat"
                  type={revealed ? "text" : "password"}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={tokenInput}
                  onChange={(e) => {
                    setTokenInput(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder={
                    status.configured
                      ? "Enter new token to rotate..."
                      : "github_pat_... or ghp_..."
                  }
                  aria-invalid={errorMsg ? "true" : undefined}
                  aria-describedby={errorMsg ? "github-pat-error" : undefined}
                  className="pr-9 font-mono text-xs"
                />
                <button
                  type="button"
                  aria-pressed={revealed}
                  aria-label={
                    revealed ? "Hide GitHub token" : "Show GitHub token"
                  }
                  onClick={() => setRevealed((r) => !r)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {revealed ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={isSaving}
                className="shrink-0"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>
                    {status.configured ? "Rotate Token" : "Save Token"}
                  </span>
                )}
              </Button>
            </div>
            {errorMsg && (
              <p
                id="github-pat-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {errorMsg}
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

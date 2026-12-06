"use client";

import * as React from "react";
import {
  CheckCircle2,
  Container,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import { cn } from "@/lib/utils";

export type SandboxProviderType = "docker" | "e2b" | "remote_http";

export interface SandboxProviderStatusDto {
  provider: SandboxProviderType;
  label: string;
  category: "local" | "external";
  configured: boolean;
  has_env_fallback: boolean;
  key_version?: number | null;
  updated_at?: string | null;
  docker_image?: string | null;
  template_id?: string | null;
  endpoint_url?: string | null;
}

export interface SandboxProvidersStatusResponseDto {
  active_provider: SandboxProviderType;
  docker_image: string;
  providers: SandboxProviderStatusDto[];
}

interface TestSandboxResponseDto {
  provider: SandboxProviderType;
  ok: boolean;
  message: string;
}

export interface SandboxProviderSectionProps {
  provider: SandboxProviderType;
  onProviderChange: (next: SandboxProviderType) => void;
  canPersistToApi?: boolean;
  getToken?: () => Promise<string | null>;
}

const DEFAULT_DOCKER_IMAGE = "node:22-bookworm";

export function SandboxProviderSection({
  provider,
  onProviderChange,
  canPersistToApi = false,
  getToken,
}: SandboxProviderSectionProps) {
  const [statuses, setStatuses] = React.useState<SandboxProviderStatusDto[]>(
    []
  );
  const [isLoading, setIsLoading] = React.useState(canPersistToApi);
  const [lastExternalKind, setLastExternalKind] = React.useState<
    "e2b" | "remote_http"
  >(provider === "remote_http" ? "remote_http" : "e2b");
  const externalKind: "e2b" | "remote_http" =
    provider === "e2b" || provider === "remote_http"
      ? provider
      : lastExternalKind;

  // Local Docker state
  const [dockerImage, setDockerImage] = React.useState(DEFAULT_DOCKER_IMAGE);

  // E2B state
  const [e2bKey, setE2bKey] = React.useState("");
  const [e2bTemplateId, setE2bTemplateId] = React.useState("");
  const [revealE2bKey, setRevealE2bKey] = React.useState(false);

  // Custom Remote HTTP state
  const [remoteUrl, setRemoteUrl] = React.useState("");
  const [remoteToken, setRemoteToken] = React.useState("");
  const [revealRemoteToken, setRevealRemoteToken] = React.useState(false);

  // Action states
  const [isSaving, setIsSaving] = React.useState(false);
  const [isTesting, setIsTesting] = React.useState(false);
  const [isRemoving, setIsRemoving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [testResult, setTestResult] =
    React.useState<TestSandboxResponseDto | null>(null);

  const applyServerStatus = React.useCallback(
    (data: SandboxProvidersStatusResponseDto) => {
      setStatuses(data.providers);
      if (data.active_provider) {
        onProviderChange(data.active_provider);
      }
      if (data.docker_image) {
        setDockerImage(data.docker_image);
      }
      const e2bEntry = data.providers.find((p) => p.provider === "e2b");
      if (e2bEntry?.template_id !== undefined) {
        setE2bTemplateId(e2bEntry.template_id ?? "");
      }
      const remoteEntry = data.providers.find(
        (p) => p.provider === "remote_http"
      );
      if (remoteEntry?.endpoint_url !== undefined) {
        setRemoteUrl(remoteEntry.endpoint_url ?? "");
      }
    },
    [onProviderChange]
  );

  // Bumped whenever a save or removal starts or finishes. A status load that
  // began before a write may return pre-write data, so it is discarded.
  const writeVersionRef = React.useRef(0);

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    const loadStatuses = async () => {
      const versionAtStart = writeVersionRef.current;
      setIsLoading(true);
      try {
        const res = await agentFetchJson<SandboxProvidersStatusResponseDto>(
          "/api/v1/organizations/sandbox-providers",
          { getToken }
        );
        if (
          res.ok &&
          res.data &&
          Array.isArray(res.data.providers) &&
          active &&
          writeVersionRef.current === versionAtStart
        ) {
          applyServerStatus(res.data);
        }
      } catch {
        // Non-blocking initial load
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadStatuses();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken, applyServerStatus]);

  const isLocalSelected = provider === "docker";
  const currentExternalStatus = statuses.find(
    (item) => item.provider === externalKind
  );
  const e2bStatus = statuses.find((item) => item.provider === "e2b");
  const remoteStatus = statuses.find((item) => item.provider === "remote_http");

  const handleSelectMode = (mode: "local" | "external") => {
    setErrorMsg(null);
    setTestResult(null);
    if (mode === "local") {
      onProviderChange("docker");
    } else {
      onProviderChange(externalKind);
    }
  };

  const handleSelectExternalKind = (kind: "e2b" | "remote_http") => {
    setErrorMsg(null);
    setTestResult(null);
    setLastExternalKind(kind);
    onProviderChange(kind);
  };

  const handleSaveProvider = async (target: SandboxProviderType) => {
    setErrorMsg(null);
    setTestResult(null);

    if (target === "remote_http") {
      const cleanedUrl = remoteUrl.trim();
      if (!cleanedUrl) {
        setErrorMsg("Enter a valid Remote Sandbox Endpoint URL.");
        return;
      }
      if (!remoteStatus?.configured && remoteToken.trim().length < 8) {
        setErrorMsg("Enter a Bearer Token (at least 8 characters).");
        return;
      }
    }

    if (target === "e2b") {
      const hasExisting =
        Boolean(e2bStatus?.configured) || Boolean(e2bStatus?.has_env_fallback);
      if (!hasExisting && e2bKey.trim().length < 8) {
        setErrorMsg("Enter an E2B API Key (at least 8 characters).");
        return;
      }
    }

    if (!canPersistToApi) {
      onProviderChange(target);
      if (target !== "docker") {
        setStatuses((prev) => {
          const next = prev.filter((item) => item.provider !== target);
          next.push({
            provider: target,
            label: target === "e2b" ? "E2B Firecracker" : "Custom Remote HTTP",
            category: "external",
            configured: true,
            has_env_fallback: false,
            key_version: 1,
            template_id: target === "e2b" ? e2bTemplateId.trim() || null : null,
            endpoint_url: target === "remote_http" ? remoteUrl.trim() : null,
          });
          return next;
        });
      }
      setE2bKey("");
      setRemoteToken("");
      toast.success(
        target === "docker"
          ? "Local Docker sandbox runtime selected."
          : `${target === "e2b" ? "E2B" : "Custom Remote HTTP"} configuration saved.`
      );
      return;
    }

    const body: Record<string, unknown> = { set_active: true };
    if (target === "docker") {
      body.docker_image = dockerImage.trim() || DEFAULT_DOCKER_IMAGE;
    } else if (target === "e2b") {
      if (e2bKey.trim()) body.api_key = e2bKey.trim();
      body.template_id = e2bTemplateId.trim();
    } else {
      body.endpoint_url = remoteUrl.trim();
      if (remoteToken.trim()) body.api_key = remoteToken.trim();
    }

    setIsSaving(true);
    writeVersionRef.current += 1;
    try {
      const res = await agentFetchJson<SandboxProvidersStatusResponseDto>(
        `/api/v1/organizations/sandbox-providers/${target}`,
        {
          method: "PUT",
          getToken,
          body,
        }
      );
      if (!res.ok) {
        const msg =
          res.message || "Failed to save sandbox provider configuration.";
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }
      writeVersionRef.current += 1;
      applyServerStatus(res.data);
      setE2bKey("");
      setRemoteToken("");
      toast.success(
        target === "docker"
          ? "Local Docker engine activated."
          : target === "e2b"
            ? "E2B sandbox provider saved and activated."
            : "Custom Remote HTTP sandbox saved and activated."
      );
    } catch {
      setErrorMsg(
        "Unable to reach agent engine to save sandbox configuration."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestProvider = async (target: SandboxProviderType) => {
    setErrorMsg(null);
    setTestResult(null);

    if (!canPersistToApi) {
      setTestResult({
        provider: target,
        ok: true,
        message:
          target === "docker"
            ? `Preview check: Local Docker image '${dockerImage.trim() || DEFAULT_DOCKER_IMAGE}' ready.`
            : target === "e2b"
              ? "Preview check: E2B endpoint configuration looks valid."
              : "Preview check: Custom Remote HTTP configuration looks valid.",
      });
      return;
    }

    const body: Record<string, unknown> = { provider: target };
    if (target === "docker") {
      body.docker_image = dockerImage.trim() || DEFAULT_DOCKER_IMAGE;
    } else if (target === "e2b") {
      if (e2bKey.trim()) body.api_key = e2bKey.trim();
      if (e2bTemplateId.trim()) body.template_id = e2bTemplateId.trim();
    } else {
      if (remoteUrl.trim()) body.endpoint_url = remoteUrl.trim();
      if (remoteToken.trim()) body.api_key = remoteToken.trim();
    }

    setIsTesting(true);
    try {
      const res = await agentFetchJson<TestSandboxResponseDto>(
        "/api/v1/organizations/sandbox-providers/test",
        {
          method: "POST",
          getToken,
          body,
        }
      );
      if (!res.ok) {
        const msg = res.message || "Sandbox health check failed.";
        setTestResult({ provider: target, ok: false, message: msg });
        return;
      }
      setTestResult(res.data);
    } catch {
      setTestResult({
        provider: target,
        ok: false,
        message: "Unable to reach agent engine to run sandbox health check.",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleRemoveExternalCredential = async (
    target: "e2b" | "remote_http"
  ) => {
    setErrorMsg(null);
    setTestResult(null);
    if (!canPersistToApi) {
      setStatuses((prev) =>
        prev.map((item) =>
          item.provider === target
            ? { ...item, configured: false, key_version: null }
            : item
        )
      );
      toast.success("Sandbox credentials removed.");
      return;
    }

    setIsRemoving(true);
    writeVersionRef.current += 1;
    try {
      const res = await agentFetchJson<SandboxProvidersStatusResponseDto>(
        `/api/v1/organizations/sandbox-providers/${target}`,
        {
          method: "DELETE",
          getToken,
        }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to remove sandbox credentials.");
        return;
      }
      writeVersionRef.current += 1;
      applyServerStatus(res.data);
      toast.success(
        "Sandbox credentials removed and reverted to Local Docker."
      );
    } catch {
      toast.error("Unable to reach agent engine to remove credentials.");
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          Execution Mode
        </span>
        {isLoading ? (
          <span className="text-[11px] text-muted-foreground flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" /> Loading runtime
            status...
          </span>
        ) : (
          <Badge
            variant="outline"
            className="text-[10px] font-mono border-signal-500/30 bg-signal-500/10 text-signal-300"
          >
            Active:{" "}
            {provider === "docker"
              ? "Local Docker"
              : provider === "e2b"
                ? "E2B Firecracker"
                : "Custom Remote HTTP"}
          </Badge>
        )}
      </div>

      {/* Mode Selection Cards: Local Docker vs External Provider */}
      <div
        className="grid grid-cols-1 md:grid-cols-2 gap-3"
        role="group"
        aria-label="Sandbox execution mode"
      >
        <button
          type="button"
          onClick={() => handleSelectMode("local")}
          aria-pressed={isLocalSelected}
          className={cn(
            "text-left rounded-md border p-3.5 transition-colors cursor-pointer",
            isLocalSelected
              ? "border-signal-500/50 bg-signal-500/[0.06]"
              : "border-border bg-background/40 hover:border-border/80"
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Container className="h-4 w-4 text-signal-400 shrink-0" />
              <span className="text-xs font-semibold text-foreground">
                Local Docker Engine
              </span>
            </div>
            {isLocalSelected && (
              <Badge
                variant="outline"
                className="text-[10px] border-signal-500/40 bg-signal-500/15 text-signal-300"
              >
                Selected
              </Badge>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
            Runs each task in an isolated local Docker container with memory
            caps, dropped capabilities, and post-install egress isolation.
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectMode("external")}
          aria-pressed={!isLocalSelected}
          className={cn(
            "text-left rounded-md border p-3.5 transition-colors cursor-pointer",
            !isLocalSelected
              ? "border-signal-500/50 bg-signal-500/[0.06]"
              : "border-border bg-background/40 hover:border-border/80"
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-stone-300 shrink-0" />
              <span className="text-xs font-semibold text-foreground">
                External Provider
              </span>
            </div>
            {!isLocalSelected && (
              <Badge
                variant="outline"
                className="text-[10px] border-signal-500/40 bg-signal-500/15 text-signal-300"
              >
                Selected
              </Badge>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
            Bring your own E2B Firecracker API key or connect any custom remote
            HTTP sandbox runner via HTTPS endpoint + Bearer token.
          </p>
        </button>
      </div>

      {/* Local Docker Configuration Panel */}
      {isLocalSelected ? (
        <div className="rounded-md border border-border/80 bg-background/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="h-3.5 w-3.5 text-signal-400" />
              <span className="text-xs font-medium text-foreground">
                Local Container Settings
              </span>
            </div>
            <Badge variant="outline" className="text-[10px] font-mono">
              docker run --rm --cap-drop ALL
            </Badge>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="docker-image-input"
              className="text-xs font-medium text-foreground"
            >
              Base Container Image
            </label>
            <Input
              id="docker-image-input"
              value={dockerImage}
              onChange={(e) => setDockerImage(e.target.value)}
              placeholder={DEFAULT_DOCKER_IMAGE}
              className="font-mono text-xs max-w-md"
            />
            <p className="text-[11px] text-muted-foreground">
              Container image used for isolated task execution (e.g.{" "}
              <code className="text-foreground">node:22-bookworm</code> or{" "}
              <code className="text-foreground">python:3.12-slim</code>).
              Requires Docker Engine running on the worker host.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={isSaving || isTesting}
              onClick={() => void handleSaveProvider("docker")}
            >
              {isSaving && (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              )}
              Save &amp; Use Local Docker
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isSaving || isTesting}
              onClick={() => void handleTestProvider("docker")}
            >
              {isTesting && (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              )}
              Test Docker Daemon
            </Button>
          </div>
        </div>
      ) : (
        /* External Provider Configuration Panel */
        <div className="rounded-md border border-border/80 bg-background/40 p-4 space-y-4">
          {/* External Provider Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-md border border-border bg-background p-0.5"
              role="group"
              aria-label="External sandbox provider type"
            >
              <button
                type="button"
                onClick={() => handleSelectExternalKind("e2b")}
                aria-pressed={externalKind === "e2b"}
                className={cn(
                  "px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer",
                  externalKind === "e2b"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                E2B Firecracker
              </button>
              <button
                type="button"
                onClick={() => handleSelectExternalKind("remote_http")}
                aria-pressed={externalKind === "remote_http"}
                className={cn(
                  "px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer",
                  externalKind === "remote_http"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Custom Remote HTTP
              </button>
            </div>

            {currentExternalStatus?.configured ? (
              <Badge
                variant="outline"
                className="text-[10px] border-signal-500/40 bg-signal-500/10 text-signal-300 flex items-center gap-1"
              >
                <ShieldCheck className="h-3 w-3" />
                Encrypted Key v{currentExternalStatus.key_version ?? 1}
              </Badge>
            ) : externalKind === "e2b" && e2bStatus?.has_env_fallback ? (
              <Badge
                variant="outline"
                className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-300"
              >
                Server E2B Env Fallback
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="text-[10px] text-muted-foreground"
              >
                Credentials Not Saved
              </Badge>
            )}
          </div>

          {externalKind === "e2b" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="e2b-api-key-input"
                    className="text-xs font-medium text-foreground"
                  >
                    E2B API Key
                  </label>
                  <div className="relative">
                    <Input
                      id="e2b-api-key-input"
                      type={revealE2bKey ? "text" : "password"}
                      value={e2bKey}
                      onChange={(e) => setE2bKey(e.target.value)}
                      placeholder={
                        e2bStatus?.configured
                          ? "Saved (enter new key to rotate)"
                          : "e2b_..."
                      }
                      className="pr-9 font-mono text-xs"
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      aria-label={
                        revealE2bKey ? "Hide E2B API key" : "Show E2B API key"
                      }
                      onClick={() => setRevealE2bKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {revealE2bKey ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="e2b-template-input"
                    className="text-xs font-medium text-foreground"
                  >
                    E2B Template ID (Optional)
                  </label>
                  <Input
                    id="e2b-template-input"
                    value={e2bTemplateId}
                    onChange={(e) => setE2bTemplateId(e.target.value)}
                    placeholder="Default E2B base template"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                Your E2B API key is encrypted with AES-256-GCM before storage
                and used only when provisioning cloud Firecracker microVMs.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isSaving || isTesting || isRemoving}
                  onClick={() => void handleSaveProvider("e2b")}
                >
                  {isSaving && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Save &amp; Use E2B
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSaving || isTesting || isRemoving}
                  onClick={() => void handleTestProvider("e2b")}
                >
                  {isTesting && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Test Connection
                </Button>
                {e2bStatus?.configured && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isSaving || isTesting || isRemoving}
                    onClick={() => void handleRemoveExternalCredential("e2b")}
                    className="text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Remove Key
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="remote-sandbox-url-input"
                    className="text-xs font-medium text-foreground"
                  >
                    Remote Sandbox Endpoint URL
                  </label>
                  <Input
                    id="remote-sandbox-url-input"
                    type="url"
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://sandbox.yourdomain.com"
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="remote-sandbox-token-input"
                    className="text-xs font-medium text-foreground"
                  >
                    Bearer Token
                  </label>
                  <div className="relative">
                    <Input
                      id="remote-sandbox-token-input"
                      type={revealRemoteToken ? "text" : "password"}
                      value={remoteToken}
                      onChange={(e) => setRemoteToken(e.target.value)}
                      placeholder={
                        remoteStatus?.configured
                          ? "Saved (enter new token to rotate)"
                          : "Bearer secret..."
                      }
                      className="pr-9 font-mono text-xs"
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      aria-label={
                        revealRemoteToken
                          ? "Hide Bearer token"
                          : "Show Bearer token"
                      }
                      onClick={() => setRevealRemoteToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {revealRemoteToken ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                Requires HTTP endpoints:{" "}
                <code className="text-foreground">GET /health</code>,{" "}
                <code className="text-foreground">POST /sandboxes</code>,{" "}
                <code className="text-foreground">
                  POST /sandboxes/&#123;id&#125;/exec
                </code>
                ,{" "}
                <code className="text-foreground">
                  POST /sandboxes/&#123;id&#125;/files/read|write
                </code>
                ,{" "}
                <code className="text-foreground">
                  GET /sandboxes/&#123;id&#125;/files|diff
                </code>
                , and{" "}
                <code className="text-foreground">
                  DELETE /sandboxes/&#123;id&#125;
                </code>
                .
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isSaving || isTesting || isRemoving}
                  onClick={() => void handleSaveProvider("remote_http")}
                >
                  {isSaving && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Save &amp; Use Custom Remote
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSaving || isTesting || isRemoving}
                  onClick={() => void handleTestProvider("remote_http")}
                >
                  {isTesting && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Test Connection
                </Button>
                {remoteStatus?.configured && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isSaving || isTesting || isRemoving}
                    onClick={() =>
                      void handleRemoveExternalCredential("remote_http")
                    }
                    className="text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Remove Credentials
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {testResult && (
        <div
          role="status"
          className={cn(
            "rounded-md border px-3 py-2 text-xs flex items-start gap-2",
            testResult.ok
              ? "border-signal-500/30 bg-signal-500/10 text-signal-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          )}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span className="break-words">{testResult.message}</span>
        </div>
      )}
    </div>
  );
}

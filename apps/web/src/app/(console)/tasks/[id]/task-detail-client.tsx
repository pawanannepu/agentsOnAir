"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  GitBranch,
  FolderGit2,
  Cpu,
  Clock,
  Layers,
  Square,
  RotateCcw,
  Send,
  HelpCircle,
  Check,
  CheckCircle2,
  AlertCircle,
  Copy,
  Loader2,
  ShieldAlert,
  DollarSign,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TerminalViewer } from "@/components/ui/terminal-viewer";
import { useBreadcrumbs } from "@/components/layout/breadcrumb-context";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import {
  useTaskStream,
  type BudgetSummaryState,
  type PendingApprovalState,
  type StepEvent,
} from "@/lib/use-task-stream";

const mockLogLines = [
  "\u001b[32m[sandbox:init]\u001b[0m Provisioning E2B Firecracker microVM (uuid: vm_01j982a)...",
  "\u001b[32m[sandbox:ready]\u001b[0m Hardware microVM allocated in 420ms with 4 vCPU, 8GB RAM.",
  "\u001b[34m[git:clone]\u001b[0m Cloning repository agentsOnAir/core (ref: refs/heads/feat/self-hosted-auth)...",
  "\u001b[34m[git:clone]\u001b[0m Cloned 1,482 objects in 1.1s.",
  "\u001b[35m[agent:planner]\u001b[0m Autonomous engineer initialized with model: gemini-1.5-pro.",
  "\u001b[35m[agent:planner]\u001b[0m Plan formulated:",
  "  1. Locate authentication dependency in apps/agent/app/dependencies.py",
  "  2. Add EdDSA public key validation and session revocation checks",
  "  3. Inject HTTPBearer dependency on protected endpoints",
  "  4. Run pytest test suite inside sandbox to verify rejection of invalid JWTs",
  "\u001b[33m[tool:bash]\u001b[0m $ uv pip list | grep -i jwt",
  "PyJWT==2.8.0",
  "cryptography==42.0.5",
  "\u001b[33m[tool:edit]\u001b[0m Modified apps/agent/app/dependencies.py (+48 lines, -12 lines)",
  "\u001b[33m[tool:bash]\u001b[0m $ pytest tests/test_auth.py -v",
  "============================= test session starts ==============================",
  "platform linux -- Python 3.12.2, pytest-8.1.1",
  "collected 4 items",
  "",
  "tests/test_auth.py::test_missing_bearer_header PASSED                    [ 25%]",
  "tests/test_auth.py::test_expired_jwt_rejected PASSED                     [ 50%]",
  "tests/test_auth.py::test_invalid_audience_rejected PASSED                [ 75%]",
  "tests/test_auth.py::test_valid_jwt_accepted PASSED                       [100%]",
  "",
  "\u001b[32m============================== 4 passed in 1.84s ===============================\u001b[0m",
  "\u001b[35m[agent:reviewer]\u001b[0m Initiating independent code review on git diff...",
  "\u001b[32m[agent:reviewer]\u001b[0m Diff verified clean. Zero security findings. All tests passing.",
  "\u001b[32m[task:complete]\u001b[0m Verified pull request ready for publication.",
];

const defaultWorkflowSteps: StepEvent[] = [
  { node: "sandbox_allocate", status: "completed" },
  { node: "repo_checkout", status: "completed" },
  { node: "agent_execute", status: "completed" },
  { node: "code_review", status: "running" },
  { node: "github_pr_open", status: "pending" },
];

export interface TaskDetailClientProps {
  taskId: string;
  orgId?: string;
  isAdmin?: boolean;
  authToken?: string;
  getToken?: () => Promise<string | null>;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatSandboxProviderLabel(provider?: string | null): string {
  const clean = (provider ?? "").trim().toLowerCase();
  if (!clean) return "Sandbox";
  if (clean === "e2b") return "E2B";
  if (clean === "docker") return "Docker";
  if (clean === "remote_http") return "Remote HTTP";
  if (clean === "mock") return "Mock Sandbox";
  return clean.toUpperCase();
}

function formatElapsedSeconds(totalSeconds: number | null): string {
  if (
    totalSeconds === null ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds < 0
  ) {
    return "—";
  }
  const whole = Math.floor(totalSeconds);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}h ${mins}m ${secs}s`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

function parseFailureDetails(raw: string): {
  headline: string;
  jsonDetails: string | null;
} {
  const trimmed = raw.trim();
  const braceIdx = trimmed.indexOf("{");
  if (braceIdx > 0) {
    const jsonCandidate = trimmed.slice(braceIdx);
    try {
      const parsed = JSON.parse(jsonCandidate) as unknown;
      const prefix = trimmed
        .slice(0, braceIdx)
        .replace(/[:\s-]+$/, "")
        .trim();
      return {
        headline: prefix || "Execution failed",
        jsonDetails: JSON.stringify(parsed, null, 2),
      };
    } catch {
      // Not valid trailing JSON; render wrapped raw text
    }
  }
  return { headline: trimmed, jsonDetails: null };
}

const ACTIVE_EXECUTION_STATUSES = new Set([
  "queued",
  "in_progress",
  "running",
  "awaiting_input",
  "awaiting_approval",
]);

function describeWorkflowStep(
  node: string | undefined,
  status: string
): string {
  switch (node) {
    case "sandbox_allocate":
      return "Provisioning isolated sandbox environment (container setup)...";
    case "repo_checkout":
      return "Cloning repository and checking out task branch...";
    case "baseline_testing":
      return "Running baseline repository checks before edits...";
    case "forge_react_loop":
      return "Agent executing autonomous plan, edits, and verification...";
    case "code_review":
      return "Independent reviewer auditing generated changes...";
    case "github_pr_open":
      return "Pushing branch and opening GitHub pull request...";
    default:
      if (status === "queued") {
        return "Task queued — awaiting background worker pickup...";
      }
      if (status === "awaiting_input") {
        return "Paused — waiting for developer clarification.";
      }
      if (status === "awaiting_approval") {
        return "Paused — waiting for administrator guardrail approval.";
      }
      return "Executing autonomous workflow...";
  }
}

export function TaskDetailClient({
  taskId,
  orgId,
  isAdmin = false,
  authToken,
  getToken,
}: TaskDetailClientProps) {
  useBreadcrumbs([
    { label: "Tasks", href: "/tasks" },
    { label: taskId.slice(0, 8) },
  ]);

  const {
    logs,
    steps,
    sandboxMeta,
    interruption,
    pendingApproval,
    budgetSummary,
    failureReason,
    status,
    isStreaming,
    error,
    hydrateSnapshot,
    intervene,
    respond,
    decideApproval,
    abort,
    rerun,
  } = useTaskStream({
    taskId,
    orgId,
    authToken,
    getToken,
    initialLogs: orgId ? [] : mockLogLines,
    initialStatus: orgId ? "queued" : "running",
  });

  const [guidanceText, setGuidanceText] = React.useState("");
  const [isSubmittingGuidance, setIsSubmittingGuidance] = React.useState(false);

  const [clarificationResponse, setClarificationResponse] = React.useState("");
  const [selectedOption, setSelectedOption] = React.useState<string | null>(
    null
  );
  const [approvalNote, setApprovalNote] = React.useState("");
  const [isDecidingApproval, setIsDecidingApproval] = React.useState(false);
  const [isResponding, setIsResponding] = React.useState(false);
  const [isAborting, setIsAborting] = React.useState(false);
  const [isRerunning, setIsRerunning] = React.useState(false);
  const [copiedError, setCopiedError] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [rerunCount, setRerunCount] = React.useState(0);
  const [phaseTab, setPhaseTab] = React.useState<"all" | "setup" | "execution">(
    "all"
  );
  const [taskMeta, setTaskMeta] = React.useState<{
    title: string;
    repo: string;
    branch: string;
    sandboxProvider: string | null;
    sandboxId: string | null;
    agentProvider: string | null;
    agentModel: string | null;
    startedAt: string | null;
    completedAt: string | null;
    elapsedSeconds: number | null;
    staticElapsedLabel: string | null;
  }>(
    orgId
      ? {
          title: "Loading task...",
          repo: "—",
          branch: "—",
          sandboxProvider: null,
          sandboxId: null,
          agentProvider: null,
          agentModel: null,
          startedAt: null,
          completedAt: null,
          elapsedSeconds: null,
          staticElapsedLabel: null,
        }
      : {
          title:
            "feat(auth): integrate EdDSA self-hosted JWT verification in FastAPI",
          repo: "agentsOnAir/core",
          branch: "feat/self-hosted-auth",
          sandboxProvider: "e2b",
          sandboxId: "vm_01j982a",
          agentProvider: "anthropic",
          agentModel: "claude-sonnet-4",
          startedAt: null,
          completedAt: null,
          elapsedSeconds: 134,
          staticElapsedLabel: "2m 14s",
        }
  );
  const [clockState, setClockState] = React.useState<{
    nowMs: number;
    lastLogCount: number;
    lastLogChangeMs: number;
  } | null>(null);
  const prevStatusRef = React.useRef<string>(status);
  const prevStreamErrorRef = React.useRef<string | null>(null);
  const currentLogsLenRef = React.useRef<number>(logs.length);

  React.useEffect(() => {
    currentLogsLenRef.current = logs.length;
  }, [logs.length]);

  React.useEffect(() => {
    if (!orgId || !taskId) {
      return;
    }
    let active = true;

    const loadTask = async () => {
      try {
        let taskRes = await agentFetchJson<{
          title?: string;
          repo_full_name?: string;
          base_branch?: string;
          branch_name?: string;
          status?: string;
          sandbox_provider?: string | null;
          sandbox_id?: string | null;
          agent_provider?: string | null;
          agent_model?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          elapsed_seconds?: number | null;
          interruption_prompt?: string | null;
          interruption_type?: string | null;
          interruption_options?: string[] | null;
          interruption_expires_at?: string | null;
          pending_approval?: {
            approval_id: string;
            risk_category: string;
            action_type: string;
            action_summary: string;
            action_payload: Record<string, unknown>;
            expires_at: string;
          } | null;
          budget_summary?: {
            task_cost_cents: number;
            max_task_cost_cents: number;
            tokens_used: number;
            partial_diff?: string | null;
          } | null;
          runs?: Array<{
            failure_reason?: string | null;
            paused_seconds?: number;
          }>;
          failure_reason?: string | null;
          workflow_steps?: Array<{
            node: string;
            status: string;
            timestamp?: string | null;
            cycle?: number | null;
          }>;
        }>(`/api/v1/tasks/${taskId}`, {
          token: authToken,
          getToken,
        });
        if (!taskRes.ok && taskRes.status >= 500 && active) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          if (!active) return;
          taskRes = await agentFetchJson(`/api/v1/tasks/${taskId}`, {
            token: authToken,
            getToken,
          });
        }
        if (!taskRes.ok) {
          if (active) {
            const errMsg =
              taskRes.status === 404
                ? `Task ${taskId} not found.`
                : taskRes.status === 403
                  ? "You do not have permission to view this task."
                  : `Failed to load task details (HTTP ${taskRes.status}).`;
            setLoadError(errMsg);
            toast.error(errMsg);
          }
          return;
        }
        if (!active) {
          return;
        }
        setLoadError(null);
        const data = taskRes.data;
        if (!active) {
          return;
        }
        if (data.title) {
          setTaskMeta({
            title: data.title,
            repo: data.repo_full_name || "unknown/repo",
            branch: data.branch_name || data.base_branch || "main",
            sandboxProvider: data.sandbox_provider ?? null,
            sandboxId: data.sandbox_id ?? null,
            agentProvider: data.agent_provider ?? null,
            agentModel: data.agent_model ?? null,
            startedAt: data.started_at ?? null,
            completedAt: data.completed_at ?? null,
            elapsedSeconds:
              typeof data.elapsed_seconds === "number"
                ? data.elapsed_seconds
                : null,
            staticElapsedLabel: null,
          });
        }

        const hydratedInterruption =
          data.status === "awaiting_input" && data.interruption_prompt
            ? {
                prompt: data.interruption_prompt,
                options: Array.isArray(data.interruption_options)
                  ? data.interruption_options
                  : undefined,
                interruptionType: data.interruption_type ?? undefined,
                expiresAt: data.interruption_expires_at ?? undefined,
              }
            : null;

        const hydratedApproval: PendingApprovalState | null =
          data.pending_approval
            ? {
                approvalId: data.pending_approval.approval_id,
                riskCategory: data.pending_approval.risk_category,
                actionType: data.pending_approval.action_type,
                actionSummary: data.pending_approval.action_summary,
                actionPayload: data.pending_approval.action_payload || {},
                expiresAt: data.pending_approval.expires_at,
              }
            : null;

        const hydratedBudget: BudgetSummaryState | null = data.budget_summary
          ? {
              taskCostCents: data.budget_summary.task_cost_cents,
              maxTaskCostCents: data.budget_summary.max_task_cost_cents,
              tokensUsed: data.budget_summary.tokens_used,
              partialDiff: data.budget_summary.partial_diff ?? null,
            }
          : null;

        const latestRunReason =
          data.failure_reason ??
          (data.runs && data.runs.length > 0
            ? (data.runs[data.runs.length - 1]?.failure_reason ?? null)
            : null);

        const hydratedSteps: StepEvent[] | undefined = Array.isArray(
          data.workflow_steps
        )
          ? data.workflow_steps.map((s) => ({
              node: s.node,
              status:
                s.status === "completed" ||
                s.status === "running" ||
                s.status === "failed"
                  ? s.status
                  : "pending",
              timestamp: s.timestamp ?? undefined,
              payload:
                typeof s.cycle === "number" ? { cycle: s.cycle } : undefined,
            }))
          : undefined;

        let transcriptLines: string[] | undefined;
        if (
          data.status &&
          ["completed", "failed", "cancelled"].includes(data.status)
        ) {
          const transcriptRes = await agentFetchJson<{ terminal_log?: string }>(
            `/api/v1/tasks/${taskId}/transcript`,
            { token: authToken, getToken }
          );
          if (transcriptRes.ok && active) {
            const transcriptData = transcriptRes.data;
            if (transcriptData.terminal_log) {
              const rawLines = transcriptData.terminal_log.split("\n");
              transcriptLines =
                rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
                  ? rawLines.slice(0, -1)
                  : rawLines;
            }
          }
        }

        if (active) {
          if (data.status) {
            prevStatusRef.current = data.status;
          }
          hydrateSnapshot({
            status: data.status,
            interruption: hydratedInterruption,
            pendingApproval: hydratedApproval,
            budgetSummary: hydratedBudget,
            failureReason: latestRunReason,
            logs: transcriptLines,
            steps: hydratedSteps,
          });
        }
      } catch {
        if (active) {
          const errMsg = "Unable to reach agent engine to load task details.";
          setLoadError(errMsg);
          toast.error(errMsg);
        }
      }
    };

    void loadTask();
    return () => {
      active = false;
    };
  }, [authToken, getToken, hydrateSnapshot, orgId, rerunCount, taskId]);

  const isActiveExecution =
    Boolean(orgId) &&
    ["in_progress", "running", "awaiting_input", "awaiting_approval"].includes(
      status
    );

  const isLiveRun = Boolean(orgId) && ACTIVE_EXECUTION_STATUSES.has(status);

  const effectiveStartedAt =
    sandboxMeta?.startedAt !== undefined
      ? sandboxMeta.startedAt
      : taskMeta.startedAt;

  React.useEffect(() => {
    if (!isLiveRun) {
      return;
    }
    const tick = () => {
      const now = Date.now();
      const len = currentLogsLenRef.current;
      setClockState((prev) => {
        if (!prev || prev.lastLogCount !== len) {
          return { nowMs: now, lastLogCount: len, lastLogChangeMs: now };
        }
        return { ...prev, nowMs: now };
      });
    };
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [isLiveRun, rerunCount]);

  React.useEffect(() => {
    const prev = prevStatusRef.current;
    if (prev === status) {
      return;
    }
    prevStatusRef.current = status;
    if (ACTIVE_EXECUTION_STATUSES.has(prev)) {
      if (status === "failed") {
        const headline = failureReason
          ? parseFailureDetails(failureReason).headline
          : "Task execution failed.";
        toast.error(`Task failed: ${headline}`);
      } else if (status === "completed" || status === "succeeded") {
        toast.success("Task completed! Pull request is ready.");
      }
    }
  }, [failureReason, status]);

  React.useEffect(() => {
    if (error && error !== prevStreamErrorRef.current) {
      toast.error(error);
    }
    prevStreamErrorRef.current = error;
  }, [error]);

  // Restricted network fallback: poll /transcript when SSE errors out
  React.useEffect(() => {
    if (
      !orgId ||
      !taskId ||
      isStreaming ||
      !error ||
      error.startsWith("Authentication failed") ||
      ["completed", "failed", "cancelled"].includes(status)
    ) {
      return;
    }

    let active = true;

    const pollTranscript = async () => {
      try {
        const res = await agentFetchJson<{ terminal_log?: string }>(
          `/api/v1/tasks/${taskId}/transcript`,
          { token: authToken, getToken }
        );
        if (!res.ok || !active) return;
        const data = res.data;
        if (data.terminal_log && active) {
          const rawLines = data.terminal_log.split("\n");
          const lines =
            rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
              ? rawLines.slice(0, -1)
              : rawLines;
          hydrateSnapshot({ logs: lines, replaceLogs: true });
        }
      } catch {
        // Ignore transient polling failures
      }
    };

    void pollTranscript();
    const timer = setInterval(() => void pollTranscript(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    authToken,
    error,
    getToken,
    hydrateSnapshot,
    isStreaming,
    orgId,
    status,
    taskId,
  ]);

  const handleAbort = () => {
    toast.error("Task execution aborted by operator.");
    setIsAborting(true);
    void abort("Aborted by console operator").finally(() => {
      setIsAborting(false);
    });
  };

  const handleRerun = async () => {
    setIsRerunning(true);
    const res = await rerun();
    setIsRerunning(false);
    if (res.ok) {
      setClockState(null);
      setLoadError(null);
      setRerunCount((c) => c + 1);
      setTaskMeta((prev) => ({
        ...prev,
        sandboxId: null,
        startedAt: null,
        completedAt: null,
        elapsedSeconds: 0,
        staticElapsedLabel: null,
      }));
      toast.success("Task re-queued. Starting a fresh run...");
    } else {
      toast.error(res.error || "Failed to re-run task.");
    }
  };

  const handleSendGuidance = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = guidanceText.trim();
    if (!text) {
      return;
    }

    setIsSubmittingGuidance(true);
    const success = await intervene(text, "guidance");
    setIsSubmittingGuidance(false);

    if (success) {
      toast.success("Guidance sent to running agent.");
      setGuidanceText("");
    } else {
      toast.error("Failed to deliver guidance.");
    }
  };

  const handleRespondClarification = async (e?: React.FormEvent) => {
    if (e) {
      e.preventDefault();
    }
    const responsePayload =
      clarificationResponse.trim() || selectedOption || "";
    if (!responsePayload) {
      toast.error("Please enter a response or choose an option.");
      return;
    }

    setIsResponding(true);
    const success = await respond(responsePayload, selectedOption || undefined);
    setIsResponding(false);

    if (success) {
      toast.success("Response submitted. Agent resumed.");
      setClarificationResponse("");
      setSelectedOption(null);
    } else {
      toast.error("Failed to submit clarification response.");
    }
  };

  const handleApprovalDecision = async (decision: "approved" | "rejected") => {
    if (!pendingApproval) return;
    setIsDecidingApproval(true);
    const res = await decideApproval(
      pendingApproval.approvalId,
      decision,
      approvalNote
    );
    setIsDecidingApproval(false);
    if (res.ok) {
      toast.success(
        decision === "approved"
          ? "Action approved. Agent task resumed."
          : "Action rejected. Task execution terminated."
      );
      setApprovalNote("");
    } else {
      toast.error(res.error || "Failed to record approval decision.");
    }
  };

  const displaySteps: StepEvent[] = React.useMemo(() => {
    const rawDisplaySteps: StepEvent[] = orgId
      ? steps
      : steps.length > 0
        ? steps
        : defaultWorkflowSteps;

    return rawDisplaySteps.map((step) =>
      (status === "failed" || status === "cancelled") &&
      step.status === "running"
        ? { ...step, status: "failed" }
        : step
    );
  }, [orgId, status, steps]);

  const effectiveSandboxProvider =
    sandboxMeta?.sandboxProvider ?? taskMeta.sandboxProvider;
  const effectiveSandboxId =
    sandboxMeta !== null ? sandboxMeta.sandboxId : taskMeta.sandboxId;

  const sandboxProviderLabel = formatSandboxProviderLabel(
    effectiveSandboxProvider
  );
  const sandboxDisplay = effectiveSandboxId
    ? `${sandboxProviderLabel} (${effectiveSandboxId})`
    : effectiveSandboxProvider
      ? sandboxProviderLabel
      : "Pending";

  const liveNowMs = clockState?.nowMs ?? null;
  const idleSeconds =
    isLiveRun && clockState
      ? Math.max(
          0,
          Math.floor((clockState.nowMs - clockState.lastLogChangeMs) / 1000)
        )
      : 0;
  const activeStep = displaySteps.find((s) => s.status === "running");

  const computedElapsedSeconds =
    isActiveExecution && effectiveStartedAt && liveNowMs !== null
      ? Math.max(
          0,
          Math.floor((liveNowMs - Date.parse(effectiveStartedAt)) / 1000)
        )
      : taskMeta.elapsedSeconds;
  const elapsedDisplay =
    taskMeta.staticElapsedLabel ?? formatElapsedSeconds(computedElapsedSeconds);

  const agentModelDisplay = taskMeta.agentModel
    ? taskMeta.agentProvider &&
      !taskMeta.agentModel.startsWith(`${taskMeta.agentProvider}/`)
      ? `${taskMeta.agentProvider} / ${taskMeta.agentModel}`
      : taskMeta.agentModel
    : "—";

  const parsedFailure = failureReason
    ? parseFailureDetails(failureReason)
    : null;

  const handleCopyError = async () => {
    if (!failureReason) return;
    try {
      await navigator.clipboard.writeText(failureReason);
      setCopiedError(true);
      setTimeout(() => setCopiedError(false), 1800);
    } catch {
      toast.error("Unable to copy error message.");
    }
  };
  const filteredSteps = React.useMemo(() => {
    if (phaseTab === "all") return displaySteps;
    if (phaseTab === "setup") {
      return displaySteps.filter((s) =>
        ["sandbox_allocate", "repo_checkout", "baseline_testing"].includes(
          s.node
        )
      );
    }
    return displaySteps.filter(
      (s) =>
        !["sandbox_allocate", "repo_checkout", "baseline_testing"].includes(
          s.node
        )
    );
  }, [displaySteps, phaseTab]);

  const isApprovalGate =
    Boolean(pendingApproval) || interruption?.interruptionType === "approval";

  const renderBadge = () => {
    if (isApprovalGate) {
      return (
        <Badge variant="awaiting_approval" pulse>
          Awaiting Approval
        </Badge>
      );
    }
    if (status === "awaiting_input" || interruption) {
      return (
        <Badge variant="waiting" pulse>
          Awaiting Clarification
        </Badge>
      );
    }
    if (status === "completed" || status === "succeeded") {
      return <Badge variant="succeeded">Completed</Badge>;
    }
    if (status === "cancelled") {
      return <Badge variant="cancelled">Cancelled</Badge>;
    }
    if (status === "failed") {
      return <Badge variant="failed">Failed</Badge>;
    }
    if (status === "queued") {
      return (
        <Badge variant="queued" pulse>
          Queued
        </Badge>
      );
    }
    return (
      <Badge variant="running" pulse>
        Running
      </Badge>
    );
  };

  const effectiveBudget = budgetSummary ?? {
    taskCostCents: 0,
    maxTaskCostCents: 500,
    tokensUsed: 0,
    partialDiff: null,
  };
  const costPct =
    effectiveBudget.maxTaskCostCents <= 0
      ? effectiveBudget.taskCostCents > 0
        ? 100
        : 0
      : Math.min(
          100,
          Math.round(
            (effectiveBudget.taskCostCents / effectiveBudget.maxTaskCostCents) *
              100
          )
        );

  return (
    <div className="space-y-6">
      {/* Top Navigation & Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
          >
            <Link href="/tasks" aria-label="Back to tasks">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {renderBadge()}
              <span className="break-all font-mono text-xs text-muted-foreground">
                {taskId}
              </span>
            </div>
            <h1 className="font-wide mt-1.5 break-words text-xl font-bold leading-tight text-bone sm:text-2xl">
              {taskMeta.title}
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {(status === "failed" || status === "cancelled") && (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => void handleRerun()}
              disabled={isRerunning}
              className="gap-1.5"
            >
              {isRerunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>Re-run Task</span>
            </Button>
          )}
          {status !== "cancelled" &&
            status !== "completed" &&
            status !== "failed" && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleAbort}
                disabled={isAborting}
                className="gap-1.5 text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
              >
                {isAborting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                <span>Abort Task</span>
              </Button>
            )}
        </div>
      </div>

      {/* Approval Gate Card (org:admin required) */}
      {isApprovalGate && (
        <Card className="border-rose-500/40 bg-rose-500/10 shadow-lg">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-300">
                <ShieldAlert className="h-5 w-5" />
                <CardTitle className="text-sm font-semibold">
                  Guardrail Approval Required
                </CardTitle>
              </div>
              {pendingApproval && (
                <Badge variant="awaiting_approval">
                  {pendingApproval.riskCategory}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <p className="text-sm text-foreground font-medium">
              {pendingApproval?.actionSummary || interruption?.prompt}
            </p>
            {pendingApproval && (
              <pre className="rounded-md bg-background/80 border border-border p-3 font-mono text-[11px] overflow-x-auto text-muted-foreground">
                {JSON.stringify(pendingApproval.actionPayload, null, 2)}
              </pre>
            )}

            {isAdmin && pendingApproval ? (
              <div className="space-y-3 pt-1">
                <Input
                  value={approvalNote}
                  onChange={(e) => setApprovalNote(e.target.value)}
                  placeholder="Optional audit note for this decision..."
                  aria-label="Approval decision note"
                  className="bg-background/80 text-xs"
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isDecidingApproval}
                    onClick={() => void handleApprovalDecision("approved")}
                    className="gap-1.5 bg-signal-600 text-white hover:bg-signal-500"
                  >
                    {isDecidingApproval ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    <span>Approve Action</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={isDecidingApproval}
                    onClick={() => void handleApprovalDecision("rejected")}
                    className="gap-1.5"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Reject Action</span>
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-amber-300">
                An organization administrator (
                <code className="font-mono">org:admin</code>) must approve or
                reject this risky action before execution can continue.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Human in the loop Clarification Banner */}
      {interruption && !isApprovalGate && (
        <Card className="border-amber-500/40 bg-amber-500/10 shadow-lg">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2 text-amber-400">
              <HelpCircle className="h-5 w-5" />
              <CardTitle className="text-sm font-semibold">
                Clarification Requested by Agent
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-foreground font-medium">
              {interruption.prompt}
            </p>

            {interruption.options && interruption.options.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {interruption.options.map((option) => (
                  <Button
                    key={option}
                    type="button"
                    variant={selectedOption === option ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setSelectedOption(option);
                      setClarificationResponse(option);
                    }}
                    className={
                      selectedOption === option
                        ? "bg-amber-500 text-stone-950 font-medium hover:bg-amber-400"
                        : "border-amber-500/30 text-amber-200 hover:bg-amber-500/20"
                    }
                  >
                    {option}
                  </Button>
                ))}
              </div>
            )}

            <form
              onSubmit={handleRespondClarification}
              className="flex items-center gap-2 pt-2"
            >
              <Input
                value={clarificationResponse}
                onChange={(e) => setClarificationResponse(e.target.value)}
                placeholder="Type your clarification or choice..."
                className="bg-background/80 border-amber-500/30 text-xs"
              />
              <Button
                type="submit"
                size="sm"
                disabled={isResponding}
                className="bg-amber-500 text-stone-950 hover:bg-amber-400 font-medium gap-1.5"
              >
                {isResponding ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>Submit</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Split Pane: Metadata & Steps on Left, Terminal & Guidance on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Pane: Metadata, Cost Meter, and Execution Steps */}
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                Task Metadata
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex items-start justify-between gap-3 py-1 border-b border-border/50">
                <span className="text-muted-foreground flex items-center gap-1.5 shrink-0">
                  <FolderGit2 className="h-3.5 w-3.5 text-stone-300" />
                  Repository
                </span>
                <span className="font-mono font-medium text-foreground text-right break-all min-w-0">
                  {taskMeta.repo}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 py-1 border-b border-border/50">
                <span className="text-muted-foreground flex items-center gap-1.5 shrink-0">
                  <GitBranch className="h-3.5 w-3.5 text-stone-400" />
                  Branch
                </span>
                <span className="font-mono font-medium text-foreground text-right break-all min-w-0">
                  {taskMeta.branch}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 py-1 border-b border-border/50">
                <span className="text-muted-foreground flex items-center gap-1.5 shrink-0">
                  <Cpu className="h-3.5 w-3.5 text-signal-400" />
                  Sandbox
                </span>
                <span className="font-mono font-medium text-signal-400 text-right break-all min-w-0">
                  {sandboxDisplay}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 py-1 border-b border-border/50">
                <span className="text-muted-foreground flex items-center gap-1.5 shrink-0">
                  <Clock className="h-3.5 w-3.5 text-stone-400" />
                  Elapsed
                </span>
                <span className="font-mono text-foreground text-right">
                  {elapsedDisplay}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 py-1">
                <span className="text-muted-foreground flex items-center gap-1.5 shrink-0">
                  <Layers className="h-3.5 w-3.5 text-stone-300" />
                  Agent Model
                </span>
                <span
                  title={agentModelDisplay}
                  className="font-mono text-foreground text-right break-all min-w-0"
                >
                  {agentModelDisplay}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* Live Task Cost & Budget Meter */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                <DollarSign className="h-4 w-4 text-signal-400" />
                Budget & Usage Meter
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between font-mono">
                <span className="text-foreground font-medium">
                  {formatCents(effectiveBudget.taskCostCents)} /{" "}
                  {formatCents(effectiveBudget.maxTaskCostCents)}
                  {effectiveBudget.maxTaskCostCents === 0 ? " (Free)" : ""}
                </span>
                <span className="text-muted-foreground">
                  {effectiveBudget.tokensUsed.toLocaleString("en-US")} tokens
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Task budget usage"
                aria-valuemin={0}
                aria-valuemax={effectiveBudget.maxTaskCostCents}
                aria-valuenow={effectiveBudget.taskCostCents}
                className="h-2 w-full rounded-full bg-secondary overflow-hidden"
              >
                <div
                  className={
                    costPct >= 90
                      ? "h-full bg-destructive transition-all"
                      : costPct >= 70
                        ? "h-full bg-amber-500 transition-all"
                        : "h-full bg-signal-500 transition-all"
                  }
                  style={{ width: `${costPct}%` }}
                />
              </div>
              {parsedFailure && (
                <div
                  role="alert"
                  className="w-full min-w-0 overflow-hidden rounded-lg border border-rose-500/40 bg-rose-500/10"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-rose-500/20 bg-rose-500/15 px-3 py-1.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-rose-300">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      Execution Halted
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyError()}
                      aria-label="Copy error details"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-rose-200/80 transition-colors hover:bg-rose-500/20 hover:text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {copiedError ? (
                        <>
                          <Check className="h-3 w-3 text-signal-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="min-w-0 space-y-2 p-3">
                    <p className="font-mono text-[11px] leading-relaxed text-rose-200 break-words [overflow-wrap:anywhere]">
                      Halted: {parsedFailure.headline}
                    </p>
                    {parsedFailure.jsonDetails && (
                      <pre className="max-h-40 w-full overflow-auto rounded border border-rose-500/25 bg-background/80 p-2 font-mono text-[10px] leading-relaxed text-rose-200/90 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                        {parsedFailure.jsonDetails}
                      </pre>
                    )}
                  </div>
                </div>
              )}
              {effectiveBudget.partialDiff && (
                <details className="pt-1">
                  <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">
                    View Preserved Partial Diff
                  </summary>
                  <pre className="mt-2 max-h-40 overflow-auto rounded border border-border bg-background p-2 font-mono text-[10px] text-muted-foreground">
                    {effectiveBudget.partialDiff}
                  </pre>
                </details>
              )}
            </CardContent>
          </Card>

          {/* LangGraph Steps Timeline */}
          <Card>
            <CardHeader className="pb-3 space-y-2">
              <CardTitle className="text-sm font-semibold">
                LangGraph Node Steps
              </CardTitle>
              <Tabs
                value={phaseTab}
                onValueChange={(v) =>
                  setPhaseTab(v as "all" | "setup" | "execution")
                }
              >
                <TabsList className="h-7 bg-muted/60">
                  <TabsTrigger value="all" className="text-[11px] px-2 py-0.5">
                    All
                  </TabsTrigger>
                  <TabsTrigger
                    value="setup"
                    className="text-[11px] px-2 py-0.5"
                  >
                    Setup
                  </TabsTrigger>
                  <TabsTrigger
                    value="execution"
                    className="text-[11px] px-2 py-0.5"
                  >
                    Loop
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent>
              {filteredSteps.length === 0 ? (
                <div className="rounded-md border border-dashed border-border/80 bg-background/40 px-3 py-4 text-center text-xs text-muted-foreground">
                  {phaseTab === "all"
                    ? status === "queued"
                      ? "Task queued — awaiting worker execution steps..."
                      : "No workflow steps recorded for this run yet."
                    : "No workflow steps recorded in this phase yet."}
                </div>
              ) : (
                <div className="relative pl-6 space-y-4 border-l-2 border-border ml-2 text-xs">
                  {filteredSteps.map((step) => {
                    const isDone = step.status === "completed";
                    const isRunning = step.status === "running";
                    const isFailed = step.status === "failed";

                    return (
                      <div key={step.node} className="relative">
                        {isDone && (
                          <span className="absolute -left-[31px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-signal-500 text-stone-950 font-bold text-[10px]">
                            ✓
                          </span>
                        )}
                        {isRunning && (
                          <span className="absolute -left-[31px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-signal-400 animate-pulse text-stone-950 font-bold text-[10px]">
                            ●
                          </span>
                        )}
                        {isFailed && (
                          <span className="absolute -left-[31px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-stone-950 font-bold text-[10px]">
                            ✕
                          </span>
                        )}
                        {!isDone && !isRunning && !isFailed && (
                          <span className="absolute -left-[31px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-stone-800 text-stone-400 text-[10px]">
                            ○
                          </span>
                        )}
                        <div
                          className={
                            isRunning
                              ? "font-medium text-signal-400"
                              : isFailed
                                ? "font-medium text-rose-400"
                                : "font-medium text-foreground"
                          }
                        >
                          {step.node}
                        </div>
                        <div className="text-[11px] text-muted-foreground capitalize">
                          {step.status}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Pane: Live Streaming Terminal & Developer Steering */}
        <div className="lg:col-span-8 space-y-3">
          {(error || loadError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium text-rose-200 break-words">
                  {error ?? loadError}
                </p>
                {error &&
                  !error.startsWith("Authentication failed") &&
                  !error.endsWith("not found") &&
                  isLiveRun && (
                    <p className="text-[11px] text-rose-200/80">
                      Automatically polling task transcript every 3s while live
                      stream reconnects.
                    </p>
                  )}
              </div>
            </div>
          )}

          {isLiveRun && !error && (
            <div
              role="status"
              className={
                idleSeconds >= 45 &&
                status !== "awaiting_input" &&
                status !== "awaiting_approval"
                  ? "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                  : "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
              }
            >
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-signal-400" />
                <span className="truncate font-medium text-foreground">
                  {describeWorkflowStep(activeStep?.node, status)}
                </span>
              </div>
              {idleSeconds >= 45 &&
              status !== "awaiting_input" &&
              status !== "awaiting_approval" ? (
                <span className="text-[11px] text-amber-300">
                  No new output for {idleSeconds}s — waiting on sandbox or model
                  provider (Abort anytime if stalled)
                </span>
              ) : activeStep ? (
                <span className="font-mono text-[11px] text-signal-400 shrink-0">
                  {activeStep.node}
                </span>
              ) : null}
            </div>
          )}

          <div className="h-[min(580px,70svh)] min-h-[360px]">
            <TerminalViewer
              logs={logs}
              isStreaming={isStreaming}
              title={`Live Sandbox Terminal (${sandboxProviderLabel})`}
              className="h-full"
            />
          </div>

          {/* Developer Steering Guidance Input Bar */}
          <form
            onSubmit={handleSendGuidance}
            className="flex items-center gap-2 bg-card border border-border p-2 rounded-lg shadow-sm"
          >
            <Input
              value={guidanceText}
              onChange={(e) => setGuidanceText(e.target.value)}
              placeholder="Send guidance to steer running agent (e.g. 'Use uv instead of pip', 'Prioritize auth check')..."
              disabled={
                isSubmittingGuidance ||
                status === "completed" ||
                status === "cancelled"
              }
              className="text-xs border-0 focus-visible:ring-1"
            />
            <Button
              type="submit"
              size="sm"
              disabled={
                !guidanceText.trim() ||
                isSubmittingGuidance ||
                status === "completed" ||
                status === "cancelled"
              }
              className="gap-1.5 shrink-0"
            >
              {isSubmittingGuidance ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Steer Agent</span>
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}

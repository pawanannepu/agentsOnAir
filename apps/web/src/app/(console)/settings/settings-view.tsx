"use client";

import * as React from "react";
import Link from "next/link";
import {
  Cpu,
  Shield,
  Save,
  ShieldAlert,
  ArrowLeft,
  Loader2,
  DollarSign,
  Network,
  Building2,
} from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBreadcrumbs } from "@/components/layout/breadcrumb-context";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import { OrgReviewGuidelinesCard } from "@/components/settings/org-review-guidelines-card";
import { ModelProvidersCard } from "@/components/settings/model-providers-card";
import { GitHubAccessCard } from "@/components/settings/github-access-card";
import {
  SandboxProviderSection,
  type SandboxProviderType,
} from "@/components/settings/sandbox-provider-section";
import {
  OrgIdentityAndDangerPanel,
  OrgInvitationsPanel,
  OrgMembersPanel,
  type OrgSummary,
} from "@/components/settings/org-admin-panels";
import {
  AddOrganizationDialog,
  OrgWorkspacesPanel,
} from "@/components/settings/org-workspaces-panel";

export interface SettingsViewProps {
  canPersistToApi?: boolean;
  isAdmin?: boolean;
  activeOrgId?: string | null;
  initialOrganizations?: OrgSummary[];
  getToken?: () => Promise<string | null>;
}

const RISK_CATEGORY_LABELS: Array<{
  id: string;
  label: string;
  description: string;
}> = [
  {
    id: "destructive_shell",
    label: "Destructive Shell Commands",
    description: "rm -rf, mkfs, dd, chmod 777, hard resets",
  },
  {
    id: "external_network",
    label: "External Network Tools",
    description: "curl, wget, nc, ssh, scp invocations",
  },
  {
    id: "sensitive_path_edit",
    label: "Sensitive Path Edits",
    description: ".github/workflows/**, .env*, **/auth/**",
  },
  {
    id: "force_git_op",
    label: "Force Git Operations",
    description: "git push --force, rebase, reset --hard",
  },
  {
    id: "large_diff",
    label: "Large Diff Threshold",
    description: "PR diffs exceeding configured line cap",
  },
];

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function SettingsView({
  canPersistToApi = false,
  isAdmin = true,
  activeOrgId = null,
  initialOrganizations = [],
  getToken,
}: SettingsViewProps) {
  const [addOrgOpen, setAddOrgOpen] = React.useState(false);
  const [orgReloadNonce, setOrgReloadNonce] = React.useState(0);
  const [localOrgs, setLocalOrgs] =
    React.useState<OrgSummary[]>(initialOrganizations);
  const [localActiveOrgId, setLocalActiveOrgId] = React.useState<string | null>(
    activeOrgId ?? initialOrganizations[0]?.id ?? null
  );
  const [provider, setProvider] = React.useState<SandboxProviderType>("docker");
  const [timeoutMinutes, setTimeoutMinutes] = React.useState("10");
  const [protectedBranches, setProtectedBranches] = React.useState(
    "main, master, release/*"
  );
  const [requireApprovalFor, setRequireApprovalFor] = React.useState<string[]>([
    "destructive_shell",
    "external_network",
    "sensitive_path_edit",
    "force_git_op",
    "large_diff",
  ]);
  const [maxTaskCostCents, setMaxTaskCostCents] = React.useState("500");
  const [maxMonthlyOrgCostCents, setMaxMonthlyOrgCostCents] =
    React.useState("10000");
  const [maxCycles, setMaxCycles] = React.useState("3");
  const [networkEgressMode, setNetworkEgressMode] =
    React.useState("off_after_install");
  const [allowedEgressDomains, setAllowedEgressDomains] = React.useState("");
  const [largeDiffLinesThreshold, setLargeDiffLinesThreshold] =
    React.useState("500");
  const [usage, setUsage] = React.useState<{
    billing_month: string;
    total_tokens: number;
    total_cost_cents: number;
    max_monthly_org_cost_cents: number;
    remaining_cents: number;
    max_task_cost_cents?: number;
    budget_source?: string;
    active_provider?: string | null;
    active_model?: string | null;
    is_free_tier?: boolean;
    provider_key_limit_usd?: number | null;
    provider_key_usage_usd?: number | null;
    provider_key_remaining_usd?: number | null;
    provider_account_credits_usd?: number | null;
    provider_account_remaining_usd?: number | null;
  } | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);

  useBreadcrumbs([{ label: "Settings" }]);

  const refreshUsageSummary = React.useCallback(async () => {
    if (!canPersistToApi || !isAdmin) return;
    try {
      const usageRes = await agentFetchJson<{
        billing_month: string;
        total_tokens: number;
        total_cost_cents: number;
        max_monthly_org_cost_cents: number;
        remaining_cents: number;
        max_task_cost_cents?: number;
        budget_source?: string;
        active_provider?: string | null;
        active_model?: string | null;
        is_free_tier?: boolean;
        provider_key_limit_usd?: number | null;
        provider_key_usage_usd?: number | null;
        provider_key_remaining_usd?: number | null;
        provider_account_credits_usd?: number | null;
        provider_account_remaining_usd?: number | null;
      }>("/api/v1/organizations/usage", { getToken });
      if (usageRes.ok) {
        setUsage(usageRes.data);
      }
    } catch {
      // Ignore transient refresh failure
    }
  }, [canPersistToApi, getToken, isAdmin]);

  React.useEffect(() => {
    if (!canPersistToApi || !isAdmin) {
      return;
    }
    let active = true;

    const loadSettingsAndUsage = async () => {
      try {
        const [settingsRes, guardrailsRes, usageRes] = await Promise.all([
          agentFetchJson<{ settings?: Record<string, unknown> }>(
            "/api/v1/organizations/settings",
            { getToken }
          ),
          agentFetchJson<{
            protected_branches?: string[];
            require_approval_for?: string[];
            max_task_cost_cents?: number;
            max_monthly_org_cost_cents?: number;
            timeout_minutes?: number;
            max_cycles?: number;
            network_egress_mode?: string;
            allowed_egress_domains?: string[];
            large_diff_lines_threshold?: number;
          }>("/api/v1/organizations/guardrails", { getToken }),
          agentFetchJson<{
            billing_month: string;
            total_tokens: number;
            total_cost_cents: number;
            max_monthly_org_cost_cents: number;
            remaining_cents: number;
            max_task_cost_cents?: number;
            budget_source?: string;
            active_provider?: string | null;
            active_model?: string | null;
            is_free_tier?: boolean;
            provider_key_limit_usd?: number | null;
            provider_key_usage_usd?: number | null;
            provider_key_remaining_usd?: number | null;
            provider_account_credits_usd?: number | null;
            provider_account_remaining_usd?: number | null;
          }>("/api/v1/organizations/usage", { getToken }),
        ]);

        if (settingsRes.ok && active && settingsRes.data.settings) {
          const s = settingsRes.data.settings;
          if (
            s.sandbox_provider === "e2b" ||
            s.sandbox_provider === "docker" ||
            s.sandbox_provider === "remote_http"
          ) {
            setProvider(s.sandbox_provider);
          }
          if (typeof s.timeout_minutes === "number") {
            setTimeoutMinutes(String(s.timeout_minutes));
          }
        }

        if (guardrailsRes.ok && active) {
          const g = guardrailsRes.data;
          if (Array.isArray(g.protected_branches)) {
            setProtectedBranches(g.protected_branches.join(", "));
          }
          if (Array.isArray(g.require_approval_for)) {
            setRequireApprovalFor(g.require_approval_for);
          }
          if (typeof g.max_task_cost_cents === "number") {
            setMaxTaskCostCents(String(g.max_task_cost_cents));
          }
          if (typeof g.max_monthly_org_cost_cents === "number") {
            setMaxMonthlyOrgCostCents(String(g.max_monthly_org_cost_cents));
          }
          if (typeof g.timeout_minutes === "number") {
            setTimeoutMinutes(String(g.timeout_minutes));
          }
          if (typeof g.max_cycles === "number") {
            setMaxCycles(String(g.max_cycles));
          }
          if (typeof g.network_egress_mode === "string") {
            setNetworkEgressMode(g.network_egress_mode);
          }
          if (Array.isArray(g.allowed_egress_domains)) {
            setAllowedEgressDomains(g.allowed_egress_domains.join(", "));
          }
          if (typeof g.large_diff_lines_threshold === "number") {
            setLargeDiffLinesThreshold(String(g.large_diff_lines_threshold));
          }
        }

        if (usageRes.ok && active) {
          setUsage(usageRes.data);
        }
      } catch {
        // Keep defaults if engine is offline during preview
      }
    };

    void loadSettingsAndUsage();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken, isAdmin]);

  const toggleRiskCategory = (category: string) => {
    setRequireApprovalFor((prev) =>
      prev.includes(category)
        ? prev.filter((item) => item !== category)
        : [...prev, category]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!canPersistToApi) {
      toast.success("Workspace configuration saved successfully.");
      return;
    }

    const parsedBranches = protectedBranches
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedDomains = allowedEgressDomains
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    setIsSaving(true);
    try {
      const res = await agentFetchJson<{ id: string }>(
        "/api/v1/organizations/settings",
        {
          method: "PATCH",
          getToken,
          body: {
            sandbox_provider: provider,
            timeout_minutes: Number(timeoutMinutes),
            protected_branches: parsedBranches,
            require_approval_for: requireApprovalFor,
            max_task_cost_cents: Number(maxTaskCostCents),
            max_monthly_org_cost_cents: Number(maxMonthlyOrgCostCents),
            max_cycles: Number(maxCycles),
            network_egress_mode: networkEgressMode,
            allowed_egress_domains: parsedDomains,
            large_diff_lines_threshold: Number(largeDiffLinesThreshold),
          },
        }
      );

      if (!res.ok) {
        toast.error(res.message || "Failed to save workspace configuration.");
        return;
      }

      toast.success("Workspace configuration saved successfully.");
    } catch {
      toast.error("Unable to reach agent engine to save configuration.");
    } finally {
      setIsSaving(false);
    }
  };

  const monthlyCap =
    usage?.max_monthly_org_cost_cents ??
    Math.max(1, Number(maxMonthlyOrgCostCents) || 10000);
  const monthlyUsed = usage?.total_cost_cents ?? 0;
  const monthlyRemaining =
    usage?.remaining_cents ?? Math.max(0, monthlyCap - monthlyUsed);
  const spendPct =
    monthlyCap <= 0
      ? monthlyUsed > 0
        ? 100
        : 0
      : Math.min(100, Math.round((monthlyUsed / monthlyCap) * 100));

  const handleOrganizationCreated = (created: OrgSummary) => {
    if (!canPersistToApi) {
      setLocalOrgs((prev) => [...prev, created]);
      setLocalActiveOrgId(created.id);
    } else {
      setLocalActiveOrgId(created.id);
      setOrgReloadNonce((n) => n + 1);
    }
  };

  if (!isAdmin) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="flex flex-col justify-between gap-5 border-b border-dashed border-[oklch(95%_0.01_80/0.14)] pb-7 sm:items-start lg:flex-row lg:items-end">
          <div>
            <h1 className="font-display text-[2.4rem] text-bone lg:text-[3.1rem]">
              Workspace Settings
            </h1>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
              Read only organization summary and membership controls. Admin
              settings require <code className="font-mono">org:admin</code>.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setAddOrgOpen(true)}
            className="gap-1.5 shrink-0"
          >
            <Building2 className="h-4 w-4" aria-hidden="true" />
            <span>+ Add Organization</span>
          </Button>
        </div>

        <OrgWorkspacesPanel
          canPersistToApi={canPersistToApi}
          activeOrgId={localActiveOrgId}
          initialOrganizations={localOrgs}
          reloadNonce={orgReloadNonce}
          onOpenAddDialog={() => setAddOrgOpen(true)}
          onOrganizationsSynced={(nextOrgs, nextActiveId) => {
            if (!canPersistToApi) {
              setLocalOrgs(nextOrgs);
              setLocalActiveOrgId(nextActiveId);
            }
          }}
        />

        <OrgIdentityAndDangerPanel
          canPersistToApi={canPersistToApi}
          getToken={getToken}
          isAdmin={false}
        />

        <AddOrganizationDialog
          open={addOrgOpen}
          onOpenChange={setAddOrgOpen}
          canPersistToApi={canPersistToApi}
          onOrganizationCreated={handleOrganizationCreated}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col justify-between gap-5 border-b border-dashed border-[oklch(95%_0.01_80/0.14)] pb-7 sm:items-start lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-[2.4rem] text-bone lg:text-[3.1rem]">
            Workspace Settings
          </h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
            Configure organization identity, AI model provider keys, members,
            invitations, execution sandboxes, branch protection, and spending
            caps.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => setAddOrgOpen(true)}
          className="gap-1.5 shrink-0"
        >
          <Building2 className="h-4 w-4" aria-hidden="true" />
          <span>+ Add Organization</span>
        </Button>
      </div>

      <Tabs defaultValue="general" className="w-full space-y-6">
        <TabsList>
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="organizations">Organizations</TabsTrigger>
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="invitations">Invitations</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-6">
          <OrgIdentityAndDangerPanel
            canPersistToApi={canPersistToApi}
            getToken={getToken}
            isAdmin={true}
          />

          {/* Monthly Organization Spend Meter */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <DollarSign className="h-4 w-4 text-signal-400" />
                  Monthly Organization Spend (
                  {usage?.billing_month ?? "Current UTC"})
                </CardTitle>
                {usage?.budget_source === "provider_key" && (
                  <span className="rounded-full border border-signal-500/40 bg-signal-500/10 px-2 py-0.5 font-mono text-[11px] text-signal-300">
                    {monthlyCap === 0
                      ? "Free Tier ($0.00 Key Limit)"
                      : `Synced from ${usage.active_provider ?? "Provider"} Key`}
                  </span>
                )}
                {usage?.budget_source === "manual_budget" && (
                  <span className="rounded-full border border-stone-500/40 bg-stone-500/10 px-2 py-0.5 font-mono text-[11px] text-stone-200">
                    {monthlyCap === 0
                      ? "Free Models Only ($0.00 Budget)"
                      : "Model Budget Filter"}
                  </span>
                )}
              </div>
              <CardDescription className="text-xs">
                Real time aggregated LLM spend across autonomous tasks and pull
                request reviews.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex items-center justify-between font-mono">
                <span className="text-foreground font-medium">
                  {formatCents(monthlyUsed)} spent of {formatCents(monthlyCap)}{" "}
                  cap
                </span>
                <span className="text-muted-foreground">
                  {(usage?.total_tokens ?? 0).toLocaleString("en-US")} tokens ·{" "}
                  {formatCents(monthlyRemaining)} remaining
                </span>
              </div>
              {(typeof usage?.provider_key_limit_usd === "number" ||
                typeof usage?.provider_account_credits_usd === "number") && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                  {typeof usage?.provider_key_limit_usd === "number" && (
                    <span>
                      Key Budget:{" "}
                      {`$${usage.provider_key_limit_usd.toFixed(2)}`}
                    </span>
                  )}
                  {typeof usage?.provider_key_usage_usd === "number" && (
                    <span>
                      Key Usage:{" "}
                      {usage.provider_key_usage_usd > 0 &&
                      usage.provider_key_usage_usd < 0.01
                        ? `$${usage.provider_key_usage_usd.toFixed(4)}`
                        : `$${usage.provider_key_usage_usd.toFixed(2)}`}
                    </span>
                  )}
                  {typeof usage?.provider_key_remaining_usd === "number" && (
                    <span>
                      Key Remaining:{" "}
                      {`$${usage.provider_key_remaining_usd.toFixed(2)}`}
                    </span>
                  )}
                  {typeof usage?.provider_account_credits_usd === "number" && (
                    <span>
                      Account Credits:{" "}
                      {`$${(
                        usage.provider_account_remaining_usd ??
                        usage.provider_account_credits_usd
                      ).toFixed(2)}`}{" "}
                      / {`$${usage.provider_account_credits_usd.toFixed(2)}`}
                    </span>
                  )}
                </div>
              )}
              <div
                role="progressbar"
                aria-label="Monthly organization spend"
                aria-valuemin={0}
                aria-valuemax={monthlyCap}
                aria-valuenow={monthlyUsed}
                className="h-2.5 w-full rounded-full bg-secondary overflow-hidden"
              >
                <div
                  className={
                    spendPct >= 90
                      ? "h-full bg-destructive transition-all"
                      : spendPct >= 70
                        ? "h-full bg-amber-500 transition-all"
                        : "h-full bg-signal-500 transition-all"
                  }
                  style={{ width: `${spendPct}%` }}
                />
              </div>
            </CardContent>
          </Card>

          <ModelProvidersCard
            canPersistToApi={canPersistToApi}
            getToken={getToken}
            onBudgetStateChanged={() => {
              void refreshUsageSummary();
            }}
          />

          <GitHubAccessCard
            canPersistToApi={canPersistToApi}
            getToken={getToken}
          />

          <form onSubmit={handleSave} className="space-y-6">
            {/* Sandbox Execution Settings */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-signal-400" />
                  Sandbox Execution Provider
                </CardTitle>
                <CardDescription className="text-xs">
                  Select the compute environment and active runtime limits for
                  untrusted agent code.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <SandboxProviderSection
                  provider={provider}
                  onProviderChange={setProvider}
                  canPersistToApi={canPersistToApi}
                  getToken={getToken}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border/60">
                  <div className="space-y-2">
                    <label
                      htmlFor="timeout-minutes"
                      className="text-xs font-medium text-foreground"
                    >
                      Task Execution Timeout (Minutes)
                    </label>
                    <Input
                      id="timeout-minutes"
                      type="number"
                      min="1"
                      max="60"
                      value={timeoutMinutes}
                      onChange={(e) => setTimeoutMinutes(e.target.value)}
                      className="w-full sm:w-40 font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Active execution budget (1 to 60 minutes, excluding
                      approval pauses).
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="max-cycles"
                      className="text-xs font-medium text-foreground"
                    >
                      Max Review Cycles
                    </label>
                    <Input
                      id="max-cycles"
                      type="number"
                      min="1"
                      max="10"
                      value={maxCycles}
                      onChange={(e) => setMaxCycles(e.target.value)}
                      className="w-full sm:w-40 font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Maximum Forge and Reviewer fix cycles per task (1 to 10).
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Budget Limits & Egress Isolation */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Network className="h-4 w-4 text-stone-300" />
                  Budgets & Network Egress
                </CardTitle>
                <CardDescription className="text-xs">
                  Configure integer cent spending caps and outbound sandbox
                  network isolation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {(usage?.budget_source === "provider_key" ||
                  usage?.budget_source === "manual_budget") && (
                  <p className="rounded-md border border-signal-500/30 bg-signal-500/10 px-3 py-2 text-xs text-signal-200">
                    Effective runtime cap is{" "}
                    <span className="font-mono font-semibold">
                      {formatCents(monthlyCap)}/month
                    </span>{" "}
                    and{" "}
                    <span className="font-mono font-semibold">
                      {formatCents(
                        usage.max_task_cost_cents ??
                          (Number(maxTaskCostCents) || 0)
                      )}
                      /task
                    </span>{" "}
                    from{" "}
                    {usage.budget_source === "provider_key"
                      ? `your ${usage.active_provider ?? "provider"} API key limit`
                      : "your active Model Budget Filter"}
                    .
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <label
                      htmlFor="max-task-cost-cents"
                      className="text-xs font-medium text-foreground"
                    >
                      Max Task Cost (Cents)
                    </label>
                    <Input
                      id="max-task-cost-cents"
                      type="number"
                      min="1"
                      value={maxTaskCostCents}
                      onChange={(e) => setMaxTaskCostCents(e.target.value)}
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {formatCents(Number(maxTaskCostCents) || 0)} per task run
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="max-monthly-cost-cents"
                      className="text-xs font-medium text-foreground"
                    >
                      Max Monthly Org Cost (Cents)
                    </label>
                    <Input
                      id="max-monthly-cost-cents"
                      type="number"
                      min="1"
                      value={maxMonthlyOrgCostCents}
                      onChange={(e) =>
                        setMaxMonthlyOrgCostCents(e.target.value)
                      }
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {formatCents(Number(maxMonthlyOrgCostCents) || 0)} monthly
                      cap
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="large-diff-threshold"
                      className="text-xs font-medium text-foreground"
                    >
                      Large Diff Threshold (Lines)
                    </label>
                    <Input
                      id="large-diff-threshold"
                      type="number"
                      min="1"
                      value={largeDiffLinesThreshold}
                      onChange={(e) =>
                        setLargeDiffLinesThreshold(e.target.value)
                      }
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Added + removed diff lines requiring approval
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-2">
                    <label
                      htmlFor="network-egress-select"
                      className="text-xs font-medium text-foreground"
                    >
                      Sandbox Network Egress Mode
                    </label>
                    <Select
                      value={networkEgressMode}
                      onValueChange={setNetworkEgressMode}
                    >
                      <SelectTrigger id="network-egress-select">
                        <SelectValue placeholder="Select egress mode" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off_after_install">
                          Off After Install (Recommended)
                        </SelectItem>
                        <SelectItem value="allowlist">
                          Domain Allowlist Only
                        </SelectItem>
                        <SelectItem value="unrestricted">
                          Unrestricted
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="allowed-egress-domains"
                      className="text-xs font-medium text-foreground"
                    >
                      Allowed Egress Domains (comma separated)
                    </label>
                    <Input
                      id="allowed-egress-domains"
                      value={allowedEgressDomains}
                      onChange={(e) => setAllowedEgressDomains(e.target.value)}
                      placeholder="registry.npmjs.org, *.pypi.org"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Security and Approval Rules */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Shield className="h-4 w-4 text-stone-300" />
                  Guardrails & Tenant Isolation
                </CardTitle>
                <CardDescription className="text-xs">
                  Protected branch enforcement, risky action approval gates, and
                  audit immutability.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="space-y-2">
                  <label
                    htmlFor="protected-branches-input"
                    className="text-xs font-medium text-foreground"
                  >
                    Protected Branch Patterns (comma separated globs)
                  </label>
                  <Input
                    id="protected-branches-input"
                    value={protectedBranches}
                    onChange={(e) => setProtectedBranches(e.target.value)}
                    placeholder="main, master, release/*"
                    className="font-mono text-xs"
                  />
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-xs font-medium text-foreground mb-1">
                    Require Human Approval For
                  </legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {RISK_CATEGORY_LABELS.map((item) => {
                      const checked = requireApprovalFor.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className="flex items-start gap-2.5 rounded-md border border-border p-2.5 cursor-pointer hover:bg-accent/40"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRiskCategory(item.id)}
                            className="mt-0.5 h-4 w-4 rounded border-border accent-signal-500"
                          />
                          <div>
                            <div className="font-medium text-foreground">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {item.description}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="flex items-center justify-between py-2 border-t border-border/50">
                  <div>
                    <div className="font-medium text-foreground">
                      Protected Branch Guard
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Prevent autonomous agents from pushing directly to
                      protected branches.
                    </div>
                  </div>
                  <span className="text-signal-400 font-medium font-mono text-[11px]">
                    Enforced
                  </span>
                </div>

                <div className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-medium text-foreground">
                      Database Trigger Immutability
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Audit log records are append only and protected from
                      alteration or deletion.
                    </div>
                  </div>
                  <span className="text-signal-400 font-medium font-mono text-[11px]">
                    Active
                  </span>
                </div>
              </CardContent>
              <CardFooter className="pt-2 border-t border-border flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSaving}
                  className="gap-1.5"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save Changes</span>
                </Button>
              </CardFooter>
            </Card>
          </form>

          <OrgReviewGuidelinesCard
            canPersistToApi={canPersistToApi}
            getToken={getToken}
          />
        </TabsContent>

        <TabsContent value="organizations">
          <OrgWorkspacesPanel
            canPersistToApi={canPersistToApi}
            activeOrgId={localActiveOrgId}
            initialOrganizations={localOrgs}
            reloadNonce={orgReloadNonce}
            onOpenAddDialog={() => setAddOrgOpen(true)}
            onOrganizationsSynced={(nextOrgs, nextActiveId) => {
              if (!canPersistToApi) {
                setLocalOrgs(nextOrgs);
                setLocalActiveOrgId(nextActiveId);
              }
            }}
          />
        </TabsContent>

        <TabsContent value="members">
          <OrgMembersPanel
            canPersistToApi={canPersistToApi}
            getToken={getToken}
          />
        </TabsContent>

        <TabsContent value="invitations">
          <OrgInvitationsPanel
            canPersistToApi={canPersistToApi}
            getToken={getToken}
          />
        </TabsContent>
      </Tabs>

      <AddOrganizationDialog
        open={addOrgOpen}
        onOpenChange={setAddOrgOpen}
        canPersistToApi={canPersistToApi}
        onOrganizationCreated={handleOrganizationCreated}
      />
    </div>
  );
}

export function SettingsUnauthorizedView() {
  useBreadcrumbs([{ label: "Settings" }]);

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-[2.4rem] text-bone lg:text-[3.1rem]">
          Workspace Settings
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
          Organization administrator permissions are required for this view.
        </p>
      </div>

      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2 text-amber-400">
            <ShieldAlert className="h-4 w-4" />
            Admin Access Required
          </CardTitle>
          <CardDescription className="text-xs">
            Only members with the <code className="font-mono">org:admin</code>{" "}
            role can view or update sandbox runtime settings and organization
            guardrails.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          Ask an administrator in your organization to update your role or
          switch to an organization where you hold admin permissions.
        </CardContent>
        <CardFooter className="border-t border-border pt-4">
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href="/tasks">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Agent Tasks</span>
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

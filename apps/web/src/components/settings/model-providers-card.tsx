"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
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

export type AIProviderId = "openai" | "anthropic" | "openrouter";

export interface ProviderBudgetDetailsDto {
  provider: string;
  key_limit_usd?: number | null;
  key_usage_usd?: number | null;
  key_remaining_usd?: number | null;
  account_credits_usd?: number | null;
  account_usage_usd?: number | null;
  account_remaining_usd?: number | null;
  detected_budget_usd?: number | null;
  effective_budget_limit_usd?: number | null;
  is_free_tier?: boolean;
}

export interface ProviderStatusDto {
  provider: AIProviderId;
  label: string;
  configured: boolean;
  has_env_fallback: boolean;
  key_version?: number | null;
  updated_at?: string | null;
  default_model?: string;
  budget?: ProviderBudgetDetailsDto | null;
}

export interface LiveProviderModelDto {
  id: string;
  name: string;
  is_free?: boolean;
  input_cost_per_million_usd?: number | null;
  output_cost_per_million_usd?: number | null;
}

export interface ProviderModelsResponseDto {
  provider: AIProviderId;
  models: LiveProviderModelDto[];
  total_models?: number;
  detected_budget_usd?: number | null;
  applied_budget_usd?: number | null;
  is_free_tier?: boolean;
}

export interface ModelProvidersStatusDto {
  active_provider: AIProviderId;
  active_model: string;
  active_budget_usd?: number | null;
  active_provider_budget?: ProviderBudgetDetailsDto | null;
  providers: ProviderStatusDto[];
}

interface ProviderCatalogMeta {
  totalModels: number;
  detectedBudgetUsd: number | null;
  appliedBudgetUsd: number | null;
  isFreeTier: boolean;
}

function formatUsdAmount(value: number): string {
  if (Math.abs(value) < 1e-9) return "$0.00";
  if (Math.abs(value) < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function formatModelCostLabel(model: LiveProviderModelDto): string {
  const base =
    model.name !== model.id ? `${model.name} (${model.id})` : model.id;
  if (model.is_free) {
    return `${base} — Free ($0)`;
  }
  if (
    typeof model.input_cost_per_million_usd === "number" &&
    typeof model.output_cost_per_million_usd === "number"
  ) {
    return `${base} — $${model.input_cost_per_million_usd.toFixed(2)} / $${model.output_cost_per_million_usd.toFixed(2)} per 1M`;
  }
  return base;
}

export interface ModelProvidersCardProps {
  canPersistToApi?: boolean;
  getToken?: () => Promise<string | null>;
  onBudgetStateChanged?: () => void;
}

const PROVIDER_META: Record<
  AIProviderId,
  {
    label: string;
    placeholder: string;
    description: string;
  }
> = {
  openai: {
    label: "OpenAI",
    placeholder: "sk-proj-...",
    description: "Fetches real-time OpenAI models accessible to your API key.",
  },
  anthropic: {
    label: "Anthropic",
    placeholder: "sk-ant-...",
    description:
      "Fetches real-time Anthropic Claude models accessible to your API key.",
  },
  openrouter: {
    label: "OpenRouter",
    placeholder: "sk-or-v1-...",
    description:
      "Fetches all real-time models available on your OpenRouter API key.",
  },
};

const DEFAULT_PROVIDER_LIST: ProviderStatusDto[] = [
  {
    provider: "openai",
    label: "OpenAI",
    configured: false,
    has_env_fallback: false,
  },
  {
    provider: "anthropic",
    label: "Anthropic",
    configured: false,
    has_env_fallback: false,
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    configured: false,
    has_env_fallback: false,
  },
];

export function ModelProvidersCard({
  canPersistToApi = false,
  getToken,
  onBudgetStateChanged,
}: ModelProvidersCardProps) {
  const [providers, setProviders] = React.useState<ProviderStatusDto[]>(
    DEFAULT_PROVIDER_LIST
  );
  const [activeProvider, setActiveProvider] =
    React.useState<AIProviderId>("anthropic");
  const [activeModel, setActiveModel] = React.useState<string>("");
  const [activeProviderBudget, setActiveProviderBudget] =
    React.useState<ProviderBudgetDetailsDto | null>(null);
  const [isLoading, setIsLoading] = React.useState(canPersistToApi);

  const [liveModelsByProvider, setLiveModelsByProvider] = React.useState<
    Partial<Record<AIProviderId, LiveProviderModelDto[]>>
  >({});
  const [catalogMetaByProvider, setCatalogMetaByProvider] = React.useState<
    Partial<Record<AIProviderId, ProviderCatalogMeta>>
  >({});
  const [budgetInput, setBudgetInput] = React.useState<string>("");
  const [isApplyingBudget, setIsApplyingBudget] = React.useState(false);
  const [loadingModelsFor, setLoadingModelsFor] =
    React.useState<AIProviderId | null>(null);
  const [modelsErrorByProvider, setModelsErrorByProvider] = React.useState<
    Partial<Record<AIProviderId, string>>
  >({});
  const [modelSearchQuery, setModelSearchQuery] = React.useState("");

  const [keyInputs, setKeyInputs] = React.useState<
    Record<AIProviderId, string>
  >({
    openai: "",
    anthropic: "",
    openrouter: "",
  });
  const [revealed, setRevealed] = React.useState<Record<AIProviderId, boolean>>(
    {
      openai: false,
      anthropic: false,
      openrouter: false,
    }
  );
  const [keyErrors, setKeyErrors] = React.useState<
    Partial<Record<AIProviderId, string>>
  >({});
  const [savingProvider, setSavingProvider] =
    React.useState<AIProviderId | null>(null);
  const [removingProvider, setRemovingProvider] =
    React.useState<AIProviderId | null>(null);
  const [isSavingModel, setIsSavingModel] = React.useState(false);

  const inputRefs = React.useRef<Record<AIProviderId, HTMLInputElement | null>>(
    {
      openai: null,
      anthropic: null,
      openrouter: null,
    }
  );

  const fetchLiveModels = React.useCallback(
    async (provider: AIProviderId, budgetOverride?: number | null) => {
      if (!canPersistToApi) return;
      setLoadingModelsFor(provider);
      setModelsErrorByProvider((prev) => ({ ...prev, [provider]: undefined }));
      try {
        const query =
          typeof budgetOverride === "number" && Number.isFinite(budgetOverride)
            ? `?budget_usd=${encodeURIComponent(String(budgetOverride))}`
            : "";
        const res = await agentFetchJson<ProviderModelsResponseDto>(
          `/api/v1/organizations/model-providers/${provider}/models${query}`,
          { getToken }
        );
        if (!res.ok) {
          setModelsErrorByProvider((prev) => ({
            ...prev,
            [provider]:
              res.message ||
              `Failed to fetch live models from ${PROVIDER_META[provider].label}.`,
          }));
          return;
        }
        const fetched = Array.isArray(res.data.models) ? res.data.models : [];
        setLiveModelsByProvider((prev) => ({
          ...prev,
          [provider]: fetched,
        }));
        setCatalogMetaByProvider((prev) => ({
          ...prev,
          [provider]: {
            totalModels:
              typeof res.data.total_models === "number"
                ? res.data.total_models
                : fetched.length,
            detectedBudgetUsd:
              typeof res.data.detected_budget_usd === "number"
                ? res.data.detected_budget_usd
                : null,
            appliedBudgetUsd:
              typeof res.data.applied_budget_usd === "number"
                ? res.data.applied_budget_usd
                : null,
            isFreeTier: Boolean(res.data.is_free_tier),
          },
        }));
      } catch {
        setModelsErrorByProvider((prev) => ({
          ...prev,
          [provider]: `Unable to reach ${PROVIDER_META[provider].label} models endpoint.`,
        }));
      } finally {
        setLoadingModelsFor((curr) => (curr === provider ? null : curr));
      }
    },
    [canPersistToApi, getToken]
  );

  const applyServerStatus = React.useCallback(
    (data: Partial<ModelProvidersStatusDto>) => {
      if (data.active_provider && data.active_provider in PROVIDER_META) {
        setActiveProvider(data.active_provider);
      }
      if (typeof data.active_model === "string") {
        setActiveModel(data.active_model.trim());
      }
      if (data.active_budget_usd === null) {
        setBudgetInput("");
      } else if (typeof data.active_budget_usd === "number") {
        setBudgetInput(String(data.active_budget_usd));
      }
      if (data.active_provider_budget !== undefined) {
        setActiveProviderBudget(data.active_provider_budget ?? null);
      }
      if (Array.isArray(data.providers) && data.providers.length > 0) {
        setProviders(data.providers);
      }
    },
    []
  );

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;

    const loadProviders = async () => {
      setIsLoading(true);
      try {
        const res = await agentFetchJson<ModelProvidersStatusDto>(
          "/api/v1/organizations/model-providers",
          { getToken }
        );
        if (res.ok && active) {
          applyServerStatus(res.data);
          const resolvedActive = res.data.active_provider;
          const activeStatus = res.data.providers?.find(
            (p) => p.provider === resolvedActive
          );
          if (
            resolvedActive &&
            (activeStatus?.configured || activeStatus?.has_env_fallback)
          ) {
            const initialBudget =
              typeof res.data.active_budget_usd === "number"
                ? res.data.active_budget_usd
                : null;
            void fetchLiveModels(resolvedActive, initialBudget);
          }
        }
      } catch {
        // Non-blocking initial load
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadProviders();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken, applyServerStatus, fetchLiveModels]);

  const handleSaveKey = async (
    e: React.FormEvent<HTMLFormElement>,
    provider: AIProviderId
  ) => {
    e.preventDefault();
    const trimmed = keyInputs[provider].trim();
    if (trimmed.length < 8 || /\s/.test(trimmed)) {
      setKeyErrors((prev) => ({
        ...prev,
        [provider]: "Enter a valid API key (at least 8 characters, no spaces).",
      }));
      inputRefs.current[provider]?.focus();
      return;
    }

    if (!canPersistToApi) {
      setProviders((prev) =>
        prev.map((p) =>
          p.provider === provider
            ? { ...p, configured: true, key_version: (p.key_version ?? 0) + 1 }
            : p
        )
      );
      setActiveProvider(provider);
      setActiveModel("");
      setKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      setKeyErrors((prev) => ({ ...prev, [provider]: undefined }));
      toast.success(`${PROVIDER_META[provider].label} API key saved.`);
      return;
    }

    setSavingProvider(provider);
    setKeyErrors((prev) => ({ ...prev, [provider]: undefined }));
    try {
      const res = await agentFetchJson<ModelProvidersStatusDto>(
        `/api/v1/organizations/model-providers/${provider}`,
        {
          method: "PUT",
          getToken,
          body: {
            api_key: trimmed,
            set_active: true,
          },
        }
      );
      if (!res.ok) {
        toast.error(
          res.message || `Failed to save ${PROVIDER_META[provider].label} key.`
        );
        return;
      }
      applyServerStatus(res.data);
      setKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      setRevealed((prev) => ({ ...prev, [provider]: false }));
      setModelSearchQuery("");
      setLiveModelsByProvider((prev) => ({ ...prev, [provider]: undefined }));
      toast.success(
        `${PROVIDER_META[provider].label} API key encrypted and saved.`
      );
      onBudgetStateChanged?.();
      const parsedBudget =
        budgetInput.trim() !== "" && !Number.isNaN(Number(budgetInput))
          ? Number(budgetInput)
          : null;
      void fetchLiveModels(provider, parsedBudget);
    } catch {
      toast.error("Unable to reach agent engine to save API key.");
    } finally {
      setSavingProvider(null);
    }
  };

  const handleSetActiveProvider = async (
    provider: AIProviderId,
    nextModel?: string
  ) => {
    const cleanedModel = (nextModel ?? "").trim();

    if (!canPersistToApi) {
      setActiveProvider(provider);
      setActiveModel(cleanedModel);
      toast.success(
        cleanedModel
          ? `Active model set to ${PROVIDER_META[provider].label} (${cleanedModel}).`
          : `Switched active provider to ${PROVIDER_META[provider].label}.`
      );
      return;
    }

    setIsSavingModel(true);
    try {
      const bodyPayload: Record<string, string> = {
        llm_provider: provider,
      };
      if (cleanedModel) {
        bodyPayload.llm_model = cleanedModel;
      }
      const res = await agentFetchJson<{ settings: Record<string, unknown> }>(
        "/api/v1/organizations/settings",
        {
          method: "PATCH",
          getToken,
          body: bodyPayload,
        }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to update active AI provider.");
        return;
      }
      setActiveProvider(provider);
      setActiveModel(cleanedModel);
      const matchedStatus = providers.find((p) => p.provider === provider);
      setActiveProviderBudget(matchedStatus?.budget ?? null);
      onBudgetStateChanged?.();
      if (!cleanedModel) {
        setModelSearchQuery("");
        void fetchLiveModels(provider, parseBudgetInput());
        toast.success(
          `Switched active key to ${PROVIDER_META[provider].label}. Choose a model below.`
        );
      } else {
        toast.success(
          `Active model set to ${PROVIDER_META[provider].label} (${cleanedModel}).`
        );
      }
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setIsSavingModel(false);
    }
  };

  const parseBudgetInput = React.useCallback((): number | null => {
    const trimmed = budgetInput.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed) || parsed < 0) return null;
    return parsed;
  }, [budgetInput]);

  const handleApplyBudget = async (nextBudgetValue: number | null) => {
    const nextStr = nextBudgetValue === null ? "" : String(nextBudgetValue);
    setBudgetInput(nextStr);

    if (!canPersistToApi) {
      toast.success(
        nextBudgetValue === null
          ? "Cleared model budget filter."
          : `Model budget filter set to $${nextBudgetValue.toFixed(2)}.`
      );
      return;
    }

    setIsApplyingBudget(true);
    try {
      const bodyPayload: Record<string, unknown> =
        nextBudgetValue === null
          ? { clear_llm_budget: true }
          : { llm_budget_usd: nextBudgetValue };
      const res = await agentFetchJson<{ settings: Record<string, unknown> }>(
        "/api/v1/organizations/settings",
        {
          method: "PATCH",
          getToken,
          body: bodyPayload,
        }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to update model budget filter.");
        return;
      }
      if (hasActiveKey) {
        await fetchLiveModels(activeProvider, nextBudgetValue);
      }
      onBudgetStateChanged?.();
      toast.success(
        nextBudgetValue === null
          ? "Cleared custom model budget filter."
          : `Showing models within $${nextBudgetValue.toFixed(2)} budget.`
      );
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setIsApplyingBudget(false);
    }
  };

  const handleRemoveKey = async (provider: AIProviderId) => {
    if (!canPersistToApi) {
      setProviders((prev) =>
        prev.map((p) =>
          p.provider === provider ? { ...p, configured: false } : p
        )
      );
      setLiveModelsByProvider((prev) => ({ ...prev, [provider]: undefined }));
      toast.success(`${PROVIDER_META[provider].label} API key removed.`);
      return;
    }

    setRemovingProvider(provider);
    try {
      const res = await agentFetchJson<ModelProvidersStatusDto>(
        `/api/v1/organizations/model-providers/${provider}`,
        {
          method: "DELETE",
          getToken,
        }
      );
      if (!res.ok) {
        toast.error(
          res.message ||
            `Failed to remove ${PROVIDER_META[provider].label} key.`
        );
        return;
      }
      setLiveModelsByProvider((prev) => ({ ...prev, [provider]: undefined }));
      setModelsErrorByProvider((prev) => ({ ...prev, [provider]: undefined }));
      applyServerStatus(res.data);
      onBudgetStateChanged?.();
      const nextStatus = res.data.providers?.find(
        (p) => p.provider === res.data.active_provider
      );
      if (
        res.data.active_provider &&
        (nextStatus?.configured || nextStatus?.has_env_fallback)
      ) {
        void fetchLiveModels(res.data.active_provider, parseBudgetInput());
      }
      toast.success(`${PROVIDER_META[provider].label} API key removed.`);
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setRemovingProvider(null);
    }
  };

  const activeMeta = PROVIDER_META[activeProvider] ?? PROVIDER_META.anthropic;
  const activeStatus = providers.find((p) => p.provider === activeProvider);
  const hasActiveKey = Boolean(
    activeStatus?.configured || activeStatus?.has_env_fallback
  );
  const configuredProviders = providers.filter(
    (p) => p.configured || p.has_env_fallback
  );
  const rawLiveModels = liveModelsByProvider[activeProvider] ?? [];
  const activeCatalogMeta = catalogMetaByProvider[activeProvider];
  const detectedKeyBudget =
    activeStatus?.budget ?? (isLoading ? null : activeProviderBudget);
  const detectedBudgetUsd =
    activeCatalogMeta?.detectedBudgetUsd ??
    detectedKeyBudget?.detected_budget_usd ??
    null;
  const keyLimitUsd =
    typeof detectedKeyBudget?.key_limit_usd === "number"
      ? detectedKeyBudget.key_limit_usd
      : null;
  const keyUsageUsd =
    typeof detectedKeyBudget?.key_usage_usd === "number"
      ? detectedKeyBudget.key_usage_usd
      : null;
  const keyRemainingUsd =
    typeof detectedKeyBudget?.key_remaining_usd === "number"
      ? detectedKeyBudget.key_remaining_usd
      : null;
  const accountCreditsUsd =
    typeof detectedKeyBudget?.account_credits_usd === "number"
      ? detectedKeyBudget.account_credits_usd
      : null;
  const accountRemainingUsd =
    typeof detectedKeyBudget?.account_remaining_usd === "number"
      ? detectedKeyBudget.account_remaining_usd
      : null;
  const parsedManualBudget = parseBudgetInput();
  const appliedBudgetUsd =
    activeCatalogMeta?.appliedBudgetUsd ??
    (parsedManualBudget !== null && detectedBudgetUsd !== null
      ? Math.min(parsedManualBudget, detectedBudgetUsd)
      : (parsedManualBudget ?? detectedBudgetUsd));
  const totalProviderModels =
    activeCatalogMeta?.totalModels ?? rawLiveModels.length;
  const isFetchingModels = loadingModelsFor === activeProvider;
  const modelsError = modelsErrorByProvider[activeProvider];
  const normalizedQuery = modelSearchQuery.trim().toLowerCase();
  const filteredModels = normalizedQuery
    ? rawLiveModels.filter(
        (m) =>
          m.id.toLowerCase().includes(normalizedQuery) ||
          m.name.toLowerCase().includes(normalizedQuery)
      )
    : rawLiveModels;
  const activeModelInList = filteredModels.some((m) => m.id === activeModel);
  const activeModelInRawList = rawLiveModels.some((m) => m.id === activeModel);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-emerald-400" />
          AI Model Providers
        </CardTitle>
        <CardDescription className="text-xs">
          Add your own API keys for OpenAI, Anthropic, or OpenRouter. Keys are
          encrypted at rest (AES-256-GCM) and never returned in plaintext.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {isLoading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading provider key configuration...</span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3">
              {providers.map((item) => {
                const meta = PROVIDER_META[item.provider];
                const isActive = activeProvider === item.provider;
                const isSaving = savingProvider === item.provider;
                const isRemoving = removingProvider === item.provider;
                const isRevealed = revealed[item.provider];
                const errorMsg = keyErrors[item.provider];
                const inputId = `provider-key-${item.provider}`;
                const errorId = `${inputId}-error`;

                return (
                  <div
                    key={item.provider}
                    className="rounded-lg border border-border bg-muted/20 p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-foreground">
                            {meta.label}
                          </span>
                          {isActive && (
                            <Badge variant="running" className="text-[11px]">
                              <Sparkles className="h-3 w-3" />
                              Active
                            </Badge>
                          )}
                          {item.configured ? (
                            <Badge variant="succeeded" className="text-[11px]">
                              <CheckCircle2 className="h-3 w-3" />
                              Configured
                              {item.key_version
                                ? ` · v${item.key_version}`
                                : ""}
                            </Badge>
                          ) : item.has_env_fallback ? (
                            <Badge variant="outline" className="text-[11px]">
                              Server Env Fallback
                            </Badge>
                          ) : (
                            <Badge variant="queued" className="text-[11px]">
                              Not configured
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {meta.description}
                        </p>
                        {item.budget &&
                          (typeof item.budget.key_limit_usd === "number" ||
                            typeof item.budget.account_credits_usd ===
                              "number") && (
                            <p className="text-[11px] font-mono text-muted-foreground">
                              {typeof item.budget.key_limit_usd ===
                                "number" && (
                                <span>
                                  Key Budget:{" "}
                                  {formatUsdAmount(item.budget.key_limit_usd)}
                                  {typeof item.budget.key_usage_usd === "number"
                                    ? ` (${formatUsdAmount(item.budget.key_usage_usd)} used · ${formatUsdAmount(item.budget.key_remaining_usd ?? Math.max(0, item.budget.key_limit_usd - item.budget.key_usage_usd))} left)`
                                    : ""}
                                </span>
                              )}
                              {typeof item.budget.key_limit_usd === "number" &&
                                typeof item.budget.account_credits_usd ===
                                  "number" && <span> · </span>}
                              {typeof item.budget.account_credits_usd ===
                                "number" && (
                                <span>
                                  Account Credits:{" "}
                                  {formatUsdAmount(
                                    item.budget.account_remaining_usd ??
                                      item.budget.account_credits_usd
                                  )}
                                  {" / "}
                                  {formatUsdAmount(
                                    item.budget.account_credits_usd
                                  )}
                                </span>
                              )}
                            </p>
                          )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isActive &&
                          (item.configured || item.has_env_fallback) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSavingModel}
                              onClick={() =>
                                void handleSetActiveProvider(item.provider)
                              }
                              className="h-7 text-xs"
                            >
                              Use as Active
                            </Button>
                          )}
                        {item.configured && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isRemoving}
                            onClick={() => void handleRemoveKey(item.provider)}
                            aria-label={`Remove ${meta.label} API key`}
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

                    <form
                      onSubmit={(e) => void handleSaveKey(e, item.provider)}
                      noValidate
                      className="space-y-1.5"
                    >
                      <label
                        htmlFor={inputId}
                        className="block text-xs font-medium text-foreground"
                      >
                        {meta.label} API Key
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <div className="relative flex-1">
                          <Input
                            ref={(el) => {
                              inputRefs.current[item.provider] = el;
                            }}
                            id={inputId}
                            name={`${item.provider}_api_key`}
                            type={isRevealed ? "text" : "password"}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            value={keyInputs[item.provider]}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setKeyInputs((prev) => ({
                                ...prev,
                                [item.provider]: nextVal,
                              }));
                              if (keyErrors[item.provider]) {
                                setKeyErrors((prev) => ({
                                  ...prev,
                                  [item.provider]: undefined,
                                }));
                              }
                            }}
                            placeholder={
                              item.configured
                                ? "Enter new key to rotate..."
                                : meta.placeholder
                            }
                            aria-invalid={errorMsg ? "true" : undefined}
                            aria-describedby={errorMsg ? errorId : undefined}
                            className="pr-9 font-mono text-xs"
                          />
                          <button
                            type="button"
                            aria-pressed={isRevealed}
                            aria-label={
                              isRevealed
                                ? `Hide ${meta.label} API key`
                                : `Show ${meta.label} API key`
                            }
                            onClick={() =>
                              setRevealed((prev) => ({
                                ...prev,
                                [item.provider]: !prev[item.provider],
                              }))
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {isRevealed ? (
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
                              {item.configured ? "Rotate Key" : "Save Key"}
                            </span>
                          )}
                        </Button>
                      </div>
                      {errorMsg && (
                        <p
                          id={errorId}
                          role="alert"
                          className="text-xs text-destructive"
                        >
                          {errorMsg}
                        </p>
                      )}
                    </form>
                  </div>
                );
              })}
            </div>

            {/* Active API Key & Real-Time Model Selection */}
            <div className="rounded-lg border border-border bg-card p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-foreground">
                    Real-Time Model Selection
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Choose an active API key and select any available model
                    fetched directly from {activeMeta.label}.
                  </p>
                </div>
                {hasActiveKey && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isFetchingModels}
                    onClick={() =>
                      void fetchLiveModels(activeProvider, parseBudgetInput())
                    }
                    className="h-7 text-xs shrink-0"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        isFetchingModels ? "motion-safe:animate-spin" : ""
                      }`}
                    />
                    <span>
                      {isFetchingModels ? "Fetching..." : "Refresh Models"}
                    </span>
                  </Button>
                )}
              </div>

              {configuredProviders.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-foreground">
                    Active API Key
                  </span>
                  <div
                    role="group"
                    aria-label="Choose active API key"
                    className="flex flex-wrap gap-2"
                  >
                    {configuredProviders.map((prov) => {
                      const selected = prov.provider === activeProvider;
                      return (
                        <button
                          key={prov.provider}
                          type="button"
                          aria-pressed={selected}
                          disabled={isSavingModel}
                          onClick={() => {
                            if (!selected) {
                              void handleSetActiveProvider(prov.provider);
                            }
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
                            selected
                              ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
                              : "border-border bg-muted/20 text-muted-foreground hover:text-foreground hover:bg-accent"
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>{PROVIDER_META[prov.provider].label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {!hasActiveKey ? (
                <p className="rounded-md border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                  Add an API key for OpenAI, Anthropic, or OpenRouter above to
                  fetch all real-time available models.
                </p>
              ) : isFetchingModels && rawLiveModels.length === 0 ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-2 rounded-md border border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground"
                >
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                  <span>
                    Fetching live available models from {activeMeta.label}...
                  </span>
                </div>
              ) : modelsError && rawLiveModels.length === 0 ? (
                <div
                  role="alert"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
                >
                  <span>{modelsError}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchLiveModels(activeProvider)}
                    className="h-7 text-xs shrink-0"
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {modelsError && (
                    <p role="alert" className="text-xs text-destructive">
                      {modelsError}
                    </p>
                  )}

                  <div className="space-y-2 rounded-md border border-border/80 bg-muted/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="live-model-budget"
                        className="text-xs font-medium text-foreground"
                      >
                        Model Budget Filter ($ USD)
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {keyLimitUsd !== null ? (
                          <Badge variant="outline" className="text-[11px]">
                            Key Limit: {formatUsdAmount(keyLimitUsd)}
                            {keyUsageUsd !== null
                              ? ` (${formatUsdAmount(keyUsageUsd)} used)`
                              : ""}
                            {activeCatalogMeta?.isFreeTier ||
                            detectedKeyBudget?.is_free_tier
                              ? " · Free Tier"
                              : ""}
                          </Badge>
                        ) : (
                          detectedBudgetUsd !== null && (
                            <Badge variant="outline" className="text-[11px]">
                              Key Budget: {formatUsdAmount(detectedBudgetUsd)}
                              {activeCatalogMeta?.isFreeTier ||
                              detectedKeyBudget?.is_free_tier
                                ? " (Free Tier)"
                                : ""}
                            </Badge>
                          )
                        )}
                        {keyRemainingUsd !== null && keyLimitUsd !== null && (
                          <Badge variant="outline" className="text-[11px]">
                            Remaining: {formatUsdAmount(keyRemainingUsd)}
                          </Badge>
                        )}
                        {accountCreditsUsd !== null && (
                          <Badge variant="outline" className="text-[11px]">
                            Account Credits:{" "}
                            {formatUsdAmount(
                              accountRemainingUsd ?? accountCreditsUsd
                            )}
                          </Badge>
                        )}
                        {appliedBudgetUsd !== null && (
                          <Badge variant="running" className="text-[11px]">
                            Active Cap: {formatUsdAmount(appliedBudgetUsd)}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="live-model-budget"
                        type="number"
                        min={0}
                        step="0.5"
                        value={budgetInput}
                        onChange={(e) => setBudgetInput(e.target.value)}
                        placeholder="Auto from key (or enter e.g. 0)"
                        className="h-8 w-48 font-mono text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isApplyingBudget || isFetchingModels}
                        onClick={() =>
                          void handleApplyBudget(parseBudgetInput())
                        }
                        className="h-8 text-xs"
                      >
                        Apply Budget
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isApplyingBudget || isFetchingModels}
                        onClick={() => void handleApplyBudget(0)}
                        className="h-8 text-xs"
                      >
                        $0 Free Only
                      </Button>
                      {budgetInput.trim() !== "" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isApplyingBudget || isFetchingModels}
                          onClick={() => void handleApplyBudget(null)}
                          className="h-8 text-xs text-muted-foreground"
                        >
                          Clear
                        </Button>
                      )}
                    </div>
                  </div>

                  {appliedBudgetUsd === 0 && rawLiveModels.length === 0 ? (
                    <p
                      role="status"
                      aria-live="polite"
                      className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200"
                    >
                      No $0.00 (free) models are available for{" "}
                      {activeMeta.label} out of {totalProviderModels} provider
                      models. Raise or clear your budget filter above, or switch
                      to an OpenRouter key with free models.
                    </p>
                  ) : null}

                  <search className="space-y-1.5">
                    <label
                      htmlFor="live-model-search"
                      className="block text-xs font-medium text-foreground"
                    >
                      Search {activeMeta.label} Models
                    </label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="live-model-search"
                        type="search"
                        value={modelSearchQuery}
                        onChange={(e) => setModelSearchQuery(e.target.value)}
                        placeholder={`Filter ${rawLiveModels.length} live models by name or ID...`}
                        className="pl-8 text-xs"
                      />
                    </div>
                  </search>

                  <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                    <div className="flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="active-llm-model-select"
                          className="block text-xs font-medium text-foreground"
                        >
                          Available Model ({activeMeta.label})
                        </label>
                        <span
                          aria-live="polite"
                          className="text-[11px] text-muted-foreground"
                        >
                          {filteredModels.length} of {rawLiveModels.length}{" "}
                          eligible
                          {totalProviderModels > rawLiveModels.length
                            ? ` (${totalProviderModels} total)`
                            : ""}
                        </span>
                      </div>
                      <select
                        id="active-llm-model-select"
                        name="llm_model"
                        value={activeModel}
                        onChange={(e) => setActiveModel(e.target.value)}
                        className="flex h-9 w-full cursor-pointer rounded-md border border-input bg-background px-3 py-1.5 font-mono text-xs text-foreground shadow-sm transition-colors hover:border-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value="">
                          {filteredModels.length > 0
                            ? `Select a real-time model (${filteredModels.length} available)...`
                            : "No matching models within budget"}
                        </option>
                        {activeModel && !activeModelInList && (
                          <option value={activeModel}>
                            {activeModel} (
                            {!activeModelInRawList && appliedBudgetUsd !== null
                              ? "outside current budget"
                              : "current saved selection"}
                            )
                          </option>
                        )}
                        {filteredModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatModelCostLabel(m)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isSavingModel || !activeModel.trim()}
                      onClick={() =>
                        void handleSetActiveProvider(
                          activeProvider,
                          activeModel
                        )
                      }
                      className="shrink-0"
                    >
                      {isSavingModel ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                          <span>Updating...</span>
                        </>
                      ) : (
                        <span>Save Active Model</span>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

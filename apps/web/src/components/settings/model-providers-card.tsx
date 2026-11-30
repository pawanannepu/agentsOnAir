"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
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

export interface ProviderStatusDto {
  provider: AIProviderId;
  label: string;
  configured: boolean;
  has_env_fallback: boolean;
  key_version?: number | null;
  updated_at?: string | null;
  default_model: string;
}

export interface ModelProvidersStatusDto {
  active_provider: AIProviderId;
  active_model: string;
  providers: ProviderStatusDto[];
}

export interface ModelProvidersCardProps {
  canPersistToApi?: boolean;
  getToken?: () => Promise<string | null>;
}

const PROVIDER_META: Record<
  AIProviderId,
  {
    label: string;
    placeholder: string;
    description: string;
    defaultModel: string;
    suggestedModels: string[];
  }
> = {
  openai: {
    label: "OpenAI",
    placeholder: "sk-proj-...",
    description: "GPT-4o, o3-mini, and OpenAI reasoning models.",
    defaultModel: "gpt-4o",
    suggestedModels: ["gpt-4o", "gpt-4o-mini", "o3-mini"],
  },
  anthropic: {
    label: "Anthropic",
    placeholder: "sk-ant-...",
    description: "Claude Sonnet 4, Claude 3.7 Sonnet, and Claude Haiku.",
    defaultModel: "claude-sonnet-4",
    suggestedModels: [
      "claude-sonnet-4",
      "claude-3-7-sonnet",
      "claude-3-5-haiku",
    ],
  },
  openrouter: {
    label: "OpenRouter",
    placeholder: "sk-or-v1-...",
    description:
      "Unified gateway across Anthropic, OpenAI, Gemini, and open models.",
    defaultModel: "anthropic/claude-sonnet-4",
    suggestedModels: [
      "anthropic/claude-sonnet-4",
      "openai/gpt-4o",
      "google/gemini-2.5-pro",
    ],
  },
};

const DEFAULT_PROVIDER_LIST: ProviderStatusDto[] = [
  {
    provider: "openai",
    label: "OpenAI",
    configured: false,
    has_env_fallback: false,
    default_model: PROVIDER_META.openai.defaultModel,
  },
  {
    provider: "anthropic",
    label: "Anthropic",
    configured: false,
    has_env_fallback: false,
    default_model: PROVIDER_META.anthropic.defaultModel,
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    configured: false,
    has_env_fallback: false,
    default_model: PROVIDER_META.openrouter.defaultModel,
  },
];

export function ModelProvidersCard({
  canPersistToApi = false,
  getToken,
}: ModelProvidersCardProps) {
  const [providers, setProviders] = React.useState<ProviderStatusDto[]>(
    DEFAULT_PROVIDER_LIST
  );
  const [activeProvider, setActiveProvider] =
    React.useState<AIProviderId>("anthropic");
  const [activeModel, setActiveModel] = React.useState<string>(
    PROVIDER_META.anthropic.defaultModel
  );
  const [isLoading, setIsLoading] = React.useState(canPersistToApi);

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

  const applyServerStatus = React.useCallback(
    (data: Partial<ModelProvidersStatusDto>) => {
      if (data.active_provider && data.active_provider in PROVIDER_META) {
        setActiveProvider(data.active_provider);
      }
      if (typeof data.active_model === "string" && data.active_model.trim()) {
        setActiveModel(data.active_model);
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
  }, [canPersistToApi, getToken, applyServerStatus]);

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
      setActiveModel(PROVIDER_META[provider].defaultModel);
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
      toast.success(
        `${PROVIDER_META[provider].label} API key encrypted and saved.`
      );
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
    const chosenModel =
      (nextModel ?? PROVIDER_META[provider].defaultModel).trim() ||
      PROVIDER_META[provider].defaultModel;

    if (!canPersistToApi) {
      setActiveProvider(provider);
      setActiveModel(chosenModel);
      toast.success(
        `Switched active provider to ${PROVIDER_META[provider].label}.`
      );
      return;
    }

    setIsSavingModel(true);
    try {
      const res = await agentFetchJson<{ settings: Record<string, unknown> }>(
        "/api/v1/organizations/settings",
        {
          method: "PATCH",
          getToken,
          body: {
            llm_provider: provider,
            llm_model: chosenModel,
          },
        }
      );
      if (!res.ok) {
        toast.error(res.message || "Failed to update active AI provider.");
        return;
      }
      setActiveProvider(provider);
      setActiveModel(chosenModel);
      toast.success(
        `Active model set to ${PROVIDER_META[provider].label} (${chosenModel}).`
      );
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setIsSavingModel(false);
    }
  };

  const handleRemoveKey = async (provider: AIProviderId) => {
    if (!canPersistToApi) {
      setProviders((prev) =>
        prev.map((p) =>
          p.provider === provider ? { ...p, configured: false } : p
        )
      );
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
      applyServerStatus(res.data);
      toast.success(`${PROVIDER_META[provider].label} API key removed.`);
    } catch {
      toast.error("Unable to reach agent engine.");
    } finally {
      setRemovingProvider(null);
    }
  };

  const activeMeta = PROVIDER_META[activeProvider] ?? PROVIDER_META.anthropic;
  const activeSuggestions = activeMeta.suggestedModels;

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

            {/* Active Model Configuration */}
            <div className="rounded-lg border border-border bg-card p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1 space-y-1.5">
                  <label
                    htmlFor="active-llm-model-input"
                    className="block text-xs font-medium text-foreground"
                  >
                    Active Model ({activeMeta.label})
                  </label>
                  <Input
                    id="active-llm-model-input"
                    name="llm_model"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    list="active-llm-model-suggestions"
                    value={activeModel}
                    onChange={(e) => setActiveModel(e.target.value)}
                    placeholder={activeMeta.defaultModel}
                    className="font-mono text-xs"
                  />
                  <datalist id="active-llm-model-suggestions">
                    {activeSuggestions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isSavingModel}
                  onClick={() =>
                    void handleSetActiveProvider(activeProvider, activeModel)
                  }
                  className="shrink-0"
                >
                  {isSavingModel ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <span>Save Active Model</span>
                  )}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>Presets:</span>
                {activeSuggestions.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setActiveModel(preset)}
                    className="rounded border border-border px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

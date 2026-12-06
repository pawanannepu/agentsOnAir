import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { BreadcrumbProvider } from "../src/components/layout/breadcrumb-context";
import { SettingsView } from "../src/app/(console)/settings/settings-view";
import { toast } from "../src/components/ui/sonner";

vi.mock("../src/components/ui/sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
  Toaster: () => null,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn() }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AI Model Providers Settings UI", () => {
  it("renders OpenAI, Anthropic, and OpenRouter key options with show/hide toggle and validation", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/v1/organizations/model-providers")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              active_provider: "anthropic",
              active_model: "claude-sonnet-4",
              providers: [
                {
                  provider: "openai",
                  label: "OpenAI",
                  configured: false,
                  has_env_fallback: false,
                  default_model: "gpt-4o",
                },
                {
                  provider: "anthropic",
                  label: "Anthropic",
                  configured: false,
                  has_env_fallback: false,
                  default_model: "claude-sonnet-4",
                },
                {
                  provider: "openrouter",
                  label: "OpenRouter",
                  configured: false,
                  has_env_fallback: false,
                  default_model: "anthropic/claude-sonnet-4",
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes("/api/v1/organizations/settings")) {
        return Promise.resolve(
          new Response(JSON.stringify({ id: "org-1", settings: {} }), {
            status: 200,
          })
        );
      }
      if (url.includes("/api/v1/organizations/usage")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              billing_month: "2026-11",
              total_tokens: 0,
              total_cost_cents: 0,
              max_monthly_org_cost_cents: 10000,
              remaining_cents: 10000,
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ items: [], organization: {} }), {
          status: 200,
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(await screen.findByText("AI Model Providers")).toBeInTheDocument();
    const openaiInput = await screen.findByLabelText("OpenAI API Key");
    const anthropicInput = screen.getByLabelText("Anthropic API Key");
    const openrouterInput = screen.getByLabelText("OpenRouter API Key");

    expect(openaiInput).toHaveAttribute("type", "password");
    expect(anthropicInput).toHaveAttribute("type", "password");
    expect(openrouterInput).toHaveAttribute("type", "password");

    // Accessible show/hide toggle
    const showBtn = screen.getByRole("button", {
      name: "Show OpenAI API key",
    });
    expect(showBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(showBtn);
    expect(openaiInput).toHaveAttribute("type", "text");
    expect(
      screen.getByRole("button", { name: "Hide OpenAI API key" })
    ).toHaveAttribute("aria-pressed", "true");

    // Empty submission validates and focuses invalid input
    const saveButtons = screen.getAllByRole("button", { name: "Save Key" });
    fireEvent.click(saveButtons[0]!);
    expect(
      screen.getByText(
        "Enter a valid API key (at least 8 characters, no spaces)."
      )
    ).toBeInTheDocument();
    expect(openaiInput).toHaveAttribute("aria-invalid", "true");
    expect(openaiInput).toHaveFocus();

    vi.unstubAllGlobals();
  });

  it("saves OpenRouter, OpenAI, and Anthropic keys and allows removing configured keys", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith("/api/v1/organizations/model-providers/openrouter") &&
          init?.method === "PUT"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "openrouter",
                active_model: "anthropic/claude-sonnet-4",
                providers: [
                  {
                    provider: "openai",
                    label: "OpenAI",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "gpt-4o",
                  },
                  {
                    provider: "anthropic",
                    label: "Anthropic",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "claude-sonnet-4",
                  },
                  {
                    provider: "openrouter",
                    label: "OpenRouter",
                    configured: true,
                    has_env_fallback: false,
                    key_version: 1,
                    default_model: "anthropic/claude-sonnet-4",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (
          url.endsWith("/api/v1/organizations/model-providers/openrouter") &&
          init?.method === "DELETE"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "anthropic",
                active_model: "claude-sonnet-4",
                providers: [
                  {
                    provider: "openai",
                    label: "OpenAI",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "gpt-4o",
                  },
                  {
                    provider: "anthropic",
                    label: "Anthropic",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "claude-sonnet-4",
                  },
                  {
                    provider: "openrouter",
                    label: "OpenRouter",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "anthropic/claude-sonnet-4",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (url.includes("/api/v1/organizations/model-providers")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "anthropic",
                active_model: "claude-sonnet-4",
                providers: [
                  {
                    provider: "openai",
                    label: "OpenAI",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "gpt-4o",
                  },
                  {
                    provider: "anthropic",
                    label: "Anthropic",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "claude-sonnet-4",
                  },
                  {
                    provider: "openrouter",
                    label: "OpenRouter",
                    configured: false,
                    has_env_fallback: false,
                    default_model: "anthropic/claude-sonnet-4",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [], settings: {}, organization: {} }),
            {
              status: 200,
            }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    const openrouterInput = await screen.findByLabelText("OpenRouter API Key");
    fireEvent.change(openrouterInput, {
      target: { value: "sk-or-v1-test-key-123456" },
    });

    const saveButtons = screen.getAllByRole("button", { name: "Save Key" });
    fireEvent.click(saveButtons[2]!);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "OpenRouter API key encrypted and saved."
      );
    });
    expect(await screen.findByText(/Configured · v1/i)).toBeInTheDocument();

    const removeBtn = screen.getByRole("button", {
      name: "Remove OpenRouter API key",
    });
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("OpenRouter API key removed.");
    });

    vi.unstubAllGlobals();
  });

  it("fetches real-time models after adding an API key and lets the user filter and choose one", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.includes(
            "/api/v1/organizations/model-providers/openrouter/models"
          )
        ) {
          const isZeroBudget = url.includes("budget_usd=0");
          return Promise.resolve(
            new Response(
              JSON.stringify({
                provider: "openrouter",
                total_models: 2,
                detected_budget_usd: 0,
                applied_budget_usd: isZeroBudget ? 0 : null,
                is_free_tier: true,
                models: isZeroBudget
                  ? [
                      {
                        id: "qwen/qwen3-coder",
                        name: "Qwen: Qwen3 Coder",
                        is_free: true,
                        input_cost_per_million_usd: 0,
                        output_cost_per_million_usd: 0,
                      },
                    ]
                  : [
                      {
                        id: "google/gemini-2.5-pro",
                        name: "Google: Gemini 2.5 Pro",
                        is_free: false,
                        input_cost_per_million_usd: 1.25,
                        output_cost_per_million_usd: 10,
                      },
                      {
                        id: "qwen/qwen3-coder",
                        name: "Qwen: Qwen3 Coder",
                        is_free: true,
                        input_cost_per_million_usd: 0,
                        output_cost_per_million_usd: 0,
                      },
                    ],
              }),
              { status: 200 }
            )
          );
        }
        if (
          url.endsWith("/api/v1/organizations/model-providers/openrouter") &&
          init?.method === "PUT"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "openrouter",
                active_model: "",
                providers: [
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
                    configured: true,
                    has_env_fallback: false,
                    key_version: 1,
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (
          url.endsWith("/api/v1/organizations/settings") &&
          init?.method === "PATCH"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: "org-1",
                settings: {
                  llm_provider: "openrouter",
                  llm_model: "qwen/qwen3-coder",
                },
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/v1/organizations/model-providers")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "anthropic",
                active_model: "",
                providers: [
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
                ],
              }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [], settings: {}, organization: {} }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    // No hardcoded placeholder presets shown when no provider key is configured
    expect(
      await screen.findByText(
        /Add an API key for OpenAI, Anthropic, or OpenRouter above/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("Presets:")).not.toBeInTheDocument();

    const openrouterInput = screen.getByLabelText("OpenRouter API Key");
    fireEvent.change(openrouterInput, {
      target: { value: "sk-or-v1-live-test-key-987654" },
    });
    const saveButtons = screen.getAllByRole("button", { name: "Save Key" });
    fireEvent.click(saveButtons[2]!);

    // Real-time models fetched immediately after adding the key
    const select = (await screen.findByLabelText(
      "Available Model (OpenRouter)"
    )) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.options.length).toBeGreaterThanOrEqual(3);
    });
    expect(screen.getByText(/Qwen: Qwen3 Coder/i)).toBeInTheDocument();
    expect(screen.getByText(/Google: Gemini 2.5 Pro/i)).toBeInTheDocument();

    // Filter models using search input
    const searchInput = screen.getByLabelText("Search OpenRouter Models");
    fireEvent.change(searchInput, { target: { value: "qwen" } });
    expect(screen.getByText(/1 of 2 eligible/i)).toBeInTheDocument();

    // Detected $0 key budget badge is visible & $0 Free Only filter persists budget
    expect(
      screen.getByText("Key Budget: $0.00 (Free Tier)")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "$0 Free Only" }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Showing models within $0.00 budget."
      );
    });
    expect(
      screen.getByText(/1 of 1 eligible \(2 total\)/i)
    ).toBeInTheDocument();

    // Select a fetched model and persist it
    fireEvent.change(select, { target: { value: "qwen/qwen3-coder" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Active Model" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Active model set to OpenRouter (qwen/qwen3-coder)."
      );
    });

    const patchCalls = fetchMock.mock.calls.filter(
      ([u, opts]) =>
        typeof u === "string" &&
        u.endsWith("/api/v1/organizations/settings") &&
        (opts as RequestInit | undefined)?.method === "PATCH"
    );
    expect(patchCalls.length).toBe(2);
    expect(JSON.parse(String((patchCalls[0]![1] as RequestInit).body))).toEqual(
      {
        llm_budget_usd: 0,
      }
    );
    expect(JSON.parse(String((patchCalls[1]![1] as RequestInit).body))).toEqual(
      {
        llm_provider: "openrouter",
        llm_model: "qwen/qwen3-coder",
      }
    );

    vi.unstubAllGlobals();
  });

  it("saves optional GitHub PAT token in Settings", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith("/api/v1/organizations/github-token") &&
          init?.method === "PUT"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                configured: true,
                has_env_fallback: false,
                key_version: 1,
              }),
              { status: 200 }
            )
          );
        }
        if (url.includes("/api/v1/organizations/github-token")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ configured: false, has_env_fallback: false }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [], settings: {}, organization: {} }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    const patInput = await screen.findByLabelText(
      "GitHub Personal Access Token"
    );
    fireEvent.change(patInput, {
      target: { value: "github_pat_example_123456789" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Token" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "GitHub token encrypted and saved."
      );
    });

    vi.unstubAllGlobals();
  });

  it("displays synced $10 key budget (on $100 account) and $0 free-tier key budget without hardcoded caps", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith("/api/v1/organizations/model-providers")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              active_provider: "openrouter",
              active_model: "nvidia/nemotron-3-nano-30b-a3b:free",
              active_provider_budget: {
                provider: "openrouter",
                key_limit_usd: 10,
                key_usage_usd: 0,
                key_remaining_usd: 10,
                account_credits_usd: 100,
                account_usage_usd: 0,
                account_remaining_usd: 100,
                detected_budget_usd: 10,
                effective_budget_limit_usd: 10,
                is_free_tier: false,
              },
              providers: [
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
                  configured: true,
                  has_env_fallback: false,
                  key_version: 1,
                  budget: {
                    provider: "openrouter",
                    key_limit_usd: 10,
                    key_usage_usd: 0,
                    key_remaining_usd: 10,
                    account_credits_usd: 100,
                    account_usage_usd: 0,
                    account_remaining_usd: 100,
                    detected_budget_usd: 10,
                    effective_budget_limit_usd: 10,
                    is_free_tier: false,
                  },
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      if (
        url.includes("/api/v1/organizations/model-providers/openrouter/models")
      ) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              provider: "openrouter",
              models: [
                {
                  id: "nvidia/nemotron-3-nano-30b-a3b:free",
                  name: "NVIDIA: Nemotron 3 Nano (free)",
                  is_free: true,
                  input_cost_per_million_usd: 0,
                  output_cost_per_million_usd: 0,
                },
              ],
              total_models: 1,
              detected_budget_usd: 0,
              applied_budget_usd: 0,
              is_free_tier: true,
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith("/api/v1/organizations/usage")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              billing_month: "2026-12",
              total_tokens: 15000,
              total_cost_cents: 0,
              max_monthly_org_cost_cents: 1000,
              remaining_cents: 1000,
              max_task_cost_cents: 500,
              budget_source: "provider_key",
              active_provider: "openrouter",
              active_model: "nvidia/nemotron-3-nano-30b-a3b:free",
              is_free_tier: false,
              provider_key_limit_usd: 10,
              provider_key_usage_usd: 0,
              provider_key_remaining_usd: 10,
              provider_account_credits_usd: 100,
              provider_account_remaining_usd: 100,
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ items: [], settings: {}, organization: {} }),
          {
            status: 200,
          }
        )
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText(/\$0\.00 spent of \$10\.00 cap/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Synced from openrouter Key/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/Key Budget: \$10\.00/i).length
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText(/Account Credits: \$100\.00 \/ \$100\.00/i).length
    ).toBeGreaterThanOrEqual(1);

    unmount();

    // Now test $0.00 API key budget with free NVIDIA Nemotron model
    const zeroFetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith("/api/v1/organizations/usage")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              billing_month: "2026-12",
              total_tokens: 24000,
              total_cost_cents: 0,
              max_monthly_org_cost_cents: 0,
              remaining_cents: 0,
              max_task_cost_cents: 0,
              budget_source: "provider_key",
              active_provider: "openrouter",
              active_model: "nvidia/nemotron-3-nano-30b-a3b:free",
              is_free_tier: true,
              provider_key_limit_usd: 0,
              provider_key_usage_usd: 0,
              provider_key_remaining_usd: 0,
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            active_provider: "openrouter",
            active_model: "nvidia/nemotron-3-nano-30b-a3b:free",
            providers: [
              {
                provider: "openrouter",
                label: "OpenRouter",
                configured: true,
                has_env_fallback: false,
                budget: {
                  provider: "openrouter",
                  key_limit_usd: 0,
                  key_usage_usd: 0,
                  key_remaining_usd: 0,
                  detected_budget_usd: 0,
                  effective_budget_limit_usd: 0,
                  is_free_tier: true,
                },
              },
            ],
          }),
          { status: 200 }
        )
      );
    });
    vi.stubGlobal("fetch", zeroFetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView canPersistToApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText(/\$0\.00 spent of \$0\.00 cap/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Free Tier \(\$0\.00 Key Limit\)/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/24,000 tokens · \$0\.00 remaining/i)
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});

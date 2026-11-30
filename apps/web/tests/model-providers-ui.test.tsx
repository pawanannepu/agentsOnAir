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
});

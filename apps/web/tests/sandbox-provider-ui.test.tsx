import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import * as React from "react";
import { SandboxProviderSection } from "@/components/settings/sandbox-provider-section";
import { toast } from "@/components/ui/sonner";

vi.mock("@/components/ui/sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("SandboxProviderSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("supports switching between Local Docker and External Providers (E2B & Custom Remote HTTP)", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith("/api/v1/organizations/sandbox-providers") &&
          (!init?.method || init.method === "GET")
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "docker",
                docker_image: "node:22-bookworm",
                providers: [
                  {
                    provider: "docker",
                    label: "Local Docker",
                    category: "local",
                    configured: true,
                    has_env_fallback: false,
                    docker_image: "node:22-bookworm",
                  },
                  {
                    provider: "e2b",
                    label: "E2B Firecracker",
                    category: "external",
                    configured: false,
                    has_env_fallback: false,
                  },
                  {
                    provider: "remote_http",
                    label: "Custom Remote HTTP",
                    category: "external",
                    configured: false,
                    has_env_fallback: false,
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }

        if (
          url.endsWith("/api/v1/organizations/sandbox-providers/test") &&
          init?.method === "POST"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                provider: "docker",
                ok: true,
                message:
                  "Docker daemon v27.3.1 online; image 'python:3.12-slim' cached locally.",
              }),
              { status: 200 }
            )
          );
        }

        if (
          url.endsWith("/api/v1/organizations/sandbox-providers/remote_http") &&
          init?.method === "PUT"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                active_provider: "remote_http",
                docker_image: "node:22-bookworm",
                providers: [
                  {
                    provider: "docker",
                    label: "Local Docker",
                    category: "local",
                    configured: true,
                    has_env_fallback: false,
                    docker_image: "node:22-bookworm",
                  },
                  {
                    provider: "e2b",
                    label: "E2B Firecracker",
                    category: "external",
                    configured: false,
                    has_env_fallback: false,
                  },
                  {
                    provider: "remote_http",
                    label: "Custom Remote HTTP",
                    category: "external",
                    configured: true,
                    has_env_fallback: false,
                    key_version: 1,
                    endpoint_url: "https://sandbox.internal.dev",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }

        return Promise.resolve(
          new Response(JSON.stringify({}), { status: 200 })
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    function Wrapper() {
      const [provider, setProvider] = React.useState<
        "docker" | "e2b" | "remote_http"
      >("docker");
      return (
        <SandboxProviderSection
          provider={provider}
          onProviderChange={setProvider}
          canPersistToApi
          getToken={async () => "jwt_token"}
        />
      );
    }

    render(<Wrapper />);

    await waitFor(() => {
      expect(screen.getByLabelText("Base Container Image")).toHaveValue(
        "node:22-bookworm"
      );
    });

    fireEvent.change(screen.getByLabelText("Base Container Image"), {
      target: { value: "python:3.12-slim" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Test Docker Daemon/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Docker daemon v27\.3\.1 online/i)
      ).toBeInTheDocument();
    });

    // Switch to External Provider -> Custom Remote HTTP
    fireEvent.click(screen.getByRole("button", { name: /External Provider/i }));
    expect(screen.getByLabelText("E2B API Key")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Custom Remote HTTP" }));
    fireEvent.change(screen.getByLabelText("Remote Sandbox Endpoint URL"), {
      target: { value: "https://sandbox.internal.dev" },
    });
    fireEvent.change(screen.getByLabelText("Bearer Token"), {
      target: { value: "secret_bearer_token_99" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Save & Use Custom Remote/i })
    );

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Custom Remote HTTP sandbox saved and activated."
      );
    });

    expect(screen.getByLabelText("Bearer Token")).toHaveValue("");
    expect(screen.getByText(/Active: Custom Remote HTTP/i)).toBeInTheDocument();
  });
});

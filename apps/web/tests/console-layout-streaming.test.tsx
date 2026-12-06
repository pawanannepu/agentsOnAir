import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { ConsoleLayout } from "../src/components/layout/console-layout";
import type { ConsoleSidebarContext } from "../src/lib/auth-server";

describe("ConsoleLayout streaming sidebar", () => {
  it("renders the page at once and fills in the profile when it arrives", async () => {
    let resolveContext!: (ctx: ConsoleSidebarContext) => void;
    const sidebarContext = new Promise<ConsoleSidebarContext>((resolve) => {
      resolveContext = resolve;
    });

    render(
      <ConsoleLayout
        initialUser={{ id: "u1", email: "alex@example.com", username: "alex" }}
        initialActiveOrg={{ id: "o1", name: "", slug: "", role: "org:admin" }}
        sidebarContext={sidebarContext}
      >
        <p>Page content</p>
      </ConsoleLayout>
    );

    // The page and the navigation do not wait for the profile request.
    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Tasks/ })).toBeInTheDocument();
    expect(screen.queryByText("Acme Core")).not.toBeInTheDocument();

    await act(async () => {
      resolveContext({
        user: {
          id: "u1",
          email: "alex@example.com",
          username: "alex",
          display_name: "Alex Rivera",
        },
        activeOrg: {
          id: "o1",
          name: "Acme Core",
          slug: "acme-core",
          role: "org:admin",
        },
        orgs: [
          { id: "o1", name: "Acme Core", slug: "acme-core", role: "org:admin" },
        ],
      });
      await sidebarContext;
    });

    expect(await screen.findByText("Acme Core")).toBeInTheDocument();
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });

  it("keeps the token-derived profile if the profile request fails", async () => {
    const sidebarContext = Promise.resolve<ConsoleSidebarContext>({
      user: null,
      activeOrg: null,
      orgs: [],
    });

    render(
      <ConsoleLayout
        initialUser={{ id: "u1", email: "alex@example.com", username: "alex" }}
        initialActiveOrg={{ id: "o1", name: "", slug: "", role: "org:admin" }}
        sidebarContext={sidebarContext}
      >
        <p>Page content</p>
      </ConsoleLayout>
    );

    await act(async () => {
      await sidebarContext;
    });
    // Falls back to the token values instead of an anonymous "Local Workspace".
    expect(screen.queryByText("Local Workspace")).not.toBeInTheDocument();
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });
});

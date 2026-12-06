import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Sidebar } from "../src/components/layout/sidebar";
import { Header } from "../src/components/layout/header";
import { BreadcrumbProvider } from "../src/components/layout/breadcrumb-context";

/** Emulates a viewport narrower or wider than the 768px drawer breakpoint. */
function stubViewport(narrow: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("max-width: 767px") ? narrow : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

const user = {
  id: "u1",
  email: "alex@example.com",
  username: "alex_dev",
  display_name: "Alex Rivera",
};
const org = {
  id: "o1",
  name: "Acme Core",
  slug: "acme-core",
  role: "org:admin" as const,
};

function MobileShell() {
  const [open, setOpen] = React.useState(false);
  return (
    <BreadcrumbProvider>
      <Sidebar
        initialUser={user}
        initialActiveOrg={org}
        initialOrgs={[org]}
        mobileOpen={open}
        onMobileOpenChange={setOpen}
      />
      <Header
        onOpenCommand={() => {}}
        onOpenNav={() => setOpen(true)}
        navOpen={open}
      />
    </BreadcrumbProvider>
  );
}

describe("Console navigation on phones", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the drawer closed and inert until the menu button opens it", () => {
    stubViewport(true);
    const { container } = render(<MobileShell />);
    const aside = container.querySelector("aside")!;
    const menu = screen.getByRole("button", { name: "Open navigation" });

    expect(aside).toHaveAttribute("inert");
    expect(menu).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(menu);

    expect(aside).not.toHaveAttribute("inert");
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(aside.className).toContain("max-md:translate-x-0");
  });

  it("shows full labels and the profile button inside the drawer", () => {
    stubViewport(true);
    render(<MobileShell />);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    expect(screen.getByRole("link", { name: "Tasks" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Open profile and security settings",
      })
    ).toBeInTheDocument();
  });

  it("closes on Escape, the close button, and a navigation tap", () => {
    stubViewport(true);
    const { container } = render(<MobileShell />);
    const aside = container.querySelector("aside")!;
    const open = () =>
      fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(aside).toHaveAttribute("inert");

    open();
    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));
    expect(aside).toHaveAttribute("inert");

    open();
    fireEvent.click(screen.getByRole("link", { name: /Reviews/ }));
    expect(aside).toHaveAttribute("inert");
  });

  it("leaves the desktop sidebar in place and never inert", () => {
    stubViewport(false);
    const { container } = render(<MobileShell />);
    expect(container.querySelector("aside")).not.toHaveAttribute("inert");
    expect(screen.getByRole("link", { name: "Tasks" })).toBeInTheDocument();
  });
});

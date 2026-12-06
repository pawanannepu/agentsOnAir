"use client";

import * as React from "react";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { BreadcrumbProvider } from "./breadcrumb-context";
import { OrgRecoveryDialog } from "./org-recovery-dialog";
import { CommandDialog } from "@/components/ui/command-dialog";
import type {
  ConsoleSidebarContext,
  SidebarOrgSummary,
  SidebarUserSummary,
} from "@/lib/auth-server";

export interface ConsoleLayoutProps {
  children: React.ReactNode;
  sidebar?: React.ReactNode;
  activeRunCount?: number;
  initialCollapsed?: boolean;
  initialUser?: SidebarUserSummary | null;
  initialActiveOrg?: SidebarOrgSummary | null;
  initialOrgs?: SidebarOrgSummary[];
  /**
   * Full sidebar profile streamed from the server. Until it resolves the
   * sidebar renders from the initial (token-derived) values.
   */
  sidebarContext?: Promise<ConsoleSidebarContext>;
}

function StreamedSidebarData({
  context,
  seed,
  children,
}: {
  context: Promise<ConsoleSidebarContext>;
  seed: ConsoleSidebarContext;
  children: (ctx: ConsoleSidebarContext) => React.ReactNode;
}) {
  const resolved = React.use(context);
  // Keep the token-derived values if the profile request failed.
  return children({
    user: resolved.user ?? seed.user,
    activeOrg: resolved.activeOrg ?? seed.activeOrg,
    orgs: resolved.orgs.length > 0 ? resolved.orgs : seed.orgs,
  });
}

export function ConsoleLayout({
  children,
  sidebar,
  activeRunCount = 0,
  initialCollapsed = false,
  initialUser = null,
  initialActiveOrg = null,
  initialOrgs = [],
  sidebarContext,
}: ConsoleLayoutProps) {
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [navOpen, setNavOpen] = React.useState(false);

  const seed: ConsoleSidebarContext = {
    user: initialUser,
    activeOrg: initialActiveOrg,
    orgs: initialOrgs,
  };
  const renderSidebar = (ctx: ConsoleSidebarContext) => (
    <Sidebar
      activeRunCount={activeRunCount}
      initialCollapsed={initialCollapsed}
      initialUser={ctx.user}
      initialActiveOrg={ctx.activeOrg}
      initialOrgs={ctx.orgs}
      mobileOpen={navOpen}
      onMobileOpenChange={setNavOpen}
    />
  );

  return (
    <BreadcrumbProvider>
      <div className="flex min-h-screen bg-background text-foreground antialiased font-sans">
        {sidebar ??
          (sidebarContext ? (
            <React.Suspense fallback={renderSidebar(seed)}>
              <StreamedSidebarData context={sidebarContext} seed={seed}>
                {renderSidebar}
              </StreamedSidebarData>
            </React.Suspense>
          ) : (
            renderSidebar(seed)
          ))}

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          <Header
            onOpenCommand={() => setCommandOpen(true)}
            onOpenNav={sidebar ? undefined : () => setNavOpen(true)}
            navOpen={navOpen}
          />

          <main className="flex-1 overflow-auto p-4 sm:p-6 md:p-8 lg:px-10">
            <div className="aoa-enter mx-auto w-full max-w-7xl">{children}</div>
          </main>
        </div>

        {/* Global Command Dialog */}
        <CommandDialog open={commandOpen} onOpenChange={setCommandOpen} />

        {/* Global 403 Organization Recovery Prompt */}
        <OrgRecoveryDialog />
      </div>
    </BreadcrumbProvider>
  );
}

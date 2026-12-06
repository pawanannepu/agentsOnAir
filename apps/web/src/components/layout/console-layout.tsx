"use client";

import * as React from "react";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { BreadcrumbProvider } from "./breadcrumb-context";
import { OrgRecoveryDialog } from "./org-recovery-dialog";
import { CommandDialog } from "@/components/ui/command-dialog";
import type { SidebarOrgSummary, SidebarUserSummary } from "@/lib/auth-server";

export interface ConsoleLayoutProps {
  children: React.ReactNode;
  sidebar?: React.ReactNode;
  activeRunCount?: number;
  initialCollapsed?: boolean;
  initialUser?: SidebarUserSummary | null;
  initialActiveOrg?: SidebarOrgSummary | null;
  initialOrgs?: SidebarOrgSummary[];
}

export function ConsoleLayout({
  children,
  sidebar,
  activeRunCount = 0,
  initialCollapsed = false,
  initialUser = null,
  initialActiveOrg = null,
  initialOrgs = [],
}: ConsoleLayoutProps) {
  const [commandOpen, setCommandOpen] = React.useState(false);

  return (
    <BreadcrumbProvider>
      <div className="flex min-h-screen bg-background text-foreground antialiased font-sans">
        {sidebar ?? (
          <Sidebar
            activeRunCount={activeRunCount}
            initialCollapsed={initialCollapsed}
            initialUser={initialUser}
            initialActiveOrg={initialActiveOrg}
            initialOrgs={initialOrgs}
          />
        )}

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          <Header onOpenCommand={() => setCommandOpen(true)} />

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

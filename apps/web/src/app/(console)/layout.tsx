import * as React from "react";
import { ConsoleLayout } from "@/components/layout/console-layout";
import {
  getServerAccessClaims,
  loadConsoleSidebarContext,
  seedConsoleSidebarContext,
  type ConsoleSidebarContext,
} from "@/lib/auth-server";

const EMPTY_SIDEBAR_CONTEXT: ConsoleSidebarContext = {
  user: null,
  activeOrg: null,
  orgs: [],
};

export default async function ConsoleGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The token is verified locally (no network), so the shell renders at once
  // with the user's name and role; the full profile and organization list
  // stream into the sidebar instead of holding back the whole page.
  const { claims } = await getServerAccessClaims();
  const seed = seedConsoleSidebarContext(claims);
  const sidebarContext = loadConsoleSidebarContext().catch(
    () => EMPTY_SIDEBAR_CONTEXT
  );

  return (
    <ConsoleLayout
      initialUser={seed.user}
      initialActiveOrg={seed.activeOrg}
      initialOrgs={seed.orgs}
      sidebarContext={sidebarContext}
    >
      {children}
    </ConsoleLayout>
  );
}

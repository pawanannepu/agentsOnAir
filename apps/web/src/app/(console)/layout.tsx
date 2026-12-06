import * as React from "react";
import { ConsoleLayout } from "@/components/layout/console-layout";
import { loadConsoleSidebarContext } from "@/lib/auth-server";

export default async function ConsoleGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await loadConsoleSidebarContext();
  return (
    <ConsoleLayout
      initialUser={ctx.user}
      initialActiveOrg={ctx.activeOrg}
      initialOrgs={ctx.orgs}
    >
      {children}
    </ConsoleLayout>
  );
}

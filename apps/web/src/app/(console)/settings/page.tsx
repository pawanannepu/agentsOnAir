import * as React from "react";
import { requireConsoleOrg } from "@/lib/auth-server";
import { SettingsView } from "./settings-view";

async function SettingsContent() {
  const session = await requireConsoleOrg();
  return <SettingsView canPersistToApi isAdmin={session.isAdmin} />;
}

export default function SettingsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 max-w-4xl rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <SettingsContent />
    </React.Suspense>
  );
}

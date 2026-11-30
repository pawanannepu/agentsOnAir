import * as React from "react";
import { requireConsoleOrg } from "@/lib/auth-server";
import { RepositoriesView } from "./repositories-view";

async function RepositoriesContent() {
  const session = await requireConsoleOrg();
  return <RepositoriesView canLoadFromApi isAdmin={session.isAdmin} />;
}

export default function RepositoriesPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <RepositoriesContent />
    </React.Suspense>
  );
}

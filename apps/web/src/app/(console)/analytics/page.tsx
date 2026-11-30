import * as React from "react";
import { requireConsoleOrg } from "@/lib/auth-server";
import { AnalyticsView } from "./analytics-view";

async function AnalyticsContent() {
  await requireConsoleOrg();
  return <AnalyticsView canLoadFromApi />;
}

export default function AnalyticsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <AnalyticsContent />
    </React.Suspense>
  );
}

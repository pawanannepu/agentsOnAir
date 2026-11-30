import * as React from "react";
import { requireConsoleOrg } from "@/lib/auth-server";
import { ReviewsView } from "./reviews-view";

async function ReviewsContent() {
  await requireConsoleOrg();
  return <ReviewsView canLoadFromApi />;
}

export default function ReviewsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <ReviewsContent />
    </React.Suspense>
  );
}

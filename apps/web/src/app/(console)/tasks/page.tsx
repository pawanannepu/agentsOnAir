import * as React from "react";
import { requireConsoleOrg } from "@/lib/auth-server";
import { TasksView } from "./tasks-view";

async function TasksContent({
  searchParams,
}: {
  searchParams?: Promise<{ new?: string }>;
}) {
  await requireConsoleOrg();
  const resolved = searchParams ? await searchParams : undefined;
  return <TasksView canLoadFromApi defaultOpenCreate={resolved?.new === "1"} />;
}

export default function TasksPage({
  searchParams,
}: {
  searchParams?: Promise<{ new?: string }>;
}) {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <TasksContent searchParams={searchParams} />
    </React.Suspense>
  );
}

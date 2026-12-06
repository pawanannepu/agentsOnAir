import { requireConsoleOrg } from "@/lib/auth-server";
import { TasksView } from "./tasks-view";

export default async function TasksPage({
  searchParams,
}: {
  searchParams?: Promise<{ new?: string }>;
}) {
  await requireConsoleOrg();
  const resolved = searchParams ? await searchParams : undefined;
  return <TasksView canLoadFromApi defaultOpenCreate={resolved?.new === "1"} />;
}

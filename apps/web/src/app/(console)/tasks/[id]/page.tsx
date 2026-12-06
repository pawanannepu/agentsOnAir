import { requireConsoleOrg } from "@/lib/auth-server";
import { TaskDetailClient } from "./task-detail-client";

export default async function TaskDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireConsoleOrg();
  const resolvedParams = await params;
  const taskId = resolvedParams.id || "018f6c38-8921-7000-8000-000000000001";

  return (
    <TaskDetailClient
      taskId={taskId}
      orgId={session.orgId}
      isAdmin={session.isAdmin}
    />
  );
}

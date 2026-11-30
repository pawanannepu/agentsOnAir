import type { BadgeProps } from "@/components/ui/badge";

export type TaskStatus =
  | "queued"
  | "in_progress"
  | "running"
  | "awaiting_input"
  | "awaiting_approval"
  | "completed"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface TaskItem {
  id: string;
  title: string;
  repo: string;
  branch: string;
  status: TaskStatus;
  duration: string;
  createdAt: string;
  author?: string;
}

export interface TaskListApiItem {
  id: string;
  repo_full_name: string;
  title: string;
  status: string;
  base_branch: string;
  branch_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskListApiResponse {
  items?: TaskListApiItem[];
  total?: number;
  counts?: Record<string, number>;
}

/** Format an ISO timestamp into a concise relative string. */
export function formatRelativeTime(isoOrText: string): string {
  const parsed = Date.parse(isoOrText);
  if (Number.isNaN(parsed)) {
    return isoOrText;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

/** Format task elapsed duration from created and updated timestamps. */
export function formatTaskDuration(
  createdIso: string,
  updatedIso: string,
  status: string
): string {
  if (status === "queued") return "Queued";
  const start = Date.parse(createdIso);
  const isActive =
    status === "in_progress" ||
    status === "running" ||
    status === "awaiting_input" ||
    status === "awaiting_approval";
  const end = isActive ? Date.now() : Date.parse(updatedIso);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "—";
  }
  const totalSec = Math.max(0, Math.floor((end - start) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

/** Normalize raw backend or client task status strings. */
export function normalizeTaskStatus(status: string): TaskStatus {
  switch (status) {
    case "queued":
    case "in_progress":
    case "running":
    case "awaiting_input":
    case "awaiting_approval":
    case "completed":
    case "succeeded":
    case "failed":
    case "cancelled":
      return status;
    default:
      return "queued";
  }
}

/** Map a normalized task status to Badge variant, pulse state, and label. */
export function getTaskBadgeProps(status: TaskStatus): {
  variant: NonNullable<BadgeProps["variant"]>;
  pulse: boolean;
  label: string;
} {
  switch (status) {
    case "in_progress":
    case "running":
      return { variant: "running", pulse: true, label: "running" };
    case "awaiting_input":
      return { variant: "waiting", pulse: true, label: "awaiting input" };
    case "awaiting_approval":
      return {
        variant: "awaiting_approval",
        pulse: true,
        label: "awaiting approval",
      };
    case "completed":
      return { variant: "succeeded", pulse: false, label: "completed" };
    case "succeeded":
      return { variant: "succeeded", pulse: false, label: "succeeded" };
    case "failed":
      return { variant: "failed", pulse: false, label: "failed" };
    case "cancelled":
      return { variant: "cancelled", pulse: false, label: "cancelled" };
    case "queued":
    default:
      return { variant: "queued", pulse: false, label: "queued" };
  }
}

/** Map an API task list item into the console TaskItem view model. */
export function mapApiTaskToItem(item: TaskListApiItem): TaskItem {
  const normalized = normalizeTaskStatus(item.status);
  return {
    id: item.id,
    title: item.title,
    repo: item.repo_full_name,
    branch: item.branch_name || item.base_branch,
    status: normalized,
    duration: formatTaskDuration(item.created_at, item.updated_at, normalized),
    createdAt: formatRelativeTime(item.created_at),
  };
}

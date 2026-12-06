import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeAll, beforeEach } from "vitest";
import * as React from "react";
import {
  TasksView,
  type TaskItem,
} from "../src/app/(console)/tasks/tasks-view";
import { TaskDetailClient } from "../src/app/(console)/tasks/[id]/task-detail-client";
import { RepositoriesView } from "../src/app/(console)/repositories/repositories-view";
import { SettingsView } from "../src/app/(console)/settings/settings-view";
import { Sidebar } from "../src/components/layout/sidebar";
import { Header } from "../src/components/layout/header";
import { BreadcrumbProvider } from "../src/components/layout/breadcrumb-context";
import { ConsoleLayout } from "../src/components/layout/console-layout";
import { toast } from "../src/components/ui/sonner";

vi.mock("../src/components/ui/sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
  Toaster: () => null,
}));

let currentPathname = "/tasks";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPathname,
  useRouter: () => ({
    push: vi.fn(),
  }),
}));

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  currentPathname = "/tasks";
});

const sampleTasks: TaskItem[] = [
  {
    id: "018f6c38-8921-7000-8000-000000000001",
    title:
      "feat(auth): integrate EdDSA self-hosted JWT verification in FastAPI",
    repo: "agentsOnAir/core",
    branch: "feat/self-hosted-auth",
    status: "running",
    duration: "2m 14s",
    createdAt: "Just now",
  },
  {
    id: "018f6c38-8921-7000-8000-000000000002",
    title: "fix(db): add partial unique index for soft deleted organizations",
    repo: "agentsOnAir/core",
    branch: "fix/org-index",
    status: "succeeded",
    duration: "4m 32s",
    createdAt: "12m ago",
  },
  {
    id: "018f6c38-8921-7000-8000-000000000003",
    title: "review(pr): full repository AST context review on PR #42",
    repo: "acme/web-platform",
    branch: "refactor/payment-flow",
    status: "awaiting_approval",
    duration: "1m 45s",
    createdAt: "35m ago",
  },
  {
    id: "018f6c38-8921-7000-8000-000000000004",
    title: "chore(deps): update LangGraph and Langfuse trace exporter",
    repo: "agentsOnAir/core",
    branch: "chore/langgraph-v0.2",
    status: "succeeded",
    duration: "3m 10s",
    createdAt: "2h ago",
  },
  {
    id: "018f6c38-8921-7000-8000-000000000005",
    title: "test(e2e): verify sandbox recovery and checkpoint resumes",
    repo: "agentsOnAir/core",
    branch: "test/checkpoint-recovery",
    status: "failed",
    duration: "8m 04s",
    createdAt: "4h ago",
  },
];

describe("TasksPage View (AC-2, AC-6)", () => {
  it("renders fresh empty state by default with no mock tasks", () => {
    render(
      <BreadcrumbProvider>
        <TasksView />
      </BreadcrumbProvider>
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Agent Tasks" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "No agent tasks yet. Connect a repository or create a task to get started."
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId("running-tasks-dot")).not.toBeInTheDocument();
  });

  it("shows running green dot only when a task is running or in_progress", () => {
    const { unmount } = render(
      <BreadcrumbProvider>
        <TasksView
          initialTasks={sampleTasks.filter((t) => t.status !== "running")}
        />
      </BreadcrumbProvider>
    );
    expect(screen.queryByTestId("running-tasks-dot")).not.toBeInTheDocument();
    unmount();

    render(
      <BreadcrumbProvider>
        <TasksView initialTasks={sampleTasks} />
      </BreadcrumbProvider>
    );
    expect(screen.getByTestId("running-tasks-dot")).toBeInTheDocument();
  });

  it("renders tasks header and provided task rows", () => {
    render(
      <BreadcrumbProvider>
        <TasksView initialTasks={sampleTasks} />
      </BreadcrumbProvider>
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Agent Tasks" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "feat(auth): integrate EdDSA self-hosted JWT verification in FastAPI"
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "fix(db): add partial unique index for soft deleted organizations"
      )
    ).toBeInTheDocument();
  });

  it("filters tasks by status tab", () => {
    render(
      <BreadcrumbProvider>
        <TasksView initialTasks={sampleTasks} />
      </BreadcrumbProvider>
    );

    // Filter by 'Needs Review' (awaiting_approval)
    const reviewTab = screen.getByRole("tab", { name: /Needs Review/i });
    fireEvent.mouseDown(reviewTab);

    expect(
      screen.getByText(
        "review(pr): full repository AST context review on PR #42"
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "feat(auth): integrate EdDSA self-hosted JWT verification in FastAPI"
      )
    ).not.toBeInTheDocument();

    // Filter by 'Failed'
    const failedTab = screen.getByRole("tab", { name: "Failed" });
    fireEvent.mouseDown(failedTab);

    expect(
      screen.getByText(
        "test(e2e): verify sandbox recovery and checkpoint resumes"
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "review(pr): full repository AST context review on PR #42"
      )
    ).not.toBeInTheDocument();
  });

  it("filters tasks by text search and shows empty state when no match", () => {
    render(
      <BreadcrumbProvider>
        <TasksView initialTasks={sampleTasks} />
      </BreadcrumbProvider>
    );

    const searchInput = screen.getByPlaceholderText(
      "Search by title, repo, or branch..."
    );
    fireEvent.change(searchInput, { target: { value: "langgraph" } });

    expect(
      screen.getByText(
        "chore(deps): update LangGraph and Langfuse trace exporter"
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "feat(auth): integrate EdDSA self-hosted JWT verification in FastAPI"
      )
    ).not.toBeInTheDocument();

    // Unmatched query
    fireEvent.change(searchInput, {
      target: { value: "nonexistent-query-12345" },
    });
    expect(
      screen.getByText("No agent tasks found matching your filter.")
    ).toBeInTheDocument();
  });

  it("loads tasks from API when canLoadFromApi is enabled", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [],
          total: 0,
          limit: 100,
          offset: 0,
          counts: {},
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TasksView canLoadFromApi getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText(
        "No agent tasks yet. Connect a repository or create a task to get started."
      )
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/tasks?limit=100"),
      expect.any(Object)
    );

    vi.unstubAllGlobals();
  });

  it("opens New Task dialog with pointer cursor and micro-interaction feedback, and shows repo prompt when empty", () => {
    render(
      <BreadcrumbProvider>
        <TasksView />
      </BreadcrumbProvider>
    );

    const newTaskBtn = screen.getByRole("button", { name: /New Task/i });
    expect(newTaskBtn.className).toContain("cursor-pointer");
    expect(newTaskBtn.className).toContain("motion-safe:active:scale-[0.97]");

    fireEvent.click(newTaskBtn);

    expect(screen.getByText("New Autonomous Task")).toBeInTheDocument();
    expect(
      screen.getByText("No repositories connected yet")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Go to Repositories/i })
    ).toHaveAttribute("href", "/repositories");
  });

  it("validates and submits a new task through POST /api/v1/tasks", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url.includes("/api/v1/repositories")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                items: [
                  {
                    id: "repo-1",
                    full_name: "pawan/my-app",
                    default_branch: "main",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/v1/tasks") && init?.method === "POST") {
          return Promise.resolve(
            new Response(
              JSON.stringify({ id: "task-new-1", status: "queued" }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [],
              total: 0,
              limit: 100,
              offset: 0,
              counts: {},
            }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TasksView canLoadFromApi getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /New Task/i }));

    const titleInput = await screen.findByLabelText(/Task Title/i);
    // Submit empty form to trigger accessible validation
    fireEvent.click(screen.getByRole("button", { name: /^Create Task$/i }));
    expect(screen.getByText("Enter a short task title.")).toBeInTheDocument();
    expect(titleInput).toHaveAttribute("aria-invalid", "true");
    expect(titleInput).toHaveFocus();

    fireEvent.change(titleInput, {
      target: { value: "feat: add health endpoint" },
    });
    fireEvent.change(screen.getByLabelText(/Instructions/i), {
      target: { value: "Implement GET /healthz returning 200 OK." },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Create Task$/i }));

    await vi.waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Task created and queued for execution."
      );
    });

    const postCall = fetchMock.mock.calls.find(
      ([u, opts]) =>
        typeof u === "string" &&
        u.endsWith("/api/v1/tasks") &&
        (opts as RequestInit | undefined)?.method === "POST"
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toEqual({
      repo_id: "repo-1",
      title: "feat: add health endpoint",
      description: "Implement GET /healthz returning 200 OK.",
      base_branch: "main",
    });

    vi.unstubAllGlobals();
  });

  it("opens delete confirmation dialog and cancels without deleting task", () => {
    render(
      <BreadcrumbProvider>
        <TasksView initialTasks={sampleTasks} />
      </BreadcrumbProvider>
    );

    const deleteBtn = screen.getByRole("button", {
      name: /Delete task fix\(db\): add partial unique index for soft deleted organizations/i,
    });
    fireEvent.click(deleteBtn);

    expect(
      screen.getByRole("heading", { name: /Delete Task/i })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/This removes the task from your workspace task list\./i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(
      screen.queryByRole("heading", { name: /Delete Task/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "fix(db): add partial unique index for soft deleted organizations"
      )
    ).toBeInTheDocument();
  });

  it("deletes a task via DELETE /api/v1/tasks/{id} and removes it from the list", async () => {
    const targetId = "018f6c38-8921-7000-8000-000000000001";
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith(`/api/v1/tasks/${targetId}`) &&
          init?.method === "DELETE"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ task_id: targetId, status: "deleted" }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: targetId,
                  repo_full_name: "agentsOnAir/core",
                  title: "feat(auth): integrate EdDSA",
                  status: "in_progress",
                  base_branch: "main",
                  branch_name: "feat/self-hosted-auth",
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
              ],
              total: 1,
              limit: 100,
              offset: 0,
              counts: {},
            }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TasksView canLoadFromApi getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    const taskLink = await screen.findByText("feat(auth): integrate EdDSA");
    expect(taskLink).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Delete task feat\(auth\): integrate EdDSA/i,
      })
    );
    expect(
      screen.getByText(
        /This task is currently active and its execution will be cancelled\./i
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Delete Task$/i }));

    await vi.waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Task deleted.");
    });

    expect(
      screen.queryByText("feat(auth): integrate EdDSA")
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([u, opts]) =>
          typeof u === "string" &&
          u.endsWith(`/api/v1/tasks/${targetId}`) &&
          (opts as RequestInit | undefined)?.method === "DELETE"
      )
    ).toBe(true);

    vi.unstubAllGlobals();
  });

  it("shows error feedback when DELETE /api/v1/tasks/{id} fails", async () => {
    const targetId = "018f6c38-8921-7000-8000-000000000002";
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith(`/api/v1/tasks/${targetId}`) &&
          init?.method === "DELETE"
        ) {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: "Delete failed." }), {
              status: 500,
            })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: targetId,
                  repo_full_name: "agentsOnAir/core",
                  title: "fix(db): keep on error",
                  status: "completed",
                  base_branch: "main",
                  branch_name: "fix/db",
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
              ],
              total: 1,
              limit: 100,
              offset: 0,
              counts: {},
            }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TasksView canLoadFromApi getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText("fix(db): keep on error")
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Delete task fix\(db\): keep on error/i,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Delete Task$/i }));

    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Delete failed.");
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Delete failed.");
    expect(screen.getByText("fix(db): keep on error")).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("allows re-running a failed task from the tasks list without recreating it", async () => {
    const failedId = "018f6c38-8921-7000-8000-000000000777";
    const doneId = "018f6c38-8921-7000-8000-000000000888";
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith(`/api/v1/tasks/${failedId}/rerun`) &&
          init?.method === "POST"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: failedId,
                task_id: failedId,
                status: "queued",
              }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: failedId,
                  repo_full_name: "agentsOnAir/core",
                  title: "fix(navbar): retry failed issue",
                  status: "failed",
                  base_branch: "main",
                  branch_name: "agentsonair/task-retry-1",
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
                {
                  id: doneId,
                  repo_full_name: "agentsOnAir/core",
                  title: "chore: completed task",
                  status: "completed",
                  base_branch: "main",
                  branch_name: "agentsonair/task-done-1",
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
              ],
              total: 2,
              limit: 100,
              offset: 0,
              counts: {},
            }),
            { status: 200 }
          )
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TasksView canLoadFromApi getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText("fix(navbar): retry failed issue")
    ).toBeInTheDocument();

    // Completed tasks must not show Re-run button
    expect(
      screen.queryByRole("button", {
        name: /Re-run task chore: completed task/i,
      })
    ).not.toBeInTheDocument();

    const rerunBtn = screen.getByRole("button", {
      name: /Re-run task fix\(navbar\): retry failed issue/i,
    });
    fireEvent.click(rerunBtn);

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/tasks/${failedId}/rerun`),
        expect.objectContaining({ method: "POST" })
      );
      expect(toast.success).toHaveBeenCalledWith(
        'Re-queued "fix(navbar): retry failed issue" for execution.'
      );
    });

    vi.unstubAllGlobals();
  });
});

describe("TaskDetailClient View (AC-3, AC-4, AC-6)", () => {
  const sampleTaskId = "018f6c38-8921-7000-8000-000000000001";

  it("renders task metadata, status badge, and LangGraph node timeline", () => {
    render(
      <BreadcrumbProvider>
        <TaskDetailClient taskId={sampleTaskId} />
      </BreadcrumbProvider>
    );

    expect(screen.getByText(sampleTaskId)).toBeInTheDocument();
    expect(screen.getByText("Task Metadata")).toBeInTheDocument();
    expect(screen.getByText("agentsOnAir/core")).toBeInTheDocument();
    expect(screen.getByText("feat/self-hosted-auth")).toBeInTheDocument();
    expect(screen.getByText("E2B (vm_01j982a)")).toBeInTheDocument();
    expect(screen.getByText("LangGraph Node Steps")).toBeInTheDocument();
    expect(screen.getByText("sandbox_allocate")).toBeInTheDocument();
    expect(screen.getByText("repo_checkout")).toBeInTheDocument();
    expect(screen.getByText("agent_execute")).toBeInTheDocument();
    expect(screen.getByText("code_review")).toBeInTheDocument();
  });

  it("triggers abort notification when Abort Task button is clicked", () => {
    render(
      <BreadcrumbProvider>
        <TaskDetailClient taskId={sampleTaskId} />
      </BreadcrumbProvider>
    );

    const abortButton = screen.getByRole("button", { name: /Abort Task/i });
    fireEvent.click(abortButton);

    expect(toast.error).toHaveBeenCalledWith(
      "Task execution aborted by operator."
    );
  });

  it("shows Re-run Task button on failed task detail and re-queues via API", async () => {
    const failedTaskId = "018f6c38-8921-7000-8000-000000000999";
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (
          url.endsWith(`/api/v1/tasks/${failedTaskId}/rerun`) &&
          init?.method === "POST"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: failedTaskId,
                task_id: failedTaskId,
                status: "queued",
              }),
              { status: 200 }
            )
          );
        }
        if (url.includes(`/api/v1/tasks/${failedTaskId}/transcript`)) {
          return Promise.resolve(
            new Response(JSON.stringify({ terminal_log: "" }), { status: 200 })
          );
        }
        if (url.endsWith(`/api/v1/tasks/${failedTaskId}`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: failedTaskId,
                title: "Failed Task Detail",
                repo_full_name: "pawan/demo",
                branch_name: "agentsonair/task-fail",
                status: "failed",
                trigger_type: "manual_console",
                runs: [{ failure_reason: "GitHub 422 error" }],
                budget_summary: {
                  task_cost_cents: 0,
                  max_task_cost_cents: 0,
                  tokens_used: 100,
                },
              }),
              { status: 200 }
            )
          );
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TaskDetailClient
          taskId={failedTaskId}
          orgId="018f6c38-8921-7000-8000-000000000000"
          getToken={async () => "tok"}
        />
      </BreadcrumbProvider>
    );

    const rerunBtn = await screen.findByRole("button", {
      name: /Re-run Task/i,
    });
    fireEvent.click(rerunBtn);

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/tasks/${failedTaskId}/rerun`),
        expect.objectContaining({ method: "POST" })
      );
      expect(toast.success).toHaveBeenCalledWith(
        "Task re-queued. Starting a fresh run..."
      );
    });

    vi.unstubAllGlobals();
  });

  it("renders real Task Metadata (model, sandbox, elapsed) and formatted Halted error card without hardcoded placeholders", async () => {
    const liveTaskId = "018f6c38-8921-7000-8000-000000001234";
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes(`/api/v1/tasks/${liveTaskId}/transcript`)) {
        return Promise.resolve(
          new Response(JSON.stringify({ terminal_log: "" }), { status: 200 })
        );
      }
      if (url.endsWith(`/api/v1/tasks/${liveTaskId}`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: liveTaskId,
              title: "docs: update design",
              repo_full_name: "pawanannepu/Webly-App",
              branch_name: "agentsonair/task-live-1",
              status: "failed",
              trigger_type: "manual_console",
              sandbox_provider: "docker",
              sandbox_id: "dkr_998877",
              agent_provider: "openrouter",
              agent_model: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
              elapsed_seconds: 95,
              runs: [
                {
                  failure_reason:
                    'GitHub API returned 422 for /repos/pawanannepu/Webly-App/pulls: {"message":"Validation Failed","errors":[{"resource":"PullRequest","field":"head","code":"invalid"}]}',
                },
              ],
              budget_summary: {
                task_cost_cents: 0,
                max_task_cost_cents: 0,
                tokens_used: 53896,
              },
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <TaskDetailClient
          taskId={liveTaskId}
          orgId="018f6c38-8921-7000-8000-000000000000"
          getToken={async () => "tok"}
        />
      </BreadcrumbProvider>
    );

    expect(
      await screen.findByText(
        "openrouter / nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Docker (dkr_998877)")).toBeInTheDocument();
    expect(screen.getByText("1m 35s")).toBeInTheDocument();
    expect(
      screen.getByText("Live Sandbox Terminal (Docker)")
    ).toBeInTheDocument();

    // Must not leak hardcoded placeholder values
    expect(screen.queryByText("E2B (vm_01j982a)")).not.toBeInTheDocument();
    expect(screen.queryByText("2m 14s")).not.toBeInTheDocument();
    expect(screen.queryByText("claude-sonnet-4")).not.toBeInTheDocument();

    // Responsive formatted Halted alert box
    expect(screen.getByText("Execution Halted")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Halted: GitHub API returned 422 for \/repos\/pawanannepu\/Webly-App\/pulls/i
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/"Validation Failed"/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Copy error details/i })
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});

describe("RepositoriesPage View (AC-6)", () => {
  it("renders connected repositories and badge states", () => {
    render(
      <BreadcrumbProvider>
        <RepositoriesView />
      </BreadcrumbProvider>
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Connected Repositories" })
    ).toBeInTheDocument();
    expect(screen.getByText("core")).toBeInTheDocument();
    expect(screen.getByText("web-platform")).toBeInTheDocument();
    expect(screen.getByText("sandbox-templates")).toBeInTheDocument();
    expect(screen.getAllByText("Private").length).toBe(2);
    expect(screen.getByText("Public")).toBeInTheDocument();
  });

  it("opens Connect Repository dialog, validates input, and submits POST /api/v1/repositories", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url.endsWith("/api/v1/repositories") && init?.method === "POST") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: "repo-created-1",
                name: "agentsOnAir",
                full_name: "pawan/agentsOnAir",
                default_branch: "main",
                is_private: false,
                active_tasks: 0,
              }),
              { status: 201 }
            )
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 })
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <RepositoriesView canLoadFromApi isAdmin getToken={async () => "tok"} />
      </BreadcrumbProvider>
    );

    const connectBtn = screen.getByRole("button", {
      name: /Connect Repository/i,
    });
    expect(connectBtn.className).toContain("cursor-pointer");
    fireEvent.click(connectBtn);

    const repoInput = await screen.findByLabelText(/Repository \(owner\/repo/i);
    // Submit invalid empty form first
    const submitButtons = screen.getAllByRole("button", {
      name: /Connect Repository/i,
    });
    const dialogSubmitBtn = submitButtons[submitButtons.length - 1]!;
    fireEvent.click(dialogSubmitBtn);

    expect(
      screen.getByText("Enter a repository in owner/repo format or GitHub URL.")
    ).toBeInTheDocument();
    expect(repoInput).toHaveAttribute("aria-invalid", "true");
    expect(repoInput).toHaveFocus();

    fireEvent.change(repoInput, {
      target: { value: "https://github.com/pawan/agentsOnAir.git" },
    });
    fireEvent.click(screen.getByLabelText("Public"));
    fireEvent.click(dialogSubmitBtn);

    await vi.waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Connected pawan/agentsOnAir."
      );
    });

    expect(await screen.findByText("pawan/agentsOnAir")).toBeInTheDocument();

    const postCall = fetchMock.mock.calls.find(
      ([u, opts]) =>
        typeof u === "string" &&
        u.endsWith("/api/v1/repositories") &&
        (opts as RequestInit | undefined)?.method === "POST"
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toEqual({
      full_name: "pawan/agentsOnAir",
      default_branch: "main",
      is_private: false,
    });

    vi.unstubAllGlobals();
  });

  it("shows admin permission notice when non-admin clicks Connect Repository", () => {
    render(
      <BreadcrumbProvider>
        <RepositoriesView canLoadFromApi isAdmin={false} />
      </BreadcrumbProvider>
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Connect Repository/i })
    );
    expect(screen.getByText("Admin permission required")).toBeInTheDocument();
  });
});

describe("SettingsPage View (AC-4, AC-6)", () => {
  it("renders workspace settings and handles form save", () => {
    render(
      <BreadcrumbProvider>
        <SettingsView />
      </BreadcrumbProvider>
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Workspace Settings" })
    ).toBeInTheDocument();
    expect(screen.getByText("Sandbox Execution Provider")).toBeInTheDocument();

    const timeoutInput = screen.getByDisplayValue("10");
    fireEvent.change(timeoutInput, { target: { value: "15" } });
    expect(timeoutInput).toHaveValue(15);

    const saveButton = screen.getByRole("button", { name: /Save Changes/i });
    fireEvent.click(saveButton);

    expect(toast.success).toHaveBeenCalledWith(
      "Workspace configuration saved successfully."
    );
  });
});

describe("Console Shell Layout Components (AC-6)", () => {
  it("renders Sidebar navigation links and toggles collapse", () => {
    currentPathname = "/tasks";
    render(<Sidebar activeRunCount={2} />);

    expect(screen.getByText("agentsOnAir")).toBeInTheDocument();
    expect(screen.getByText("Tasks")).toBeInTheDocument();
    expect(screen.getByText("Repositories")).toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument(); // active run badge

    const toggleButton = screen.getByTitle("Collapse sidebar");
    fireEvent.click(toggleButton);

    expect(document.cookie).toContain("aoa_sidebar_state=collapsed");
  });

  it("renders Header with dynamic breadcrumbs and search trigger", () => {
    const handleOpenCommand = vi.fn();
    render(
      <BreadcrumbProvider
        initialBreadcrumbs={[
          { label: "Tasks", href: "/tasks" },
          { label: "Detail" },
        ]}
      >
        <Header onOpenCommand={handleOpenCommand} isStreamActive={true} />
      </BreadcrumbProvider>
    );

    expect(screen.getByText("Console")).toBeInTheDocument();
    expect(screen.getByText("Tasks")).toBeInTheDocument();
    expect(screen.getByText("Detail")).toBeInTheDocument();
    expect(screen.getByText("Live SSE")).toBeInTheDocument();

    const searchButton = screen.getByRole("button", { name: /Search/i });
    fireEvent.click(searchButton);
    expect(handleOpenCommand).toHaveBeenCalledTimes(1);
  });

  it("renders ConsoleLayout shell with children content", () => {
    render(
      <ConsoleLayout>
        <div data-testid="test-content">Dashboard Main Content</div>
      </ConsoleLayout>
    );

    expect(screen.getByTestId("test-content")).toBeInTheDocument();
  });

  it("renders custom sidebar slot without duplicating main children", () => {
    render(
      <ConsoleLayout sidebar={<aside data-testid="custom-sidebar">Nav</aside>}>
        <div data-testid="single-child">Page Body</div>
      </ConsoleLayout>
    );

    expect(screen.getByTestId("custom-sidebar")).toBeInTheDocument();
    expect(screen.getAllByTestId("single-child")).toHaveLength(1);
  });

  it("hydrates ConsoleLayout and Header without breadcrumb SSR mismatch", async () => {
    const { renderToString } = await import("react-dom/server");
    const { hydrateRoot } = await import("react-dom/client");
    const { useBreadcrumbs } =
      await import("../src/components/layout/breadcrumb-context");

    currentPathname = "/settings";
    function ChildPage() {
      useBreadcrumbs([{ label: "Settings" }]);
      return <div>Settings Content</div>;
    }

    const element = (
      <ConsoleLayout>
        <ChildPage />
      </ConsoleLayout>
    );
    const serverHtml = renderToString(element);
    expect(serverHtml).toContain("Console");
    expect(serverHtml).toContain("Settings");

    const container = document.createElement("div");
    container.innerHTML = serverHtml;
    document.body.appendChild(container);

    const recoverableErrors: unknown[] = [];
    const root = hydrateRoot(container, element, {
      onRecoverableError: (err) => {
        recoverableErrors.push(err);
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(recoverableErrors).toHaveLength(0);
    root.unmount();
    container.remove();
  });
});

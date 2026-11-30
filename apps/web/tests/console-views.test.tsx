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
});

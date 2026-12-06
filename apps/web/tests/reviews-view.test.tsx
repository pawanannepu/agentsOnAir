import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("../src/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
  Toaster: () => null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/reviews",
  useRouter: () => ({ push: vi.fn() }),
}));

import { ReviewsView } from "../src/app/(console)/reviews/reviews-view";
import { BreadcrumbProvider } from "../src/components/layout/breadcrumb-context";

function summary(id: string, n: number, status = "completed") {
  return {
    id,
    org_id: "org-1",
    repo_id: "repo-1",
    repo_full_name: "acme/web",
    pr_number: n,
    pr_title: `PR title ${n}`,
    pr_author: "alex",
    head_commit_sha: "a",
    base_commit_sha: "b",
    status,
    verdict: status === "completed" ? "changes_requested" : null,
    summary: null,
    context_token_count: 1200,
    model_name: "claude",
    execution_duration_ms: status === "completed" ? 4200 : null,
    findings_count: 1,
    created_at: "2026-12-01T10:00:00Z",
  };
}

function detail(id: string, n: number, status = "completed") {
  return {
    ...summary(id, n, status),
    findings: [
      {
        id: `finding-${id}`,
        file_path: "src/app.ts",
        line_number: 10,
        side: "RIGHT",
        severity: "major",
        category: "bug",
        title: `Finding for PR ${n}`,
        message: "Something is off.",
        status: "open",
        feedback_state: "none",
      },
    ],
  };
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

interface Calls {
  list: number;
  detail: Record<string, number>;
}

function mockApi(
  opts: {
    items?: ReturnType<typeof summary>[];
    detailStatus?: number;
  } = {}
): Calls {
  const calls: Calls = { list: 0, detail: {} };
  const items = opts.items ?? [summary("r1", 1), summary("r2", 2)];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.includes("/api/v1/repositories")) {
        return json({ items: [{ id: "repo-1", full_name: "acme/web" }] });
      }
      const m = url.match(/\/api\/v1\/reviews\/([^/?]+)$/);
      if (m) {
        const id = m[1]!;
        calls.detail[id] = (calls.detail[id] ?? 0) + 1;
        if (opts.detailStatus && opts.detailStatus !== 200) {
          return json({ detail: "Review not found" }, opts.detailStatus);
        }
        const s = items.find((i) => i.id === id)!;
        return json(detail(id, s.pr_number, s.status));
      }
      if (url.includes("/api/v1/reviews?")) {
        calls.list += 1;
        return json({ items, total: items.length });
      }
      return json({}, 404);
    })
  );
  return calls;
}

function renderView() {
  return render(
    <BreadcrumbProvider>
      <ReviewsView canLoadFromApi getToken={async () => "tok"} />
    </BreadcrumbProvider>
  );
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ReviewsView", () => {
  it("selects another review without refetching or blanking the list", async () => {
    const calls = mockApi();
    renderView();

    await screen.findByText("Finding for PR 1");
    expect(calls.list).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /PR title 2/ }));

    await screen.findByText("Finding for PR 2");
    // The list stays on screen and is not reloaded by a selection change.
    expect(screen.getByRole("button", { name: /PR title 1/ })).toBeVisible();
    expect(calls.list).toBe(1);
  });

  it("shows an error with retry when a review's details fail to load", async () => {
    mockApi({ detailStatus: 500 });
    renderView();

    expect(
      await screen.findByText(/couldn't load this review/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /retry loading review/i })
    ).toBeInTheDocument();
  });

  it("refreshes an in-progress review in the background without hiding the dismiss form", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = mockApi({ items: [summary("r1", 1, "reviewing")] });
    renderView();

    await screen.findByText("Finding for PR 1");
    fireEvent.click(screen.getByRole("button", { name: /^Dismiss$/ }));
    fireEvent.change(screen.getByLabelText(/Optional reason/i), {
      target: { value: "keep this text" },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5200);
    });

    await waitFor(() => expect(calls.list).toBeGreaterThanOrEqual(2));
    expect(calls.detail.r1).toBeGreaterThanOrEqual(2);
    // Polling must not unmount the open dismiss form or lose typed text.
    expect(screen.getByLabelText(/Optional reason/i)).toHaveValue(
      "keep this text"
    );
  });

  it("explains why Run PR Review is unavailable with no repositories", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.includes("/api/v1/repositories")
          ? json({ items: [] })
          : json({ items: [], total: 0 })
      )
    );
    renderView();

    const run = await screen.findByRole("button", { name: /run pr review/i });
    await waitFor(() => expect(run).toBeDisabled());
    expect(run).toHaveAttribute(
      "title",
      expect.stringMatching(/connect a repository/i)
    );
  });

  it("recovers from a rejected access token by refreshing it once", async () => {
    let reviewCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.startsWith("/api/auth/token")) {
          return json({
            access_token: url.includes("force=1") ? "fresh" : "stale",
            expires_at: new Date(Date.now() + 600_000).toISOString(),
          });
        }
        if (url.includes("/api/v1/repositories")) return json({ items: [] });
        if (url.includes("/api/v1/reviews?")) {
          reviewCalls += 1;
          return reviewCalls === 1
            ? json({ detail: "expired" }, 401)
            : json({ items: [summary("r1", 1)], total: 1 });
        }
        return json(detail("r1", 1));
      })
    );
    render(
      <BreadcrumbProvider>
        <ReviewsView canLoadFromApi />
      </BreadcrumbProvider>
    );

    expect(await screen.findByText("Finding for PR 1")).toBeInTheDocument();
    expect(screen.queryByText(/expired/)).not.toBeInTheDocument();
  });
});

"use client";

import * as React from "react";
import { EmptyState } from "@/components/brand/empty-state";
import {
  Check,
  X,
  RefreshCw,
  AlertCircle,
  Loader2,
  FileCode2,
  Play,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useBreadcrumbs } from "@/components/layout/breadcrumb-context";
import { toast } from "@/components/ui/sonner";
import {
  agentFetchJson,
  peekAgentCache,
  severityToneClass,
  type FindingFeedbackResponseDto,
  type PRReviewDetailDto,
  type PRReviewFindingDto,
  type PRReviewSummaryDto,
} from "@/lib/review-api";
import { cn } from "@/lib/utils";

export interface ReviewsViewProps {
  canLoadFromApi?: boolean;
  getToken?: () => Promise<string | null>;
}

/** Review statuses that mean the reviewer is still working. */
const ACTIVE_REVIEW_STATUSES = new Set([
  "pending",
  "analyzing",
  "reviewing",
  "posting",
]);

/** "changes_requested" -> "Changes requested". */
function humanizeStatus(value: string): string {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** 4200 -> "4.2s", 95000 -> "1m 35s", 850 -> "850ms". */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

interface RepoOption {
  id: string;
  full_name: string;
}

const REVIEWS_PAGE_SIZE = 20;
const REVIEW_REPOS_PATH = "/api/v1/repositories?limit=100";

interface ReviewListResponse {
  items: PRReviewSummaryDto[];
  total: number;
}

function reviewsPath(repoFilter: string, offset: number): string {
  const params = new URLSearchParams({
    limit: String(REVIEWS_PAGE_SIZE),
    offset: String(offset),
  });
  if (repoFilter !== "all") {
    params.set("repo_id", repoFilter);
  }
  return `/api/v1/reviews?${params.toString()}`;
}

function reviewDetailPath(reviewId: string): string {
  return `/api/v1/reviews/${reviewId}`;
}

export function ReviewsView({
  canLoadFromApi = false,
  getToken,
}: ReviewsViewProps) {
  useBreadcrumbs([{ label: "Reviews" }]);

  // Paint the last known reviews (and the first review's findings) instantly
  // on revisit; the effects below always refetch real data and swap it in.
  const [cached] = React.useState(() => {
    if (!canLoadFromApi) return undefined;
    const list = peekAgentCache<ReviewListResponse>(reviewsPath("all", 0));
    if (!list) return undefined;
    const firstId = list.items?.[0]?.id ?? null;
    return {
      list,
      firstId,
      repos:
        peekAgentCache<{ items?: RepoOption[] }>(REVIEW_REPOS_PATH)?.items ??
        [],
      detail: firstId
        ? (peekAgentCache<PRReviewDetailDto>(reviewDetailPath(firstId)) ?? null)
        : null,
    };
  });
  const [repos, setRepos] = React.useState<RepoOption[]>(cached?.repos ?? []);
  const [repoFilter, setRepoFilter] = React.useState<string>("all");
  const [reviews, setReviews] = React.useState<PRReviewSummaryDto[]>(
    cached?.list.items ?? []
  );
  const [totalReviews, setTotalReviews] = React.useState(
    cached?.list.total ?? 0
  );
  const [offset, setOffset] = React.useState(0);
  const limit = REVIEWS_PAGE_SIZE;

  const [isLoadingList, setIsLoadingList] = React.useState(
    canLoadFromApi && !cached
  );
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [listError, setListError] = React.useState<string | null>(null);
  const [selectedReviewId, setSelectedReviewId] = React.useState<string | null>(
    cached?.firstId ?? null
  );
  const [detail, setDetail] = React.useState<PRReviewDetailDto | null>(
    cached?.detail ?? null
  );
  const [isLoadingDetail, setIsLoadingDetail] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const detailPanelRef = React.useRef<HTMLDivElement>(null);
  // A list key changes when the filter or page changes; a nonce-only change
  // (manual refresh or polling) reloads quietly without the skeleton.
  const listKey = `${repoFilter}:${offset}`;
  const loadedListKeyRef = React.useRef<string | null>(cached ? "all:0" : null);

  const [dismissingFindingId, setDismissingFindingId] = React.useState<
    string | null
  >(null);
  const [dismissReason, setDismissReason] = React.useState("");
  const [rememberPreference, setRememberPreference] = React.useState(false);
  const [submittingFindingId, setSubmittingFindingId] = React.useState<
    string | null
  >(null);
  const [reloadNonce, setReloadNonce] = React.useState(0);

  const [triggerOpen, setTriggerOpen] = React.useState(false);
  const [triggerRepoId, setTriggerRepoId] = React.useState("");
  const [triggerPrNumber, setTriggerPrNumber] = React.useState("1");
  const [isTriggering, setIsTriggering] = React.useState(false);
  const [triggerError, setTriggerError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!canLoadFromApi) return;
    let active = true;
    const loadRepos = async () => {
      try {
        const res = await agentFetchJson<{ items?: RepoOption[] }>(
          REVIEW_REPOS_PATH,
          { getToken }
        );
        if (res.ok && active) {
          const loaded = res.data.items ?? [];
          setRepos(loaded);
          if (loaded.length > 0) {
            setTriggerRepoId((prev) => prev || loaded[0].id);
          }
        }
      } catch {
        // Ignore repo filter failure
      }
    };
    void loadRepos();
    return () => {
      active = false;
    };
  }, [canLoadFromApi, getToken]);

  const applyList = (data: ReviewListResponse) => {
    const items = data.items ?? [];
    setReviews(items);
    setTotalReviews(data.total ?? 0);
    // Keep the current selection while it is still listed.
    setSelectedReviewId((prev) =>
      prev && items.some((r) => r.id === prev) ? prev : (items[0]?.id ?? null)
    );
    if (items.length === 0) {
      setDetail(null);
      setDetailError(null);
    }
  };

  React.useEffect(() => {
    if (!canLoadFromApi) return;
    let active = true;
    const path = reviewsPath(repoFilter, offset);
    let quiet = loadedListKeyRef.current === listKey;
    const loadReviews = async () => {
      if (!quiet) {
        // A page or filter seen before shows at once while it refreshes.
        const seen = peekAgentCache<ReviewListResponse>(path);
        if (seen) {
          applyList(seen);
          loadedListKeyRef.current = listKey;
          quiet = true;
        }
      }
      if (quiet) {
        setIsRefreshing(true);
      } else {
        setIsLoadingList(true);
        setListError(null);
      }
      try {
        const res = await agentFetchJson<ReviewListResponse>(path, {
          getToken,
        });
        if (!active) return;
        if (res.ok) {
          loadedListKeyRef.current = listKey;
          setListError(null);
          applyList(res.data);
        } else if (!quiet) {
          setListError(res.message);
        } else {
          toast.error(res.message);
        }
      } catch {
        if (!active) return;
        if (quiet) {
          toast.error("Unable to reach agent engine to refresh reviews.");
        } else {
          setListError("Unable to reach agent engine to load reviews.");
        }
      } finally {
        if (active) {
          setIsLoadingList(false);
          setIsRefreshing(false);
        }
      }
    };
    void loadReviews();
    return () => {
      active = false;
    };
    // listKey is derived from repoFilter and offset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoadFromApi, repoFilter, offset, reloadNonce, getToken]);

  const [detailNonce, setDetailNonce] = React.useState(0);

  React.useEffect(() => {
    if (!canLoadFromApi || !selectedReviewId) return;
    let active = true;
    const loadDetail = async () => {
      // Only show the spinner when switching reviews; refreshes of the same
      // review keep the findings (and any open dismiss form) on screen.
      const path = reviewDetailPath(selectedReviewId);
      let switching = detail?.id !== selectedReviewId;
      if (switching) {
        // A review opened before shows at once while it refreshes.
        const seen = peekAgentCache<PRReviewDetailDto>(path);
        if (seen) {
          setDetail(seen);
          setDetailError(null);
          switching = false;
        } else {
          setIsLoadingDetail(true);
        }
      }
      try {
        const res = await agentFetchJson<PRReviewDetailDto>(path, {
          getToken,
        });
        if (!active) return;
        if (res.ok) {
          setDetail(res.data);
          setDetailError(null);
        } else if (switching) {
          setDetail(null);
          setDetailError(res.message);
        }
      } catch {
        if (active && switching) {
          setDetail(null);
          setDetailError("Unable to reach agent engine to load this review.");
        }
      } finally {
        if (active) setIsLoadingDetail(false);
      }
    };
    void loadDetail();
    return () => {
      active = false;
    };
    // `detail` is read only to decide between a switch and a refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoadFromApi, selectedReviewId, reloadNonce, detailNonce, getToken]);

  const selectReview = (id: string) => {
    if (id === selectedReviewId) return;
    setSelectedReviewId(id);
    setDetailError(null);
    setDismissingFindingId(null);
    // On stacked (phone/tablet) layouts, bring the findings into view.
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 1023px)").matches
    ) {
      requestAnimationFrame(() =>
        detailPanelRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        })
      );
    }
  };

  const hasActiveReview = React.useMemo(() => {
    if (detail && ACTIVE_REVIEW_STATUSES.has(detail.status)) return true;
    return reviews.some((r) => ACTIVE_REVIEW_STATUSES.has(r.status));
  }, [detail, reviews]);

  React.useEffect(() => {
    if (!canLoadFromApi || !hasActiveReview) return;
    const timer = window.setInterval(() => {
      setReloadNonce((n) => n + 1);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [canLoadFromApi, hasActiveReview]);

  const openTriggerDialog = () => {
    setTriggerError(null);
    if (repoFilter !== "all") {
      setTriggerRepoId(repoFilter);
    } else if (!triggerRepoId && repos.length > 0) {
      setTriggerRepoId(repos[0].id);
    }
    setTriggerOpen(true);
  };

  const handleTriggerReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!triggerRepoId) {
      setTriggerError("Select a repository.");
      return;
    }
    const prNum = Number.parseInt(triggerPrNumber.trim(), 10);
    if (!Number.isFinite(prNum) || prNum < 1) {
      setTriggerError("Enter a valid pull request number (e.g. 1).");
      return;
    }

    setIsTriggering(true);
    setTriggerError(null);
    try {
      const res = await agentFetchJson<{
        id: string;
        status: string;
        pr_number: number;
      }>(`/api/v1/repos/${triggerRepoId}/pulls/${prNum}/reviews`, {
        method: "POST",
        getToken,
        body: {},
      });
      if (!res.ok) {
        setTriggerError(res.message);
        return;
      }
      toast.success(`PR review started for #${prNum}.`);
      setTriggerOpen(false);
      // Newest reviews are listed first; show the page and repo it lands in.
      if (repoFilter !== "all" && repoFilter !== triggerRepoId) {
        setRepoFilter("all");
      }
      setOffset(0);
      setDetailError(null);
      setSelectedReviewId(res.data.id);
      setReloadNonce((n) => n + 1);
    } catch {
      setTriggerError("Unable to reach agent engine to trigger review.");
    } finally {
      setIsTriggering(false);
    }
  };

  const submitFeedback = async (
    finding: PRReviewFindingDto,
    feedbackType: "accepted" | "dismissed",
    reason?: string,
    remember?: boolean
  ) => {
    if (!canLoadFromApi) return;
    setSubmittingFindingId(finding.id);
    try {
      const res = await agentFetchJson<FindingFeedbackResponseDto>(
        `/api/v1/reviews/findings/${finding.id}/feedback`,
        {
          method: "POST",
          getToken,
          body: {
            feedback_type: feedbackType,
            reason: reason?.trim() ? reason.trim() : null,
            remember_preference: Boolean(remember),
          },
        }
      );
      if (!res.ok) {
        toast.error(res.message);
        return;
      }

      setDetail((prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((f) =>
                f.id === finding.id
                  ? {
                      ...f,
                      feedback_state: res.data.finding.feedback_state,
                      status: res.data.finding.status,
                    }
                  : f
              ),
            }
          : prev
      );
      setDismissingFindingId(null);
      setDismissReason("");
      setRememberPreference(false);

      const prefStatus = res.data.learned_preference?.status;
      if (feedbackType === "accepted") {
        toast.success("Finding marked accepted.");
      } else if (prefStatus === "suppressed") {
        toast.success("Finding dismissed. Pattern is now suppressed.");
      } else if (prefStatus === "dampened") {
        toast.success(
          "Finding dismissed. Pattern is now dampened to advisory."
        );
      } else {
        toast.success("Finding dismissed.");
      }
    } catch {
      toast.error("Unable to submit finding feedback.");
    } finally {
      setSubmittingFindingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-5 border-b border-dashed border-[oklch(95%_0.01_80/0.14)] pb-7 sm:items-start lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-[2.4rem] text-bone lg:text-[3.1rem]">
            Pull Request Reviews
          </h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
            Inspect automated code reviews and accept or dismiss findings to
            teach repository review preferences.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            value={repoFilter}
            onValueChange={(val) => {
              setRepoFilter(val);
              setOffset(0);
            }}
          >
            <SelectTrigger
              aria-label="Filter reviews by repository"
              className="w-full text-xs sm:w-56"
            >
              <SelectValue placeholder="All Repositories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Repositories</SelectItem>
              {repos.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.full_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setReloadNonce((n) => n + 1)}
            disabled={isLoadingList || isRefreshing}
            className="gap-1.5 text-xs"
            aria-label="Refresh reviews"
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                isRefreshing && "motion-safe:animate-spin"
              )}
            />
            <span>Refresh</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={openTriggerDialog}
            disabled={repos.length === 0}
            title={
              repos.length === 0
                ? "Connect a repository first to run a PR review"
                : undefined
            }
            className="gap-1.5 text-xs"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run PR Review</span>
          </Button>
        </div>
      </div>

      {isLoadingList && (
        <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />
      )}

      {!isLoadingList && listError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-5 flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-4 w-4" />
              <span>{listError}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {!isLoadingList && !listError && reviews.length === 0 && (
        <Card>
          <EmptyState
            title="No pull request reviews yet"
            description={
              <>
                Open a pull request on a connected repository or comment{" "}
                <code className="font-mono text-signal-300">
                  @agentsonair review
                </code>{" "}
                to start a full context review.
              </>
            }
          />
        </Card>
      )}

      {!isLoadingList && !listError && reviews.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Review list */}
          <div className="lg:col-span-5 space-y-2.5">
            {reviews.map((rev) => {
              const selected = rev.id === selectedReviewId;
              return (
                <button
                  key={rev.id}
                  type="button"
                  onClick={() => selectReview(rev.id)}
                  aria-pressed={selected}
                  className={cn(
                    "w-full text-left rounded-xl border p-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-signal-500/50 bg-accent/70"
                      : "border-border bg-card hover:bg-accent/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground truncate">
                      {rev.repo_full_name ?? "Repository"} · PR #{rev.pr_number}
                    </span>
                    <Badge
                      variant={
                        rev.verdict === "approved"
                          ? "succeeded"
                          : rev.verdict === "changes_requested"
                            ? "failed"
                            : "outline"
                      }
                      className="text-[10px]"
                    >
                      {humanizeStatus(rev.verdict ?? rev.status)}
                    </Badge>
                  </div>
                  <div className="font-medium text-sm text-foreground mt-1 truncate">
                    {rev.pr_title}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono mt-2">
                    <span>by {rev.pr_author}</span>
                    <span>
                      {rev.findings_count ?? 0}{" "}
                      {rev.findings_count === 1 ? "finding" : "findings"} ·{" "}
                      {rev.execution_duration_ms !== null &&
                      rev.execution_duration_ms !== undefined
                        ? formatDuration(rev.execution_duration_ms)
                        : humanizeStatus(rev.status)}
                    </span>
                  </div>
                </button>
              );
            })}

            {totalReviews > limit && (
              <div className="flex items-center justify-between pt-2 text-xs">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offset === 0}
                  onClick={() => setOffset((o) => Math.max(0, o - limit))}
                >
                  Previous
                </Button>
                <span className="font-mono text-muted-foreground">
                  {offset + 1}–{Math.min(offset + limit, totalReviews)} of{" "}
                  {totalReviews}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offset + limit >= totalReviews}
                  onClick={() => setOffset((o) => o + limit)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>

          {/* Review Findings Detail */}
          <div ref={detailPanelRef} className="scroll-mt-20 lg:col-span-7">
            <Card>
              {isLoadingDetail && (
                <CardContent className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading review findings...</span>
                </CardContent>
              )}

              {!isLoadingDetail && !detail && detailError && (
                <CardContent className="flex flex-col items-center gap-3 py-12 text-center text-xs">
                  <div className="flex items-center gap-2 text-destructive">
                    <AlertCircle className="h-4 w-4" />
                    <span>Couldn&apos;t load this review. {detailError}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Retry loading review"
                    onClick={() => {
                      setDetailError(null);
                      setDetailNonce((n) => n + 1);
                    }}
                  >
                    Retry
                  </Button>
                </CardContent>
              )}

              {!isLoadingDetail && !detail && !detailError && (
                <CardContent className="py-12 text-center text-xs text-muted-foreground">
                  Select a pull request review to inspect findings.
                </CardContent>
              )}

              {!isLoadingDetail && detail && (
                <>
                  <CardHeader className="border-b border-border pb-4">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="min-w-0 break-words text-base">
                        PR #{detail.pr_number}: {detail.pr_title}
                      </CardTitle>
                      <Badge
                        variant="outline"
                        className="font-mono text-[11px]"
                      >
                        {detail.findings.length}{" "}
                        {detail.findings.length === 1 ? "finding" : "findings"}
                      </Badge>
                    </div>
                    <CardDescription className="break-words text-xs font-mono">
                      Author: {detail.pr_author} · Model: {detail.model_name} ·
                      Tokens:{" "}
                      {detail.context_token_count.toLocaleString("en-US")}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="pt-4 space-y-4">
                    {ACTIVE_REVIEW_STATUSES.has(detail.status) && (
                      <div className="flex items-center gap-2 rounded-lg border border-signal-500/30 bg-signal-500/[0.06] p-3 text-xs text-signal-200">
                        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                        <span>
                          Review {humanizeStatus(detail.status).toLowerCase()}…
                          findings appear here as they are posted.
                        </span>
                      </div>
                    )}

                    {detail.status === "failed" && detail.error_message && (
                      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive font-mono">
                        Review failed: {detail.error_message}
                      </div>
                    )}

                    {detail.summary && (
                      <div className="rounded-lg border border-border bg-secondary/20 p-3 text-xs text-foreground whitespace-pre-wrap">
                        {detail.summary}
                      </div>
                    )}

                    {detail.findings.length === 0 ? (
                      <div className="py-8 text-center text-xs text-muted-foreground">
                        Zero findings reported on this pull request review.
                      </div>
                    ) : (
                      detail.findings.map((finding) => {
                        const isDismissing = dismissingFindingId === finding.id;
                        const isSubmitting = submittingFindingId === finding.id;
                        return (
                          <div
                            key={finding.id}
                            className="rounded-lg border border-border bg-secondary/20 p-3.5 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-[10px] uppercase",
                                    severityToneClass(finding.severity)
                                  )}
                                >
                                  {finding.severity}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {finding.category}
                                </Badge>
                                <span className="flex min-w-0 items-center gap-1 break-all font-mono text-xs text-muted-foreground">
                                  <FileCode2 className="h-3.5 w-3.5" />
                                  {finding.file_path}:{finding.line_number}
                                </span>
                              </div>

                              <Badge
                                variant={
                                  finding.feedback_state === "accepted"
                                    ? "succeeded"
                                    : finding.feedback_state === "dismissed"
                                      ? "cancelled"
                                      : "outline"
                                }
                                className="text-[10px]"
                              >
                                {finding.feedback_state === "none"
                                  ? "Open"
                                  : finding.feedback_state}
                              </Badge>
                            </div>

                            <div className="text-sm font-medium text-foreground">
                              {finding.title}
                            </div>
                            <p className="text-xs text-muted-foreground whitespace-pre-wrap">
                              {finding.message}
                            </p>

                            {finding.suggested_patch && (
                              <pre className="rounded-md border border-border bg-stone-950 p-2.5 text-[11px] font-mono text-signal-300 overflow-x-auto">
                                {finding.suggested_patch}
                              </pre>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  finding.feedback_state === "accepted"
                                    ? "default"
                                    : "outline"
                                }
                                disabled={isSubmitting}
                                onClick={() =>
                                  void submitFeedback(finding, "accepted")
                                }
                                className="h-7 text-xs gap-1"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Accept</span>
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  finding.feedback_state === "dismissed"
                                    ? "secondary"
                                    : "outline"
                                }
                                disabled={isSubmitting}
                                onClick={() => {
                                  if (isDismissing) {
                                    setDismissingFindingId(null);
                                  } else {
                                    setDismissingFindingId(finding.id);
                                    setDismissReason("");
                                    setRememberPreference(false);
                                  }
                                }}
                                className="h-7 text-xs gap-1"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>Dismiss</span>
                              </Button>
                            </div>

                            {isDismissing && (
                              <div className="rounded-md border border-border bg-card p-3 space-y-2.5 text-xs">
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`dismiss-reason-${finding.id}`}
                                    className="font-medium text-foreground"
                                  >
                                    Optional reason
                                  </label>
                                  <Input
                                    id={`dismiss-reason-${finding.id}`}
                                    value={dismissReason}
                                    onChange={(e) =>
                                      setDismissReason(e.target.value)
                                    }
                                    placeholder="e.g. Intentional helper convention in this service"
                                    className="text-xs"
                                  />
                                </div>
                                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground">
                                  <input
                                    type="checkbox"
                                    checked={rememberPreference}
                                    onChange={(e) =>
                                      setRememberPreference(e.target.checked)
                                    }
                                    className="h-4 w-4 rounded border-border accent-signal-500"
                                  />
                                  <span>
                                    Remember team preference across future
                                    reviews
                                  </span>
                                </label>
                                <div className="flex justify-end gap-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setDismissingFindingId(null)}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={isSubmitting}
                                    onClick={() =>
                                      void submitFeedback(
                                        finding,
                                        "dismissed",
                                        dismissReason,
                                        rememberPreference
                                      )
                                    }
                                  >
                                    Confirm Dismiss
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </CardContent>
                </>
              )}
            </Card>
          </div>
        </div>
      )}

      <Dialog open={triggerOpen} onOpenChange={setTriggerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run Full-Context PR Review</DialogTitle>
            <DialogDescription>
              Analyze a GitHub pull request with repository symbol context, rank
              findings, and post review comments to GitHub.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => void handleTriggerReview(e)}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="trigger-review-repo"
                className="text-xs font-medium text-foreground"
              >
                Repository
              </label>
              <Select
                value={triggerRepoId}
                onValueChange={(val) => setTriggerRepoId(val)}
              >
                <SelectTrigger id="trigger-review-repo" className="text-xs">
                  <SelectValue placeholder="Select a repository" />
                </SelectTrigger>
                <SelectContent>
                  {repos.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.full_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="trigger-review-pr"
                className="text-xs font-medium text-foreground"
              >
                Pull Request Number
              </label>
              <Input
                id="trigger-review-pr"
                type="number"
                min={1}
                value={triggerPrNumber}
                onChange={(e) => setTriggerPrNumber(e.target.value)}
                placeholder="1"
                className="text-xs font-mono"
              />
            </div>

            {triggerError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {triggerError}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTriggerOpen(false)}
                disabled={isTriggering}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isTriggering}>
                {isTriggering && (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                )}
                Start Review
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

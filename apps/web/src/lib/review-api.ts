import { getClientAccessToken, peekClientAccessToken } from "@/lib/auth-client";
import {
  dispatchOrgForbiddenEvent,
  extractOrgForbiddenDetail,
} from "@/lib/org-recovery";

export type RuleSeverity = "critical" | "major" | "minor" | "info";
export type RuleCategory =
  "security" | "bug" | "performance" | "architecture" | "style";

export interface ReviewRuleDto {
  id: string;
  org_id: string;
  repo_id: string | null;
  title: string;
  instruction: string;
  severity: RuleSeverity;
  category: RuleCategory;
  path_globs: string[];
  is_enabled: boolean;
  created_by: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface EffectiveReviewRuleDto {
  id: string;
  org_id: string;
  repo_id: string | null;
  scope: "org" | "repo";
  title: string;
  instruction: string;
  base_severity: RuleSeverity;
  severity: RuleSeverity;
  category: RuleCategory;
  path_globs: string[];
  base_is_enabled: boolean;
  is_enabled: boolean;
  has_override: boolean;
  override_is_enabled: boolean | null;
  override_severity: RuleSeverity | null;
  created_by: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ReviewExampleDto {
  id: string;
  org_id: string;
  repo_id: string;
  pr_number: number;
  pr_url: string;
  pr_title: string;
  classification: "good" | "bad";
  guidance_note: string;
  modified_files: string[];
  cached_diff_summary?: string | null;
  cached_token_count: number;
  cached_at?: string | null;
  created_by: string;
}

export interface LearnedPreferenceDto {
  id: string;
  org_id: string;
  repo_id: string;
  rule_id: string | null;
  pattern_key: string;
  instruction: string;
  dismiss_count: number;
  accept_count: number;
  consecutive_dismissals: number;
  status: "active" | "dampened" | "suppressed";
  last_feedback_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PRReviewFindingDto {
  id: string;
  file_path: string;
  line_number: number;
  start_line?: number | null;
  side: string;
  severity: RuleSeverity;
  category: RuleCategory;
  title: string;
  message: string;
  suggested_patch?: string | null;
  github_comment_id?: number | null;
  status: string;
  rule_id?: string | null;
  feedback_state: "none" | "accepted" | "dismissed";
}

export interface PRReviewSummaryDto {
  id: string;
  org_id: string;
  repo_id: string;
  repo_full_name?: string | null;
  pr_number: number;
  pr_title: string;
  pr_author: string;
  head_commit_sha: string;
  base_commit_sha: string;
  status: string;
  verdict?: string | null;
  summary?: string | null;
  github_review_id?: number | null;
  context_token_count: number;
  model_name: string;
  execution_duration_ms?: number | null;
  error_message?: string | null;
  findings_count?: number;
  created_at?: string | null;
}

export interface PRReviewDetailDto extends PRReviewSummaryDto {
  findings: PRReviewFindingDto[];
}

export interface FindingFeedbackResponseDto {
  finding: {
    id: string;
    rule_id: string | null;
    feedback_state: "none" | "accepted" | "dismissed";
    status: string;
  };
  learned_preference: LearnedPreferenceDto | null;
  applied: boolean;
  deduplicated: boolean;
}

export interface AnalyticsDailyPointDto {
  date: string;
  pr_review_cost_cents: number;
  autonomous_cost_cents: number;
  total_cost_cents: number;
  pr_review_p50_ms: number;
  task_p50_ms: number;
}

export interface AnalyticsTopRuleDto {
  rule_id: string;
  title: string;
  severity: RuleSeverity;
  category: RuleCategory;
  triggered_count: number;
  accepted_count: number;
  dismissed_count: number;
}

export interface AnalyticsOverviewDto {
  days: number;
  repo_id: string | null;
  kpis: {
    total_reviews: number;
    total_task_runs: number;
    turnaround_p50_ms: number | null;
    turnaround_p95_ms: number | null;
    task_turnaround_p50_ms: number | null;
    task_turnaround_p95_ms: number | null;
    total_findings: number;
    accepted_findings: number;
    dismissed_findings: number;
    acceptance_rate: number | null;
    total_cost_cents: number;
    pr_review_cost_cents: number;
    autonomous_cost_cents: number;
  };
  findings_by_severity: Record<string, number>;
  findings_by_category: Record<string, number>;
  top_rules: AnalyticsTopRuleDto[];
  daily_series: AnalyticsDailyPointDto[];
}

export function getAgentApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_AGENT_API_URL || "http://localhost:8000";
}

export async function resolveClientAuthToken(
  getToken?: () => Promise<string | null>,
  force = false
): Promise<string | null> {
  if (getToken) {
    return await getToken();
  }
  if (typeof window !== "undefined") {
    return await getClientAccessToken({ force });
  }
  return null;
}

export type AgentFetchResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string };

interface AgentFetchOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
  getToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
}

/**
 * Browser-side response cache for agent GET requests, keyed per signed-in
 * user and active organization. Pages read it to paint the last known data
 * instantly on revisit while they refetch real data in the background; any
 * write (POST, PUT, PATCH, DELETE) clears it so nothing stale outlives a change.
 */
const RESPONSE_CACHE_MAX_ENTRIES = 200;
const DEFAULT_PEEK_MAX_AGE_MS = 10 * 60 * 1000;
const responseCache = new Map<string, { data: unknown; storedAt: number }>();
const inFlightGets = new Map<string, Promise<AgentFetchResult<unknown>>>();

function decodeTokenScope(token: string | null): string | null {
  if (!token) return null;
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(normalized)) as {
      sub?: string;
      org_id?: string | null;
    };
    if (!claims.sub) return null;
    return `${claims.sub}:${claims.org_id ?? "none"}`;
  } catch {
    return null;
  }
}

function cacheKey(scope: string, baseUrl: string, path: string): string {
  return `${scope}|${baseUrl}${path}`;
}

function normalizedBaseUrl(apiBaseUrl?: string): string {
  return (apiBaseUrl || getAgentApiBaseUrl()).replace(/\/+$/, "");
}

/** Drop every cached agent response (used after writes and by tests). */
export function clearAgentResponseCache(): void {
  responseCache.clear();
}

/**
 * Return the last successful response for a GET `path` for the current user
 * and organization, or undefined. Never fetches; safe to call during render.
 */
export function peekAgentCache<T>(
  path: string,
  options: { apiBaseUrl?: string; maxAgeMs?: number } = {}
): T | undefined {
  if (typeof window === "undefined") return undefined;
  const scope = decodeTokenScope(peekClientAccessToken());
  if (!scope) return undefined;
  const entry = responseCache.get(
    cacheKey(scope, normalizedBaseUrl(options.apiBaseUrl), path)
  );
  if (!entry) return undefined;
  if (
    Date.now() - entry.storedAt >
    (options.maxAgeMs ?? DEFAULT_PEEK_MAX_AGE_MS)
  ) {
    return undefined;
  }
  return structuredClone(entry.data) as T;
}

export async function agentFetchJson<T>(
  path: string,
  options: AgentFetchOptions = {}
): Promise<AgentFetchResult<T>> {
  const method = (options.method || "GET").toUpperCase();
  const isRead = method === "GET" || method === "HEAD";
  const inBrowser = typeof window !== "undefined";

  if (!isRead || !inBrowser) {
    const result = await agentFetchJsonUncached<T>(path, options);
    if (!isRead && result.ok) {
      clearAgentResponseCache();
    }
    return result;
  }

  // Resolve the token first (cached and deduplicated) so identical reads made
  // at the same time, by several components or React's dev double effects,
  // share one network request.
  const initialToken =
    options.token !== undefined
      ? options.token
      : await resolveClientAuthToken(options.getToken, false);
  const scope = decodeTokenScope(initialToken);
  const baseUrl = normalizedBaseUrl(options.apiBaseUrl);
  const key = scope ? cacheKey(scope, baseUrl, path) : null;

  if (key) {
    const pending = inFlightGets.get(key);
    if (pending) {
      return (await pending) as AgentFetchResult<T>;
    }
  }

  const request = agentFetchJsonUncached<T>(path, options, initialToken).then(
    (result) => {
      if (key && result.ok) {
        if (responseCache.size >= RESPONSE_CACHE_MAX_ENTRIES) {
          const oldest = responseCache.keys().next().value;
          if (oldest !== undefined) responseCache.delete(oldest);
        }
        responseCache.delete(key);
        responseCache.set(key, { data: result.data, storedAt: Date.now() });
      }
      return result;
    }
  );

  if (!key) {
    return await request;
  }
  inFlightGets.set(key, request as Promise<AgentFetchResult<unknown>>);
  try {
    return await request;
  } finally {
    if (inFlightGets.get(key) === request) {
      inFlightGets.delete(key);
    }
  }
}

async function agentFetchJsonUncached<T>(
  path: string,
  options: AgentFetchOptions,
  resolvedToken?: string | null
): Promise<AgentFetchResult<T>> {
  const baseUrl = normalizedBaseUrl(options.apiBaseUrl);
  const execute = async (bearerToken: string | null) => {
    const headers: Record<string, string> = {};
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    return await fetch(`${baseUrl}${path}`, {
      ...(options.method ? { method: options.method } : {}),
      credentials: "include",
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  };

  let tokenToUse =
    options.token !== undefined
      ? options.token
      : resolvedToken !== undefined
        ? resolvedToken
        : await resolveClientAuthToken(options.getToken, false);

  let res = await execute(tokenToUse);

  if (res.status === 401 && options.token === undefined) {
    const refreshedToken = await resolveClientAuthToken(options.getToken, true);
    if (refreshedToken && refreshedToken !== tokenToUse) {
      tokenToUse = refreshedToken;
      res = await execute(tokenToUse);
    }
  }

  if (res.status === 204) {
    return { ok: true, status: 204, data: undefined as T };
  }

  const raw = await res.json().catch(() => null);
  if (res.status === 403) {
    const detail = extractOrgForbiddenDetail(raw);
    if (detail) {
      dispatchOrgForbiddenEvent(detail);
    }
    const msg =
      (raw as { detail?: { message?: string } | string } | null)?.detail &&
      typeof (raw as { detail?: { message?: string } | string }).detail ===
        "object"
        ? ((raw as { detail?: { message?: string } }).detail?.message ??
          "Access denied.")
        : typeof (raw as { detail?: string } | null)?.detail === "string"
          ? (raw as { detail: string }).detail
          : "Access denied.";
    return { ok: false, status: 403, message: msg };
  }

  if (!res.ok) {
    const detail = (raw as { detail?: unknown } | null)?.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail) && detail.length > 0
          ? String((detail[0] as { msg?: string })?.msg ?? "Validation failed.")
          : `Request failed (${res.status}).`;
    return { ok: false, status: res.status, message };
  }

  return { ok: true, status: res.status, data: raw as T };
}

export function severityToneClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
    case "major":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "minor":
      return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    default:
      return "border-stone-700 bg-stone-800/80 text-stone-300";
  }
}

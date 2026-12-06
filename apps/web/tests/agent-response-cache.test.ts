import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentFetchJson,
  clearAgentResponseCache,
  peekAgentCache,
} from "../src/lib/review-api";
import { clearClientAccessTokenCache } from "../src/lib/auth-client";

/** An unsigned JWT-shaped token; only its payload is read client side. */
function fakeToken(sub: string, orgId: string): string {
  const b64 = (value: object) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64({ sub, org_id: orgId })}.sig`;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

let currentToken = fakeToken("user-1", "org-a");
let calls: Array<{ method: string; url: string }> = [];
let respond: (url: string, method: string) => Response;

beforeEach(() => {
  currentToken = fakeToken("user-1", "org-a");
  calls = [];
  respond = (url) => json({ url, items: [1, 2, 3] });
  clearAgentResponseCache();
  clearClientAccessTokenCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/auth/token")) {
        return json({
          access_token: currentToken,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        });
      }
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      // Yield so concurrent callers overlap like real network requests.
      await new Promise((r) => setTimeout(r, 5));
      return respond(url, method);
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("agentFetchJson response cache", () => {
  it("shares one network request between identical concurrent reads", async () => {
    const [a, b] = await Promise.all([
      agentFetchJson<{ items: number[] }>("/api/v1/tasks?limit=5"),
      agentFetchJson<{ items: number[] }>("/api/v1/tasks?limit=5"),
    ]);

    expect(calls).toHaveLength(1);
    expect(a.ok && a.data.items).toEqual([1, 2, 3]);
    expect(b.ok && b.data.items).toEqual([1, 2, 3]);
  });

  it("still refetches sequential reads so data is always fresh", async () => {
    await agentFetchJson("/api/v1/tasks?limit=5");
    await agentFetchJson("/api/v1/tasks?limit=5");
    expect(calls).toHaveLength(2);
  });

  it("lets a revisit paint the last response instantly", async () => {
    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeUndefined();
    await agentFetchJson("/api/v1/tasks?limit=5");

    const cached = peekAgentCache<{ items: number[] }>("/api/v1/tasks?limit=5");
    expect(cached?.items).toEqual([1, 2, 3]);

    // Callers get a copy, so mutating it cannot corrupt the cache.
    cached!.items.push(99);
    expect(
      peekAgentCache<{ items: number[] }>("/api/v1/tasks?limit=5")?.items
    ).toEqual([1, 2, 3]);
  });

  it("keeps each organization's data separate", async () => {
    await agentFetchJson("/api/v1/tasks?limit=5");
    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeDefined();

    // Switch organization: a new token carries a different org_id.
    currentToken = fakeToken("user-1", "org-b");
    clearClientAccessTokenCache();
    await agentFetchJson("/api/v1/repositories"); // loads the new token

    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeUndefined();
  });

  it("drops every cached response after a successful write", async () => {
    await agentFetchJson("/api/v1/tasks?limit=5");
    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeDefined();

    await agentFetchJson("/api/v1/tasks", { method: "POST", body: {} });

    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeUndefined();
  });

  it("never caches a failed response", async () => {
    respond = () => json({ detail: "boom" }, 500);
    const res = await agentFetchJson("/api/v1/tasks?limit=5");

    expect(res.ok).toBe(false);
    expect(peekAgentCache("/api/v1/tasks?limit=5")).toBeUndefined();
  });
});

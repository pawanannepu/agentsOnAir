import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearClientAccessTokenCache } from "../src/lib/auth-client";
import {
  agentFetchJson,
  getAgentApiBaseUrl,
  resolveClientAuthToken,
  severityToneClass,
} from "../src/lib/review-api";
import { ORG_FORBIDDEN_EVENT } from "../src/lib/org-recovery";

describe("review-api client helpers (covers: AC-4)", () => {
  const originalEnv = process.env.NEXT_PUBLIC_AGENT_API_URL;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearClientAccessTokenCache();
    delete process.env.NEXT_PUBLIC_AGENT_API_URL;
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.NEXT_PUBLIC_AGENT_API_URL;
    } else {
      process.env.NEXT_PUBLIC_AGENT_API_URL = originalEnv;
    }
    vi.unstubAllGlobals();
  });

  it("uses NEXT_PUBLIC_AGENT_API_URL when configured and defaults to localhost:8000", () => {
    expect(getAgentApiBaseUrl()).toBe("http://localhost:8000");
    process.env.NEXT_PUBLIC_AGENT_API_URL = "https://agent.example.com";
    expect(getAgentApiBaseUrl()).toBe("https://agent.example.com");
  });

  it("resolves auth token from explicit getter or /api/auth/token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            access_token: "bff-token-1",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200 }
        )
      )
    );

    await expect(resolveClientAuthToken()).resolves.toBe("bff-token-1");

    const explicitGetter = vi.fn().mockResolvedValue("explicit-tok");
    await expect(resolveClientAuthToken(explicitGetter)).resolves.toBe(
      "explicit-tok"
    );
  });

  it("retries once via /api/auth/token?force=1 on HTTP 401", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === "/api/auth/token") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                access_token: "stale-jwt",
                expires_at: new Date(Date.now() + 300_000).toISOString(),
              }),
              { status: 200 }
            )
          );
        }
        if (url === "/api/auth/token?force=1") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                access_token: "fresh-jwt",
                expires_at: new Date(Date.now() + 300_000).toISOString(),
              }),
              { status: 200 }
            )
          );
        }
        const authHeader = (init?.headers as Record<string, string>)
          ?.Authorization;
        if (authHeader === "Bearer stale-jwt") {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: "Expired" }), { status: 401 })
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), { status: 200 })
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    const res = await agentFetchJson<{ ok: boolean }>(
      "/api/v1/analytics/overview"
    );
    expect(res).toEqual({ ok: true, status: 200, data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/token?force=1",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("sends JSON body with Authorization header and returns parsed data on 200", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ id: "rule-1" }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await agentFetchJson<{ id: string }>(
      "/api/v1/organizations/review-rules",
      {
        method: "POST",
        body: { title: "Check SQL" },
        token: "jwt-123",
      }
    );

    expect(res).toEqual({ ok: true, status: 200, data: { id: "rule-1" } });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/v1/organizations/review-rules",
      {
        method: "POST",
        credentials: "include",
        headers: {
          Authorization: "Bearer jwt-123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Check SQL" }),
      }
    );
  });

  it("returns ok with undefined data on 204 No Content", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    );

    const res = await agentFetchJson<void>(
      "/api/v1/organizations/review-rules/1",
      {
        method: "DELETE",
        token: "jwt-123",
      }
    );

    expect(res).toEqual({ ok: true, status: 204, data: undefined });
  });

  it("dispatches org-forbidden event and extracts message on 403", async () => {
    const listener = vi.fn();
    window.addEventListener(ORG_FORBIDDEN_EVENT, listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: { code: "org_inactive", message: "Org suspended" },
          }),
          { status: 403 }
        )
      )
    );

    const res = await agentFetchJson("/api/v1/analytics/overview", {
      token: "jwt-123",
    });

    expect(res).toEqual({
      ok: false,
      status: 403,
      message: "Org suspended",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent;
    expect(event.detail).toEqual({
      code: "org_inactive",
      message: "Org suspended",
    });
    window.removeEventListener(ORG_FORBIDDEN_EVENT, listener);
  });

  it("parses string, array validation, and non-JSON error responses on failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ detail: "Rule not found" }), {
            status: 404,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: [{ msg: "path_globs must be non-empty" }],
            }),
            { status: 422 }
          )
        )
        .mockResolvedValueOnce(new Response("Gateway error", { status: 502 }))
    );

    expect(await agentFetchJson("/a", { token: "t" })).toEqual({
      ok: false,
      status: 404,
      message: "Rule not found",
    });
    expect(await agentFetchJson("/b", { token: "t" })).toEqual({
      ok: false,
      status: 422,
      message: "path_globs must be non-empty",
    });
    expect(await agentFetchJson("/c", { token: "t" })).toEqual({
      ok: false,
      status: 502,
      message: "Request failed (502).",
    });
  });

  it("maps severity values to expected tone classes", () => {
    expect(severityToneClass("critical")).toContain("rose");
    expect(severityToneClass("major")).toContain("amber");
    expect(severityToneClass("minor")).toContain("sky");
    expect(severityToneClass("info")).toContain("stone");
  });
});

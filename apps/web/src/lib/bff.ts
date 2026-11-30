import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  setAuthCookies,
  verifyAccessToken,
  type AccessTokenClaims,
} from "@/lib/auth";

export function getAgentServerUrl(): string {
  return (process.env.AGENT_API_URL || "http://localhost:8000").replace(
    /\/+$/,
    ""
  );
}

export function getAppBaseUrl(req?: Request): string {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (req) {
    try {
      return new URL(req.url).origin;
    } catch {
      // ignore
    }
  }
  return "http://localhost:3000";
}

export function validateSameOrigin(req: Request): boolean {
  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(getAppBaseUrl(req)).origin);
  } catch {
    // ignore
  }
  try {
    allowedOrigins.add(new URL(req.url).origin);
  } catch {
    // ignore
  }
  const host = req.headers.get("host");
  if (host) {
    allowedOrigins.add(`http://${host}`);
    allowedOrigins.add(`https://${host}`);
  }

  const origin = req.headers.get("origin");
  if (origin) {
    return allowedOrigins.has(origin);
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      return allowedOrigins.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

export function invalidOriginResponse(): NextResponse {
  return NextResponse.json(
    {
      detail: {
        code: "invalid_origin",
        message: "Cross-origin state mutation blocked",
      },
    },
    { status: 403 }
  );
}

export interface RefreshedSessionResult {
  ok: true;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
  activeOrgId: string | null;
  orgRole: "org:admin" | "org:member" | null;
}

export async function refreshWithAgent(
  refreshToken: string
): Promise<RefreshedSessionResult | { ok: false; status: number }> {
  const res = await fetch(`${getAgentServerUrl()}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: "no-store",
  });
  if (!res.ok) {
    return { ok: false, status: res.status };
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string | null;
    expires_at: string;
    active_org_id?: string | null;
    org_role?: "org:admin" | "org:member" | null;
  };
  return {
    ok: true,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: data.expires_at,
    activeOrgId: data.active_org_id ?? null,
    orgRole: data.org_role ?? null,
  };
}

export async function resolveBffSession(options?: {
  forceRefresh?: boolean;
}): Promise<{
  accessToken: string;
  expiresAt?: string;
  refreshed?: RefreshedSessionResult;
  claims: AccessTokenClaims;
} | null> {
  const cookieStore = await cookies();
  const accessCookie = cookieStore.get(ACCESS_COOKIE)?.value;
  const refreshCookie = cookieStore.get(REFRESH_COOKIE)?.value;

  if (!options?.forceRefresh && accessCookie) {
    const claims = await verifyAccessToken(accessCookie);
    if (claims && claims.exp * 1000 - Date.now() > 30_000) {
      return {
        accessToken: accessCookie,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
        claims,
      };
    }
  }

  if (!refreshCookie) {
    return null;
  }

  const refreshed = await refreshWithAgent(refreshCookie);
  if (!refreshed.ok) {
    return null;
  }
  const claims = await verifyAccessToken(refreshed.accessToken);
  if (!claims) {
    return null;
  }
  return {
    accessToken: refreshed.accessToken,
    expiresAt: refreshed.expiresAt,
    refreshed,
    claims,
  };
}

export function attachRefreshedCookiesIfNeeded(
  res: NextResponse,
  resolved: { refreshed?: RefreshedSessionResult },
  req?: Request
): void {
  if (resolved.refreshed) {
    setAuthCookies(
      res,
      {
        accessToken: resolved.refreshed.accessToken,
        expiresAt: resolved.refreshed.expiresAt,
        refreshToken: resolved.refreshed.refreshToken,
      },
      req
    );
  }
}

export function unauthorizedAndClearResponse(req?: Request): NextResponse {
  const res = NextResponse.json(
    { detail: { code: "unauthorized", message: "Authentication required" } },
    { status: 401 }
  );
  clearAuthCookies(res, req);
  return res;
}

export async function proxyAuthenticatedBff(
  req: Request,
  upstreamPath: string,
  options?: {
    method?: string;
    body?: unknown;
    skipOriginCheck?: boolean;
  }
): Promise<NextResponse> {
  const method = options?.method ?? req.method;
  if (
    !options?.skipOriginCheck &&
    (method === "POST" || method === "PATCH" || method === "DELETE")
  ) {
    if (!validateSameOrigin(req)) {
      return invalidOriginResponse();
    }
  }

  const resolved = await resolveBffSession();
  if (!resolved) {
    return unauthorizedAndClearResponse(req);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${resolved.accessToken}`,
    "X-Forwarded-For": req.headers.get("x-forwarded-for") || "",
  };
  let bodyStr: string | undefined;
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyStr = JSON.stringify(options.body);
  } else if (method === "POST" || method === "PATCH") {
    const text = await req.text();
    if (text) {
      headers["Content-Type"] = "application/json";
      bodyStr = text;
    }
  }

  const upstream = await fetch(`${getAgentServerUrl()}${upstreamPath}`, {
    method,
    headers,
    body: bodyStr,
    cache: "no-store",
  });

  const data = (await upstream.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const res = NextResponse.json(data ?? {}, { status: upstream.status });
  attachRefreshedCookiesIfNeeded(res, resolved, req);

  if (
    upstream.ok &&
    data &&
    typeof data.access_token === "string" &&
    data.access_token.length > 0
  ) {
    setAuthCookies(
      res,
      {
        accessToken: data.access_token,
        expiresAt:
          typeof data.expires_at === "string" ? data.expires_at : undefined,
      },
      req
    );
  }

  return res;
}

import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  getAuthSecret,
  setAuthCookies,
  shouldUseSecureCookies,
  validateRedirectUrl,
  verifyOAuthStateCookie,
} from "@/lib/auth";
import { getAgentServerUrl, getAppBaseUrl, resolveBffSession } from "@/lib/bff";

function clearOAuthState(res: NextResponse, req: Request): void {
  res.cookies.set(OAUTH_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookies(req),
    maxAge: 0,
  });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider } = await context.params;
  const cookieStore = await cookies();
  const rawStateCookie = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  const oauthState = verifyOAuthStateCookie(rawStateCookie);

  const errorRedirect = (code: string, fallback = "/sign-in") => {
    const target = oauthState?.mode === "link" ? "/settings" : fallback;
    const url = new URL(target, req.url);
    url.searchParams.set("error", code);
    const res = NextResponse.redirect(url, { status: 307 });
    clearOAuthState(res, req);
    return res;
  };

  if (!oauthState || oauthState.provider !== provider) {
    return errorRedirect("oauth_state_invalid");
  }

  const incomingError = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (incomingError || !code || state !== oauthState.state) {
    return errorRedirect("oauth_denied");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Internal-Auth": getAuthSecret(),
    "X-Forwarded-For": req.headers.get("x-forwarded-for") || "",
    "User-Agent": req.headers.get("user-agent") || "",
  };

  if (oauthState.mode === "link") {
    const resolved = await resolveBffSession();
    if (!resolved) {
      return errorRedirect("unauthorized");
    }
    headers.Authorization = `Bearer ${resolved.accessToken}`;
  }

  const callbackUri = `${getAppBaseUrl(req)}/api/auth/oauth/${provider}/callback`;
  const upstream = await fetch(
    `${getAgentServerUrl()}/api/v1/auth/oauth/${provider}/callback`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        code,
        code_verifier: oauthState.codeVerifier,
        redirect_uri: callbackUri,
        mode: oauthState.mode,
        invite_token: oauthState.inviteToken ?? null,
      }),
      cache: "no-store",
    }
  );

  const data = (await upstream.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;

  if (!upstream.ok || !data) {
    const detail = data?.detail as { code?: string } | undefined;
    return errorRedirect(detail?.code || "oauth_failed");
  }

  let destination = validateRedirectUrl(oauthState.redirectUrl, "/tasks");
  if (oauthState.mode === "login" && !data.active_org) {
    destination = "/onboarding/organization";
  }

  const res = NextResponse.redirect(new URL(destination, req.url), {
    status: 307,
  });
  clearOAuthState(res, req);
  setAuthCookies(
    res,
    {
      accessToken: String(data.access_token),
      expiresAt: String(data.expires_at),
      refreshToken:
        typeof data.refresh_token === "string" && data.refresh_token.length > 0
          ? data.refresh_token
          : null,
    },
    req
  );
  return res;
}

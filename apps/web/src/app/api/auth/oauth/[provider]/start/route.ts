import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  shouldUseSecureCookies,
  signOAuthStateCookie,
  validateRedirectUrl,
} from "@/lib/auth";
import { getAgentServerUrl, getAppBaseUrl, resolveBffSession } from "@/lib/bff";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider } = await context.params;
  if (provider !== "github" && provider !== "google") {
    return NextResponse.redirect(
      new URL("/sign-in?error=oauth_unsupported", req.url),
      { status: 307 }
    );
  }

  const mode =
    req.nextUrl.searchParams.get("mode") === "link" ? "link" : "login";
  const inviteToken =
    req.nextUrl.searchParams.get("invite_token")?.trim() || undefined;
  const redirectUrl = validateRedirectUrl(
    req.nextUrl.searchParams.get("redirect_url"),
    mode === "link" ? "/settings" : "/tasks"
  );

  const headers: Record<string, string> = {};
  if (mode === "link") {
    const resolved = await resolveBffSession();
    if (!resolved) {
      return NextResponse.redirect(new URL("/sign-in", req.url), {
        status: 307,
      });
    }
    headers.Authorization = `Bearer ${resolved.accessToken}`;
  }

  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const state = randomBytes(24).toString("base64url");

  const baseUrl = getAppBaseUrl(req);
  const callbackUri = `${baseUrl}/api/auth/oauth/${provider}/callback`;

  const authUrlParams = new URLSearchParams({
    redirect_uri: callbackUri,
    state,
    code_challenge: codeChallenge,
    mode,
  });

  const upstream = await fetch(
    `${getAgentServerUrl()}/api/v1/auth/oauth/${provider}/authorize?${authUrlParams.toString()}`,
    { method: "GET", headers, cache: "no-store" }
  );
  if (!upstream.ok) {
    return NextResponse.redirect(
      new URL("/sign-in?error=oauth_unavailable", req.url),
      { status: 307 }
    );
  }

  const data = (await upstream.json()) as { authorize_url: string };
  const signedCookie = signOAuthStateCookie({
    state,
    codeVerifier,
    provider,
    mode,
    inviteToken,
    redirectUrl,
    exp: Math.floor(Date.now() / 1000) + 10 * 60,
  });

  const res = NextResponse.redirect(data.authorize_url, { status: 307 });
  res.cookies.set(OAUTH_STATE_COOKIE, signedCookie, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookies(req),
    maxAge: 10 * 60,
  });
  return res;
}

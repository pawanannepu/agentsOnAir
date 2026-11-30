import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  setAuthCookies,
  validateRedirectUrl,
} from "@/lib/auth";
import {
  invalidOriginResponse,
  refreshWithAgent,
  validateSameOrigin,
} from "@/lib/bff";

export async function GET(req: NextRequest) {
  const redirectTarget = validateRedirectUrl(
    req.nextUrl.searchParams.get("redirect_url"),
    "/tasks"
  );
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;

  const signInRedirect = () => {
    const signInUrl = req.nextUrl.clone();
    signInUrl.pathname = "/sign-in";
    signInUrl.search = "";
    if (redirectTarget && redirectTarget !== "/") {
      signInUrl.searchParams.set("redirect_url", redirectTarget);
    }
    const res = NextResponse.redirect(signInUrl, { status: 307 });
    clearAuthCookies(res, req);
    return res;
  };

  if (!refreshToken) {
    return signInRedirect();
  }

  const refreshed = await refreshWithAgent(refreshToken);
  if (!refreshed.ok) {
    return signInRedirect();
  }

  let destination = redirectTarget;
  if (
    !refreshed.activeOrgId &&
    !destination.startsWith("/onboarding/organization") &&
    !destination.startsWith("/invite/")
  ) {
    destination = "/onboarding/organization";
  }

  const destUrl = new URL(destination, req.url);
  const res = NextResponse.redirect(destUrl, { status: 307 });
  setAuthCookies(
    res,
    {
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
      refreshToken: refreshed.refreshToken,
    },
    req
  );
  return res;
}

export async function POST(req: Request) {
  if (!validateSameOrigin(req)) {
    return invalidOriginResponse();
  }

  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) {
    const res = NextResponse.json(
      { detail: { code: "unauthorized", message: "Missing refresh session" } },
      { status: 401 }
    );
    clearAuthCookies(res, req);
    return res;
  }

  const refreshed = await refreshWithAgent(refreshToken);
  if (!refreshed.ok) {
    const res = NextResponse.json(
      { detail: { code: "unauthorized", message: "Invalid refresh session" } },
      { status: 401 }
    );
    clearAuthCookies(res, req);
    return res;
  }

  const res = NextResponse.json({
    access_token: refreshed.accessToken,
    expires_at: refreshed.expiresAt,
    active_org_id: refreshed.activeOrgId,
    org_role: refreshed.orgRole,
  });
  setAuthCookies(
    res,
    {
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
      refreshToken: refreshed.refreshToken,
    },
    req
  );
  return res;
}

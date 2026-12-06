import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  isAuthServerConfigured,
  isProductionEnv,
  validateRedirectUrl,
  verifyAccessToken,
} from "@/lib/auth";

/** Internal route of the public landing page, rewritten from "/". */
const LANDING_PATH = "/landing";

function isPublicAuthPage(pathname: string): boolean {
  return (
    pathname === "/sign-in" ||
    pathname.startsWith("/sign-in/") ||
    pathname === "/sign-up" ||
    pathname.startsWith("/sign-up/")
  );
}

function isPublicRoute(pathname: string): boolean {
  return (
    pathname === "/api/health" ||
    pathname.startsWith("/api/auth/") ||
    isPublicAuthPage(pathname) ||
    pathname === "/forgot-password" ||
    pathname.startsWith("/forgot-password/") ||
    pathname === "/reset-password" ||
    pathname.startsWith("/reset-password/") ||
    pathname === "/verify-email" ||
    pathname.startsWith("/verify-email/") ||
    pathname === "/invite" ||
    pathname.startsWith("/invite/")
  );
}

function isOnboardingRoute(pathname: string): boolean {
  return (
    pathname === "/onboarding/organization" ||
    pathname.startsWith("/onboarding/organization/")
  );
}

export default async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (pathname === "/api/health") {
    return NextResponse.next();
  }

  if (isProductionEnv() && !isAuthServerConfigured()) {
    return NextResponse.json(
      {
        code: "auth_not_configured",
        error:
          "AUTH_JWT_PUBLIC_KEY and AUTH_SECRET must be configured in production.",
      },
      { status: 500 }
    );
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const accessCookie = req.cookies.get(ACCESS_COOKIE)?.value;
  const refreshCookie = req.cookies.get(REFRESH_COOKIE)?.value;
  const claims = await verifyAccessToken(accessCookie);

  if (isPublicAuthPage(pathname)) {
    if (claims) {
      const dest = req.nextUrl.clone();
      dest.search = "";
      if (claims.orgId) {
        const redirectTarget = validateRedirectUrl(
          req.nextUrl.searchParams.get("redirect_url"),
          "/tasks"
        );
        const parsed = new URL(redirectTarget, req.url);
        dest.pathname = parsed.pathname;
        dest.search = parsed.search;
      } else {
        dest.pathname = "/onboarding/organization";
      }
      return NextResponse.redirect(dest, { status: 307 });
    }
    return NextResponse.next();
  }

  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  // The landing page lives at an internal path and is only ever served at "/".
  if (pathname === LANDING_PATH || pathname.startsWith(`${LANDING_PATH}/`)) {
    const home = req.nextUrl.clone();
    home.pathname = "/";
    home.search = "";
    return NextResponse.redirect(home, { status: 307 });
  }

  // Signed-out visitors at "/" see the public landing page; the URL stays "/".
  // A visitor holding a refresh cookie is still bounced through refresh below.
  if (pathname === "/" && !claims && !refreshCookie) {
    const landing = req.nextUrl.clone();
    landing.pathname = LANDING_PATH;
    return NextResponse.rewrite(landing);
  }

  const target = `${pathname}${search}`;

  if (!claims) {
    if (refreshCookie) {
      const refreshUrl = req.nextUrl.clone();
      refreshUrl.pathname = "/api/auth/refresh";
      refreshUrl.search = "";
      refreshUrl.searchParams.set(
        "redirect_url",
        validateRedirectUrl(target, "/tasks")
      );
      return NextResponse.redirect(refreshUrl, { status: 307 });
    }

    const signInUrl = req.nextUrl.clone();
    signInUrl.pathname = "/sign-in";
    signInUrl.search = "";
    if (target && target !== "/") {
      signInUrl.searchParams.set(
        "redirect_url",
        validateRedirectUrl(target, "/tasks")
      );
    }
    return NextResponse.redirect(signInUrl, { status: 307 });
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-aoa-pathname", target || "/");

  if (isOnboardingRoute(pathname)) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  if (!claims.orgId) {
    const onboardingUrl = req.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding/organization";
    onboardingUrl.search = "";
    return NextResponse.redirect(onboardingUrl, { status: 307 });
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  assertAuthConfiguredForRequest,
  validateRedirectUrl,
  verifyAccessToken,
  type AccessTokenClaims,
} from "@/lib/auth";
import { getAgentServerUrl } from "@/lib/bff";

export interface ConsoleOrgSession {
  userId: string;
  sessionId: string;
  orgId: string;
  orgRole: "org:admin" | "org:member";
  email: string;
  username: string;
  isAdmin: boolean;
}

export interface SidebarUserSummary {
  id: string;
  email: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
  email_verified_at?: string | null;
  has_password?: boolean;
}

export interface SidebarOrgSummary {
  id: string;
  name: string;
  slug: string;
  role: "org:admin" | "org:member";
}

export interface ConsoleSidebarContext {
  user: SidebarUserSummary | null;
  activeOrg: SidebarOrgSummary | null;
  orgs: SidebarOrgSummary[];
}

export async function getServerAccessClaims(): Promise<{
  claims: AccessTokenClaims | null;
  hasRefreshCookie: boolean;
  accessToken: string | null;
}> {
  const cookieStore = await cookies();
  assertAuthConfiguredForRequest();
  const accessToken = cookieStore.get(ACCESS_COOKIE)?.value ?? null;
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value ?? null;
  const claims = await verifyAccessToken(accessToken);
  return {
    claims,
    hasRefreshCookie: Boolean(refreshToken),
    accessToken,
  };
}

/**
 * Enforce an authenticated self-hosted session and active organization inside
 * Server Components (wrapped in <Suspense> or paired with loading.tsx).
 */
export async function requireConsoleOrg(): Promise<ConsoleOrgSession> {
  const { claims, hasRefreshCookie } = await getServerAccessClaims();

  if (!claims) {
    if (hasRefreshCookie) {
      const hdrs = await headers();
      const target = validateRedirectUrl(hdrs.get("x-aoa-pathname"), "/tasks");
      redirect(`/api/auth/refresh?redirect_url=${encodeURIComponent(target)}`);
    }
    redirect("/sign-in");
  }

  if (!claims.orgId) {
    redirect("/onboarding/organization");
  }

  const orgRole = claims.orgRole || "org:member";
  return {
    userId: claims.userId,
    sessionId: claims.sessionId,
    orgId: claims.orgId,
    orgRole,
    email: claims.email || "",
    username: claims.username || "",
    isAdmin: orgRole === "org:admin",
  };
}

/**
 * Build a provisional sidebar context from the verified access token alone,
 * with no network call, so the console can render before the full profile
 * (display name, organization names) streams in.
 */
export function seedConsoleSidebarContext(
  claims: AccessTokenClaims | null
): ConsoleSidebarContext {
  if (!claims) {
    return { user: null, activeOrg: null, orgs: [] };
  }
  return {
    user: {
      id: claims.userId,
      email: claims.email || "",
      username: claims.username || "",
    },
    activeOrg: claims.orgId
      ? {
          id: claims.orgId,
          name: "",
          slug: "",
          role: claims.orgRole || "org:member",
        }
      : null,
    orgs: [],
  };
}

/**
 * Load user, active organization, and org list for the console sidebar inside
 * a <Suspense> boundary. Returns empty context when unauthenticated or unreachable.
 */
export async function loadConsoleSidebarContext(): Promise<ConsoleSidebarContext> {
  const { claims, accessToken } = await getServerAccessClaims();
  if (!claims || !accessToken) {
    return { user: null, activeOrg: null, orgs: [] };
  }

  try {
    const res = await fetch(
      `${getAgentServerUrl()}/api/v1/auth/me?include_security=false`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      }
    );
    if (!res.ok) {
      return { user: null, activeOrg: null, orgs: [] };
    }
    const data = (await res.json()) as {
      user?: SidebarUserSummary | null;
      active_org?: SidebarOrgSummary | null;
      orgs?: SidebarOrgSummary[];
    };
    return {
      user: data.user ?? null,
      activeOrg: data.active_org ?? null,
      orgs: Array.isArray(data.orgs) ? data.orgs : [],
    };
  } catch {
    return { user: null, activeOrg: null, orgs: [] };
  }
}

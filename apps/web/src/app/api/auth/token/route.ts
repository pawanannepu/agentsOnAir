import { NextResponse, type NextRequest } from "next/server";
import {
  attachRefreshedCookiesIfNeeded,
  resolveBffSession,
  unauthorizedAndClearResponse,
} from "@/lib/bff";

export async function GET(req: NextRequest) {
  const forceRefresh = req.nextUrl.searchParams.get("force") === "1";
  const resolved = await resolveBffSession({ forceRefresh });
  if (!resolved) {
    return unauthorizedAndClearResponse(req);
  }

  const res = NextResponse.json({
    access_token: resolved.accessToken,
    expires_at:
      resolved.expiresAt ?? new Date(resolved.claims.exp * 1000).toISOString(),
  });
  attachRefreshedCookiesIfNeeded(res, resolved, req);
  return res;
}

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ACCESS_COOKIE, REFRESH_COOKIE, clearAuthCookies } from "@/lib/auth";
import {
  getAgentServerUrl,
  invalidOriginResponse,
  validateSameOrigin,
} from "@/lib/bff";

export async function POST(req: Request) {
  if (!validateSameOrigin(req)) {
    return invalidOriginResponse();
  }

  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  const accessToken = cookieStore.get(ACCESS_COOKIE)?.value;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  try {
    await fetch(`${getAgentServerUrl()}/api/v1/auth/logout`, {
      method: "POST",
      headers,
      body: JSON.stringify({ refresh_token: refreshToken ?? null }),
      cache: "no-store",
    });
  } catch {
    // Still clear browser cookies even if upstream fails
  }

  const res = NextResponse.json({ status: "logged_out" });
  clearAuthCookies(res, req);
  return res;
}

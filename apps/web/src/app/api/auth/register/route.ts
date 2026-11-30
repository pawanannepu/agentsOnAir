import { NextResponse } from "next/server";
import { setAuthCookies } from "@/lib/auth";
import {
  getAgentServerUrl,
  invalidOriginResponse,
  validateSameOrigin,
} from "@/lib/bff";

export async function POST(req: Request) {
  if (!validateSameOrigin(req)) {
    return invalidOriginResponse();
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { detail: { code: "invalid_json", message: "Invalid JSON payload" } },
      { status: 400 }
    );
  }

  const upstream = await fetch(`${getAgentServerUrl()}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": req.headers.get("x-forwarded-for") || "",
      "User-Agent": req.headers.get("user-agent") || "",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const data = (await upstream.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!upstream.ok || !data) {
    return NextResponse.json(
      data ?? {
        detail: { code: "register_failed", message: "Registration failed" },
      },
      { status: upstream.status || 500 }
    );
  }

  const res = NextResponse.json({
    access_token: data.access_token,
    expires_at: data.expires_at,
    user: data.user,
    active_org: data.active_org,
    orgs: data.orgs,
  });

  setAuthCookies(
    res,
    {
      accessToken: String(data.access_token),
      expiresAt: String(data.expires_at),
      refreshToken: String(data.refresh_token),
    },
    req
  );
  return res;
}

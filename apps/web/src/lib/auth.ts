import { createHmac, timingSafeEqual } from "node:crypto";
import { importSPKI, jwtVerify } from "jose";
import type { NextResponse } from "next/server";

export const ACCESS_COOKIE = "aoa_access";
export const REFRESH_COOKIE = "aoa_refresh";
export const OAUTH_STATE_COOKIE = "aoa_oauth_state";

export class AuthConfigurationError extends Error {
  readonly statusCode = 500;

  constructor(
    message = "Self-hosted authentication keys are missing in production."
  ) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
  orgId: string | null;
  orgRole: "org:admin" | "org:member" | null;
  email: string | null;
  username: string | null;
  exp: number;
}

export interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  provider: "github" | "google";
  mode: "login" | "link";
  inviteToken?: string;
  redirectUrl?: string;
  exp: number;
}

type Ed25519Key = Awaited<ReturnType<typeof importSPKI>>;
let cachedPublicKeyPem: string | null = null;
let cachedPublicKey: Ed25519Key | null = null;

export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) {
    return secret;
  }
  if (isProductionEnv()) {
    throw new AuthConfigurationError(
      "AUTH_SECRET must be configured when NODE_ENV=production."
    );
  }
  return "dev-insecure-auth-secret-change-in-production";
}

export function isAuthServerConfigured(): boolean {
  if (!isProductionEnv()) {
    return true;
  }
  return Boolean(
    process.env.AUTH_JWT_PUBLIC_KEY?.trim() && process.env.AUTH_SECRET?.trim()
  );
}

export function assertAuthConfiguredForRequest(): void {
  if (!isAuthServerConfigured()) {
    throw new AuthConfigurationError(
      "AUTH_JWT_PUBLIC_KEY and AUTH_SECRET must be configured in production."
    );
  }
}

async function getEd25519PublicKey(): Promise<Ed25519Key | null> {
  const rawPem = process.env.AUTH_JWT_PUBLIC_KEY?.trim();
  if (!rawPem) {
    return null;
  }
  const normalizedPem = rawPem.replace(/\\n/g, "\n");
  if (cachedPublicKey && cachedPublicKeyPem === normalizedPem) {
    return cachedPublicKey;
  }
  const key = await importSPKI(normalizedPem, "EdDSA");
  cachedPublicKeyPem = normalizedPem;
  cachedPublicKey = key;
  return key;
}

export async function verifyAccessToken(
  token: string | undefined | null
): Promise<AccessTokenClaims | null> {
  if (!token) {
    return null;
  }
  assertAuthConfiguredForRequest();

  try {
    const publicKey = await getEd25519PublicKey();
    let payload: Record<string, unknown>;

    if (publicKey) {
      const verified = await jwtVerify(token, publicKey, {
        algorithms: ["EdDSA"],
      });
      payload = verified.payload as Record<string, unknown>;
    } else if (isProductionEnv()) {
      throw new AuthConfigurationError(
        "AUTH_JWT_PUBLIC_KEY must be configured in production."
      );
    } else {
      const secretKey = await globalThis.crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(getAuthSecret()),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"]
      );
      const verified = await jwtVerify(token, secretKey, {
        algorithms: ["HS256"],
      });
      payload = verified.payload as Record<string, unknown>;
    }

    const userId = typeof payload.sub === "string" ? payload.sub : "";
    const sessionId =
      typeof payload.session_id === "string" ? payload.session_id : "";
    const exp = typeof payload.exp === "number" ? payload.exp : 0;
    if (!userId || !sessionId || !exp) {
      return null;
    }

    const orgId =
      typeof payload.org_id === "string" && payload.org_id.length > 0
        ? payload.org_id
        : null;
    const rawRole = payload.org_role;
    const orgRole =
      rawRole === "org:admin" || rawRole === "org:member" ? rawRole : null;

    return {
      userId,
      sessionId,
      orgId,
      orgRole,
      email: typeof payload.email === "string" ? payload.email : null,
      username: typeof payload.username === "string" ? payload.username : null,
      exp,
    };
  } catch (err) {
    if (err instanceof AuthConfigurationError) {
      throw err;
    }
    return null;
  }
}

export function validateRedirectUrl(
  raw: string | null | undefined,
  fallback = "/tasks"
): string {
  if (!raw) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\")
  ) {
    return fallback;
  }
  const beforeSlash = trimmed.split("/", 2)[1] ?? "";
  if (beforeSlash.includes(":")) {
    return fallback;
  }
  return trimmed;
}

export function shouldUseSecureCookies(req?: Request): boolean {
  if (isProductionEnv()) {
    return true;
  }
  const appBase = process.env.APP_BASE_URL?.trim() || "";
  if (appBase.startsWith("https://")) {
    return true;
  }
  if (req) {
    try {
      return new URL(req.url).protocol === "https:";
    } catch {
      return false;
    }
  }
  return false;
}

export function setAuthCookies(
  res: NextResponse,
  tokens: {
    accessToken: string;
    expiresAt?: string;
    refreshToken?: string | null;
  },
  req?: Request
): void {
  const secure = shouldUseSecureCookies(req);
  let accessMaxAge = 15 * 60;
  if (tokens.expiresAt) {
    const delta = Math.floor(
      (new Date(tokens.expiresAt).getTime() - Date.now()) / 1000
    );
    if (Number.isFinite(delta) && delta > 0) {
      accessMaxAge = delta;
    }
  }

  res.cookies.set(ACCESS_COOKIE, tokens.accessToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: accessMaxAge,
  });

  if (tokens.refreshToken) {
    res.cookies.set(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure,
      maxAge: 7 * 24 * 60 * 60,
    });
  }
}

export function clearAuthCookies(res: NextResponse, req?: Request): void {
  const secure = shouldUseSecureCookies(req);
  res.cookies.set(ACCESS_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
  res.cookies.set(REFRESH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
}

export function signOAuthStateCookie(payload: OAuthStatePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyOAuthStateCookie(
  raw: string | undefined | null
): OAuthStatePayload | null {
  if (!raw || !raw.includes(".")) {
    return null;
  }
  const [encoded, sig] = raw.split(".", 2);
  if (!encoded || !sig) {
    return null;
  }
  const expectedSig = createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(sig, "utf-8");
  const expectedBuf = Buffer.from(expectedSig, "utf-8");
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    ) as OAuthStatePayload;
    if (!parsed.exp || parsed.exp * 1000 <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

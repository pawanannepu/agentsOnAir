"use client";

interface TokenCacheEntry {
  token: string;
  expiresAtMs: number;
}

let cachedEntry: TokenCacheEntry | null = null;
let inFlightPromise: Promise<string | null> | null = null;

/**
 * Synchronously return the cached access token if it is still valid, without
 * fetching. Lets render code key per-user caches before any await happens.
 */
export function peekClientAccessToken(): string | null {
  if (cachedEntry && cachedEntry.expiresAtMs > Date.now()) {
    return cachedEntry.token;
  }
  return null;
}

export function clearClientAccessTokenCache(): void {
  cachedEntry = null;
  inFlightPromise = null;
}

/**
 * Fetch a short-lived access JWT from the Next.js BFF `/api/auth/token`.
 * Deduplicates concurrent callers and forces a refresh when `force` is true.
 */
export async function getClientAccessToken(options?: {
  force?: boolean;
}): Promise<string | null> {
  const force = Boolean(options?.force);

  if (!force && cachedEntry && cachedEntry.expiresAtMs - Date.now() > 30_000) {
    return cachedEntry.token;
  }

  if (inFlightPromise && !force) {
    return await inFlightPromise;
  }

  const run = async (): Promise<string | null> => {
    try {
      const url = force ? "/api/auth/token?force=1" : "/api/auth/token";
      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        cachedEntry = null;
        return null;
      }
      const data = (await res.json()) as {
        access_token?: string;
        expires_at?: string;
      };
      if (!data.access_token) {
        cachedEntry = null;
        return null;
      }
      const expiresAtMs = data.expires_at
        ? new Date(data.expires_at).getTime()
        : Date.now() + 14 * 60 * 1000;
      cachedEntry = { token: data.access_token, expiresAtMs };
      return data.access_token;
    } catch {
      return null;
    } finally {
      inFlightPromise = null;
    }
  };

  inFlightPromise = run();
  return await inFlightPromise;
}

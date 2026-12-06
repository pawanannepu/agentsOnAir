"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { getAgentApiBaseUrl } from "@/lib/review-api";

export interface AuthProvidersConfig {
  allow_signup: boolean;
  github_enabled: boolean;
  google_enabled: boolean;
}

export function useAuthProviders(enabled = true): {
  providers: AuthProvidersConfig;
  loading: boolean;
} {
  const [providers, setProviders] = React.useState<AuthProvidersConfig>({
    allow_signup: true,
    github_enabled: false,
    google_enabled: false,
  });
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    if (!enabled || loaded) {
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(
          `${getAgentApiBaseUrl()}/api/v1/auth/providers`,
          { cache: "no-store" }
        );
        if (res.ok && active) {
          const data = (await res.json()) as AuthProvidersConfig;
          setProviders({
            allow_signup: Boolean(data.allow_signup),
            github_enabled: Boolean(data.github_enabled),
            google_enabled: Boolean(data.google_enabled),
          });
        }
      } catch {
        // Keep defaults if agent API is temporarily unreachable
      } finally {
        if (active) setLoaded(true);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [enabled, loaded]);

  return { providers, loading: enabled && !loaded };
}

export function extractAuthErrorMessage(
  raw: unknown,
  fallback = "Request failed. Please check your details and try again."
): { code: string | null; message: string } {
  if (!raw || typeof raw !== "object") {
    return { code: null, message: fallback };
  }
  const detail = (raw as { detail?: unknown }).detail;
  if (typeof detail === "string") {
    return { code: null, message: detail };
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: string } | undefined;
    return { code: null, message: first?.msg || fallback };
  }
  if (detail && typeof detail === "object") {
    const obj = detail as { code?: unknown; message?: unknown };
    return {
      code: typeof obj.code === "string" ? obj.code : null,
      message: typeof obj.message === "string" ? obj.message : fallback,
    };
  }
  return { code: null, message: fallback };
}

export function mapAuthErrorCodeToMessage(code: string | null): string | null {
  switch (code) {
    case "oauth_account_link_required":
      return "An unverified password account already uses this email. Sign in with your password and verify your email first, then link this provider from Profile & Security.";
    case "oauth_email_unverified":
      return "Your OAuth provider did not return a verified email address. Verify your email with the provider or sign in with password.";
    case "oauth_already_linked":
      return "This external account is already linked to another user.";
    case "signup_disabled":
      return "Public sign up is disabled on this server. Request an organization invitation link from an administrator.";
    case "oauth_denied":
    case "oauth_state_invalid":
      return "OAuth authorization was cancelled or expired. Please try again.";
    case "oauth_unavailable":
      return "This OAuth provider is not configured on this server.";
    default:
      return null;
  }
}

export function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2.17c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.2 1.77 1.2 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.77.11 3.06.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.07.78 2.15v3.19c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function OAuthButtons({
  providers,
  inviteToken,
  redirectUrl,
}: {
  providers: AuthProvidersConfig;
  inviteToken?: string | null;
  redirectUrl?: string | null;
}) {
  if (!providers.github_enabled && !providers.google_enabled) {
    return null;
  }

  const buildStartHref = (provider: "github" | "google") => {
    const params = new URLSearchParams({ mode: "login" });
    if (inviteToken) params.set("invite_token", inviteToken);
    if (redirectUrl) params.set("redirect_url", redirectUrl);
    return `/api/auth/oauth/${provider}/start?${params.toString()}`;
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2.5">
        {providers.github_enabled && (
          <Button
            asChild
            variant="outline"
            className="w-full h-11 justify-center gap-2.5 bg-stone-900/70 border-border hover:bg-accent/70"
          >
            <a href={buildStartHref("github")}>
              <GitHubMark className="h-4 w-4" />
              <span>Continue with GitHub</span>
            </a>
          </Button>
        )}
        {providers.google_enabled && (
          <Button
            asChild
            variant="outline"
            className="w-full h-11 justify-center gap-2.5 bg-stone-900/70 border-border hover:bg-accent/70"
          >
            <a href={buildStartHref("google")}>
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="currentColor"
              >
                <path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5c-.2 1.2-1 2.3-2 3v2.5h3.2c1.9-1.7 3.1-4.3 3.1-7.3z" />
                <path d="M12 22c2.7 0 5-.9 6.7-2.4l-3.2-2.5c-.9.6-2.1 1-3.5 1-2.7 0-5-1.8-5.8-4.3H2.9v2.6C4.6 19.8 8 22 12 22z" />
                <path d="M6.2 13.8c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.6H2.9C2.3 8.9 2 10.4 2 12s.3 3.1.9 4.4l3.3-2.6z" />
                <path d="M12 5.9c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8 2 4.6 4.2 2.9 7.6l3.3 2.6c.8-2.5 3.1-4.3 5.8-4.3z" />
              </svg>
              <span>Continue with Google</span>
            </a>
          </Button>
        )}
      </div>

      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-border" />
        <span className="mx-3 shrink text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
          or with credentials
        </span>
        <div className="flex-grow border-t border-border" />
      </div>
    </div>
  );
}

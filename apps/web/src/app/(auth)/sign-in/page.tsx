"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Loader2, Lock } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  OAuthButtons,
  extractAuthErrorMessage,
  mapAuthErrorCodeToMessage,
  useAuthProviders,
} from "@/components/auth/auth-providers-bar";
import { clearClientAccessTokenCache } from "@/lib/auth-client";

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get("redirect_url") || "/tasks";
  const queryError = searchParams.get("error");

  const { providers } = useAuthProviders();
  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const visibleError = errorMsg ?? mapAuthErrorCodeToMessage(queryError);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!identifier.trim() || !password) {
      setErrorMsg("Enter your email or username and password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        active_org?: { id: string } | null;
      } | null;

      if (!res.ok) {
        const parsed = extractAuthErrorMessage(
          data,
          "Invalid email, username, or password."
        );
        setErrorMsg(parsed.message);
        return;
      }

      clearClientAccessTokenCache();
      if (!data?.active_org) {
        router.push("/onboarding/organization");
      } else {
        const safeTarget =
          redirectUrl.startsWith("/") && !redirectUrl.startsWith("//")
            ? redirectUrl
            : "/tasks";
        router.push(safeTarget);
      }
      router.refresh();
    } catch {
      setErrorMsg("Unable to reach the authentication service.");
    } finally {
      setSubmitting(false);
    }
  };

  const signUpHref =
    redirectUrl && redirectUrl !== "/tasks"
      ? `/sign-up?redirect_url=${encodeURIComponent(redirectUrl)}`
      : "/sign-up";

  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <div className="eyebrow inline-flex items-center gap-2 text-signal-400">
          <Lock className="h-3 w-3" aria-hidden="true" />
          <span>Self Hosted Access</span>
        </div>
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Sign in to agentsOnAir
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Access your organization workspaces, autonomous tasks, and code
          reviews.
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader className="pb-4">
          <CardTitle className="text-base">Workspace Sign In</CardTitle>
          <CardDescription>
            Use your username or email and password, or a configured OAuth
            provider.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {visibleError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
            >
              <AlertCircle
                className="h-4 w-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{visibleError}</span>
            </div>
          )}

          <OAuthButtons providers={providers} redirectUrl={redirectUrl} />

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="signin-identifier"
                className="block text-xs font-medium text-foreground"
              >
                Email or username
              </label>
              <Input
                id="signin-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                placeholder="you@company.com or developer_01"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                className="h-11"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="signin-password"
                  className="block text-xs font-medium text-foreground"
                >
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs text-signal-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="signin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-11"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="w-full h-11 gap-2"
            >
              {submitting ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <span>Sign in</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
          </form>
        </CardContent>

        {providers.allow_signup && (
          <CardFooter className="border-t border-border/60 pt-4 justify-center text-xs text-muted-foreground">
            <span>New to this server?</span>
            <Link
              href={signUpHref}
              className="ml-1.5 font-medium text-signal-400 hover:underline"
            >
              Create an account
            </Link>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}

export default function SignInPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-96 w-full rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <SignInForm />
    </React.Suspense>
  );
}

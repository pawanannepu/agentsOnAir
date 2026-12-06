"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  ShieldAlert,
  UserPlus,
} from "lucide-react";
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

const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;

function SignUpForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get("invite_token")?.trim() || null;
  const prefillEmail = searchParams.get("email")?.trim() || "";
  const redirectUrl = searchParams.get("redirect_url") || "/tasks";
  const queryError = searchParams.get("error");

  const { providers, loading: providersLoading } = useAuthProviders();
  const [email, setEmail] = React.useState(prefillEmail);
  const [username, setUsername] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(() =>
    mapAuthErrorCodeToMessage(queryError)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const normalizedUsername = username.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(normalizedUsername)) {
      setErrorMsg(
        "Username must be 3 to 32 lowercase letters, numbers, or underscores."
      );
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setErrorMsg("Password must be between 8 and 128 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          username: normalizedUsername,
          display_name: displayName.trim() || null,
          password,
          invite_token: inviteToken,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        active_org?: { id: string } | null;
      } | null;

      if (!res.ok) {
        const parsed = extractAuthErrorMessage(
          data,
          "Unable to create account. Check your inputs and try again."
        );
        setErrorMsg(mapAuthErrorCodeToMessage(parsed.code) ?? parsed.message);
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

  if (!providersLoading && !providers.allow_signup && !inviteToken) {
    return (
      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-amber-300">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>Invite-Only Registration</span>
          </CardTitle>
          <CardDescription>
            Public account registration is disabled on this self hosted server.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground space-y-4">
          <p>
            Ask an organization administrator to generate an invitation link for
            your email address, or sign in with an existing account.
          </p>
          <Button asChild className="w-full h-11">
            <Link href="/sign-in">Back to Sign In</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <div className="eyebrow inline-flex items-center gap-2 text-signal-400">
          <UserPlus className="h-3 w-3" aria-hidden="true" />
          <span>{inviteToken ? "Invitation Signup" : "Create Account"}</span>
        </div>
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Create your agentsOnAir account
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          {inviteToken
            ? "Complete registration to accept your organization invitation."
            : "Set up your local engineering workspace in under a minute."}
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader className="pb-4">
          <CardTitle className="text-base">Account Details</CardTitle>
          <CardDescription>
            Choose a unique handle and strong password (8 to 128 characters).
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
            >
              <AlertCircle
                className="h-4 w-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{errorMsg}</span>
            </div>
          )}

          <OAuthButtons
            providers={providers}
            inviteToken={inviteToken}
            redirectUrl={redirectUrl}
          />

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="signup-email"
                className="block text-xs font-medium text-foreground"
              >
                Work email
              </label>
              <Input
                id="signup-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="h-11"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="signup-username"
                  className="block text-xs font-medium text-foreground"
                >
                  Username
                </label>
                <Input
                  id="signup-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  placeholder="dev_alex"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  className="h-11 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="signup-display-name"
                  className="block text-xs font-medium text-foreground"
                >
                  Display name{" "}
                  <span className="text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="signup-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Rivera"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="signup-password"
                className="block text-xs font-medium text-foreground"
              >
                Password
              </label>
              <Input
                id="signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                maxLength={128}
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
                  <span>Creating account...</span>
                </>
              ) : (
                <>
                  <span>Create account</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
          </form>
        </CardContent>

        <CardFooter className="border-t border-border/60 pt-4 justify-center text-xs text-muted-foreground">
          <span>Already have an account?</span>
          <Link
            href="/sign-in"
            className="ml-1.5 font-medium text-signal-400 hover:underline"
          >
            Sign in
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}

export default function SignUpPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-96 w-full rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <SignUpForm />
    </React.Suspense>
  );
}

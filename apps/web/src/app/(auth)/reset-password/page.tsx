"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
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
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import { getAgentApiBaseUrl } from "@/lib/review-api";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";

  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!token) {
      setErrorMsg("Reset token is missing from the URL.");
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      setErrorMsg("Password must be between 8 and 128 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `${getAgentApiBaseUrl()}/api/v1/auth/reset-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, new_password: newPassword }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setErrorMsg(
          extractAuthErrorMessage(
            data,
            "Invalid or expired password reset link."
          ).message
        );
        return;
      }
      setDone(true);
    } catch {
      setErrorMsg("Unable to reach the authentication service.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Choose a new password
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Resetting your password immediately revokes all active sessions.
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-signal-400" aria-hidden="true" />
            <span>Set New Password</span>
          </CardTitle>
          <CardDescription>
            Enter a new password between 8 and 128 characters.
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

          {done ? (
            <div className="space-y-4">
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-lg border border-signal-500/40 bg-signal-500/10 p-4 text-xs text-signal-300"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  Your password has been reset and all existing sessions have
                  been revoked.
                </span>
              </div>
              <Button asChild className="w-full h-11">
                <Link href="/sign-in">Sign in with your new password</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="reset-new-password"
                  className="block text-xs font-medium text-foreground"
                >
                  New password
                </label>
                <Input
                  id="reset-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={128}
                  className="h-11"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-confirm-password"
                  className="block text-xs font-medium text-foreground"
                >
                  Confirm new password
                </label>
                <Input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={128}
                  className="h-11"
                />
              </div>

              <Button
                type="submit"
                disabled={submitting || !token}
                className="w-full h-11 gap-2"
              >
                {submitting && (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>Reset password</span>
              </Button>
            </form>
          )}
        </CardContent>

        <CardFooter className="border-t border-border/60 pt-4 justify-center text-xs text-muted-foreground">
          <Link href="/sign-in" className="text-signal-400 hover:underline">
            Back to sign in
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-72 w-full rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <ResetPasswordForm />
    </React.Suspense>
  );
}

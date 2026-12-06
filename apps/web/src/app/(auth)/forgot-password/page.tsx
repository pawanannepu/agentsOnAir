"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, Mail } from "lucide-react";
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

export default function ForgotPasswordPage() {
  const [email, setEmail] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [submitted, setSubmitted] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim()) {
      setErrorMsg("Enter your email address.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `${getAgentApiBaseUrl()}/api/v1/auth/forgot-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setErrorMsg(extractAuthErrorMessage(data).message);
        return;
      }
      setSubmitted(true);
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
          Reset your password
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Enter your email address and we will send a 1 hour reset link if an
          account exists.
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Mail className="h-4 w-4 text-signal-400" aria-hidden="true" />
            <span>Password Recovery</span>
          </CardTitle>
          <CardDescription>
            When SMTP is not configured, reset links are printed in the agent
            server logs.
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

          {submitted ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-signal-500/40 bg-signal-500/10 p-4 text-xs text-signal-300"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                If an account matches <strong>{email}</strong>, a password reset
                link has been dispatched.
              </span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-medium text-foreground"
                >
                  Email address
                </label>
                <Input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="h-11"
                />
              </div>

              <Button
                type="submit"
                disabled={submitting}
                className="w-full h-11 gap-2"
              >
                {submitting && (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>Send reset link</span>
              </Button>
            </form>
          )}
        </CardContent>

        <CardFooter className="border-t border-border/60 pt-4 justify-center text-xs text-muted-foreground">
          <Link href="/sign-in" className="text-signal-400 hover:underline">
            Return to sign in
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}

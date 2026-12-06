"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, MailCheck } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import { getAgentApiBaseUrl } from "@/lib/review-api";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";

  const [status, setStatus] = React.useState<"loading" | "verified" | "error">(
    token ? "loading" : "error"
  );
  const [errorMsg, setErrorMsg] = React.useState<string | null>(
    token ? null : "Verification token is missing from the link."
  );

  React.useEffect(() => {
    if (!token) return;
    let active = true;
    const verify = async () => {
      try {
        const res = await fetch(
          `${getAgentApiBaseUrl()}/api/v1/auth/verify-email`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          }
        );
        if (!active) return;
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setStatus("error");
          setErrorMsg(
            extractAuthErrorMessage(
              data,
              "This verification link is invalid or has expired."
            ).message
          );
          return;
        }
        setStatus("verified");
      } catch {
        if (active) {
          setStatus("error");
          setErrorMsg("Unable to verify email right now.");
        }
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Email Verification
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Confirming ownership of your email address.
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <MailCheck className="h-4 w-4 text-signal-400" aria-hidden="true" />
            <span>Verify Email Address</span>
          </CardTitle>
          <CardDescription>
            Verified email addresses allow OAuth auto-linking and organization
            invitations.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {status === "loading" && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 p-4 text-xs text-muted-foreground"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Verifying your email address...</span>
            </div>
          )}

          {status === "verified" && (
            <div className="space-y-4">
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-lg border border-signal-500/40 bg-signal-500/10 p-4 text-xs text-signal-300"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>Your email address has been verified.</span>
              </div>
              <Button asChild className="w-full h-11">
                <Link href="/tasks">Continue to Console</Link>
              </Button>
            </div>
          )}

          {status === "error" && (
            <div className="space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-rose-300"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{errorMsg}</span>
              </div>
              <Button asChild variant="outline" className="w-full h-11">
                <Link href="/sign-in">Back to Sign In</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 w-full rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <VerifyEmailContent />
    </React.Suspense>
  );
}

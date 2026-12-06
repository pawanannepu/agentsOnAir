"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  Check,
  Loader2,
  LogOut,
  ShieldAlert,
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
import { Badge } from "@/components/ui/badge";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import { clearClientAccessTokenCache } from "@/lib/auth-client";

export interface InvitePreviewData {
  org_name: string;
  org_slug: string;
  email: string;
  role: "org:admin" | "org:member";
  expires_at: string;
  status: "pending" | "accepted" | "revoked" | "expired";
}

export function InviteAcceptClient({
  token,
  preview,
  signedInEmail,
  signedInUsername,
}: {
  token: string;
  preview: InvitePreviewData | null;
  signedInEmail: string | null;
  signedInUsername: string | null;
}) {
  const router = useRouter();
  const [accepting, setAccepting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  if (!preview) {
    return (
      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-rose-300">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>Invitation Not Found</span>
          </CardTitle>
          <CardDescription>
            This invitation link is invalid or the organization was removed.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild variant="outline" className="w-full h-11">
            <Link href="/sign-in">Go to Sign In</Link>
          </Button>
        </CardFooter>
      </Card>
    );
  }

  const isPending = preview.status === "pending";
  const emailMatches =
    Boolean(signedInEmail) &&
    signedInEmail?.toLowerCase() === preview.email.toLowerCase();

  const handleAccept = async () => {
    setErrorMsg(null);
    setAccepting(true);
    try {
      const res = await fetch(
        `/api/auth/invitations/${encodeURIComponent(token)}/accept`,
        { method: "POST" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(
          extractAuthErrorMessage(data, "Could not accept invitation.").message
        );
        return;
      }
      clearClientAccessTokenCache();
      router.push("/tasks");
      router.refresh();
    } catch {
      setErrorMsg("Unable to reach the authentication service.");
    } finally {
      setAccepting(false);
    }
  };

  const handleSwitchAccount = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    clearClientAccessTokenCache();
    router.push(
      `/sign-in?redirect_url=${encodeURIComponent(`/invite/${token}`)}`
    );
    router.refresh();
  };

  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Organization Invitation
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Join <strong>{preview.org_name}</strong> on agentsOnAir.
        </p>
      </div>

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2 truncate">
              <Building2
                className="h-4 w-4 text-signal-400 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{preview.org_name}</span>
            </span>
            <Badge variant="outline" className="font-mono text-[11px] shrink-0">
              {preview.role}
            </Badge>
          </CardTitle>
          <CardDescription>
            Invited recipient: <strong>{preview.email}</strong>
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

          {!isPending ? (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300"
            >
              This invitation is currently <strong>{preview.status}</strong> and
              can no longer be accepted.
            </div>
          ) : signedInEmail ? (
            <div className="space-y-3">
              {!emailMatches ? (
                <div className="space-y-3">
                  <div
                    role="alert"
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300"
                  >
                    You are signed in as{" "}
                    <strong>
                      @{signedInUsername} ({signedInEmail})
                    </strong>
                    , but this invitation is for{" "}
                    <strong>{preview.email}</strong>.
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleSwitchAccount}
                    className="w-full h-11 gap-2"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Sign out and switch account</span>
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  disabled={accepting}
                  onClick={handleAccept}
                  className="w-full h-11 gap-2"
                >
                  {accepting ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Accept invitation as @{signedInUsername}</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <Button asChild className="w-full h-11">
                <Link
                  href={`/sign-up?invite_token=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email)}`}
                >
                  Create account to accept
                </Link>
              </Button>
              <Button asChild variant="outline" className="w-full h-11">
                <Link
                  href={`/sign-in?redirect_url=${encodeURIComponent(`/invite/${token}`)}`}
                >
                  Sign in with existing account
                </Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

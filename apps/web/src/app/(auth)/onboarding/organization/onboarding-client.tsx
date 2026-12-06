"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  Check,
  Loader2,
  LogOut,
  Mail,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import { clearClientAccessTokenCache } from "@/lib/auth-client";

export interface PendingInviteItem {
  id: string;
  org_id: string;
  org_name: string;
  org_slug: string;
  email: string;
  role: "org:admin" | "org:member";
  expires_at: string;
}

export function OnboardingOrganizationClient({
  userEmail,
  pendingInvites,
}: {
  userEmail: string;
  pendingInvites: PendingInviteItem[];
}) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [acceptingId, setAcceptingId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanedName = name.trim();
    if (cleanedName.length < 2 || cleanedName.length > 80) {
      setErrorMsg("Organization name must be between 2 and 80 characters.");
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("/api/auth/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanedName,
          slug: slug.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(
          extractAuthErrorMessage(data, "Could not create organization.")
            .message
        );
        return;
      }

      clearClientAccessTokenCache();
      router.push("/tasks");
      router.refresh();
    } catch {
      setErrorMsg("Unable to reach the server.");
    } finally {
      setCreating(false);
    }
  };

  const handleAcceptInvite = async (invitationId: string) => {
    setErrorMsg(null);
    setAcceptingId(invitationId);
    try {
      const res = await fetch(
        `/api/auth/invitations/pending/${encodeURIComponent(invitationId)}/accept`,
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
      setErrorMsg("Unable to reach the server.");
    } finally {
      setAcceptingId(null);
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    clearClientAccessTokenCache();
    router.push("/sign-in");
    router.refresh();
  };

  return (
    <div className="space-y-4 w-full">
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {pendingInvites.length > 0 && (
        <Card className="w-full border-signal-500/30 bg-card shadow-xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Mail className="h-4 w-4 text-signal-400" aria-hidden="true" />
              <span>Pending Invitations</span>
            </CardTitle>
            <CardDescription>
              Join an existing workspace invited for{" "}
              <strong>{userEmail}</strong>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-stone-900/60 p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground truncate">
                      {inv.org_name}
                    </span>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {inv.role}
                    </Badge>
                  </div>
                  <p className="text-[11px] font-mono text-muted-foreground truncate">
                    /{inv.org_slug}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={acceptingId === inv.id}
                  onClick={() => handleAcceptInvite(inv.id)}
                  className="shrink-0 gap-1.5"
                >
                  {acceptingId === inv.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Join</span>
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="w-full border-border bg-card/85 shadow-[0_30px_70px_-30px_oklch(0%_0_0/0.9),inset_0_1px_0_oklch(100%_0_0/0.04)]">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2 className="h-4 w-4 text-signal-400" aria-hidden="true" />
            <span>Create Organization</span>
          </CardTitle>
          <CardDescription>
            You will become the initial administrator (<code>org:admin</code>)
            of this workspace.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="onboarding-org-name"
                className="block text-xs font-medium text-foreground"
              >
                Organization name
              </label>
              <Input
                id="onboarding-org-name"
                type="text"
                placeholder="Acme Engineering"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={80}
                className="h-11"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="onboarding-org-slug"
                className="block text-xs font-medium text-foreground"
              >
                Workspace slug{" "}
                <span className="text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="onboarding-org-slug"
                type="text"
                placeholder="acme-engineering"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="h-11 font-mono text-xs"
              />
            </div>

            <Button
              type="submit"
              disabled={creating}
              className="w-full h-11 gap-2"
            >
              {creating && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>Create workspace</span>
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="flex justify-center">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleSignOut}
          className="text-xs text-muted-foreground gap-1.5"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign out ({userEmail})</span>
        </Button>
      </div>
    </div>
  );
}

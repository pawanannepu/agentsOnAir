"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  MonitorSmartphone,
  Trash2,
  User,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import { clearClientAccessTokenCache } from "@/lib/auth-client";
import {
  GitHubMark,
  extractAuthErrorMessage,
  useAuthProviders,
} from "@/components/auth/auth-providers-bar";
import type { SidebarUserSummary } from "@/lib/auth-server";

interface LinkedOAuthDto {
  provider: "github" | "google";
  provider_email?: string | null;
  created_at?: string | null;
}

interface UserSessionDto {
  id: string;
  active_org_id?: string | null;
  user_agent?: string | null;
  ip_address?: string | null;
  last_seen_at: string;
  created_at?: string | null;
  is_current: boolean;
}

interface AuthMePayload {
  user: SidebarUserSummary;
  oauth_accounts: LinkedOAuthDto[];
  sessions: UserSessionDto[];
}

export interface ProfileSecurityModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialUser: SidebarUserSummary | null;
  onUserUpdated?: (user: SidebarUserSummary) => void;
}

export function ProfileSecurityModal({
  open,
  onOpenChange,
  initialUser,
  onUserUpdated,
}: ProfileSecurityModalProps) {
  const router = useRouter();
  const { providers } = useAuthProviders(open);

  const [loading, setLoading] = React.useState(false);
  const [me, setMe] = React.useState<AuthMePayload | null>(
    initialUser ? { user: initialUser, oauth_accounts: [], sessions: [] } : null
  );

  const [displayName, setDisplayName] = React.useState(
    initialUser?.display_name ?? ""
  );
  const [username, setUsername] = React.useState(initialUser?.username ?? "");
  const [savingProfile, setSavingProfile] = React.useState(false);

  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [savingPassword, setSavingPassword] = React.useState(false);
  const [resendingVerify, setResendingVerify] = React.useState(false);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [unlinkingProvider, setUnlinkingProvider] = React.useState<
    string | null
  >(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const loadMe = React.useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as AuthMePayload;
      setMe(data);
      setDisplayName(data.user.display_name ?? "");
      setUsername(data.user.username);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok || !active) return;
        const data = (await res.json()) as AuthMePayload;
        if (!active) return;
        setMe(data);
        setDisplayName(data.user.display_name ?? "");
        setUsername(data.user.username);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [open]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingProfile(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: displayName.trim() || null,
          username: username.trim().toLowerCase(),
        }),
      });
      const data = (await res.json().catch(() => null)) as AuthMePayload | null;
      if (!res.ok || !data) {
        setErrorMsg(
          extractAuthErrorMessage(data, "Failed to update profile.").message
        );
        return;
      }
      clearClientAccessTokenCache();
      setMe(data);
      onUserUpdated?.(data.user);
      toast.success("Profile updated");
      router.refresh();
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (newPassword.length < 8 || newPassword.length > 128) {
      setErrorMsg("New password must be 8 to 128 characters.");
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: me?.user.has_password ? currentPassword : null,
          new_password: newPassword,
        }),
      });
      const data = (await res.json().catch(() => null)) as AuthMePayload | null;
      if (!res.ok || !data) {
        setErrorMsg(
          extractAuthErrorMessage(data, "Failed to update password.").message
        );
        return;
      }
      setMe(data);
      setCurrentPassword("");
      setNewPassword("");
      onUserUpdated?.(data.user);
      toast.success("Password updated and other sessions revoked");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg(null);
    setResendingVerify(true);
    try {
      const result = await agentFetchJson<{ status: string }>(
        "/api/v1/auth/resend-verification",
        { method: "POST" }
      );
      if (!result.ok) {
        setErrorMsg(result.message);
        return;
      }
      toast.success("Verification link sent");
    } finally {
      setResendingVerify(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      const result = await agentFetchJson<{ status: string }>(
        `/api/v1/auth/me/sessions/${sessionId}`,
        { method: "DELETE" }
      );
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success("Session revoked");
      await loadMe();
    } finally {
      setRevokingId(null);
    }
  };

  const handleUnlinkOAuth = async (provider: "github" | "google") => {
    setUnlinkingProvider(provider);
    try {
      const result = await agentFetchJson<{ status: string }>(
        `/api/v1/auth/me/oauth/${provider}`,
        { method: "DELETE" }
      );
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(`Unlinked ${provider}`);
      await loadMe();
    } finally {
      setUnlinkingProvider(null);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    clearClientAccessTokenCache();
    onOpenChange(false);
    router.push("/sign-in");
    router.refresh();
  };

  const linkedProviders = new Set(
    (me?.oauth_accounts ?? []).map((a) => a.provider)
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <User className="h-4 w-4 text-signal-400" aria-hidden="true" />
            <span>Profile & Security</span>
          </DialogTitle>
          <DialogDescription>
            Manage your username, password, active sessions, and connected OAuth
            accounts.
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
          >
            <AlertCircle
              className="h-4 w-4 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{errorMsg}</span>
          </div>
        )}

        <Tabs defaultValue="general" className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4">
            <TabsTrigger value="general">Profile</TabsTrigger>
            <TabsTrigger value="password">Password</TabsTrigger>
            <TabsTrigger value="sessions">Sessions</TabsTrigger>
            <TabsTrigger value="accounts">Accounts</TabsTrigger>
          </TabsList>

          <TabsContent value="general" className="space-y-4 pt-3">
            <div className="flex items-center justify-between rounded-lg border border-border bg-stone-900/50 p-3 text-xs">
              <div>
                <div className="font-medium text-foreground">
                  {me?.user.email || initialUser?.email}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  {me?.user.email_verified_at ? (
                    <span className="inline-flex items-center gap-1 text-signal-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Email verified
                    </span>
                  ) : (
                    <span>Email not yet verified</span>
                  )}
                </div>
              </div>
              {!me?.user.email_verified_at && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={resendingVerify}
                  onClick={handleResendVerification}
                >
                  {resendingVerify ? "Sending..." : "Verify email"}
                </Button>
              )}
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-display-name"
                  className="block text-xs font-medium text-foreground"
                >
                  Display name
                </label>
                <Input
                  id="profile-display-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-username"
                  className="block text-xs font-medium text-foreground"
                >
                  Username
                </label>
                <Input
                  id="profile-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="font-mono text-xs"
                  required
                />
              </div>
              <div className="flex items-center justify-between pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleLogout}
                  className="text-rose-300 hover:text-rose-200 gap-1.5"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </Button>
                <Button type="submit" size="sm" disabled={savingProfile}>
                  {savingProfile && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Save profile
                </Button>
              </div>
            </form>
          </TabsContent>

          <TabsContent value="password" className="space-y-4 pt-3">
            <form onSubmit={handleUpdatePassword} className="space-y-3">
              {me?.user.has_password ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-current-password"
                    className="block text-xs font-medium text-foreground"
                  >
                    Current password
                  </label>
                  <Input
                    id="profile-current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground rounded-lg border border-border bg-stone-900/50 p-3">
                  Your account uses OAuth sign in. Set an initial password below
                  to also sign in with your username or email.
                </p>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-new-password"
                  className="block text-xs font-medium text-foreground"
                >
                  {me?.user.has_password ? "New password" : "Set password"}
                </label>
                <Input
                  id="profile-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  required
                />
              </div>

              <div className="flex justify-end pt-1">
                <Button type="submit" size="sm" disabled={savingPassword}>
                  <KeyRound className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  {savingPassword ? "Saving..." : "Update password"}
                </Button>
              </div>
            </form>
          </TabsContent>

          <TabsContent value="sessions" className="space-y-3 pt-3">
            {loading && (me?.sessions.length ?? 0) === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                Loading active sessions...
              </div>
            ) : (
              <div className="max-h-64 overflow-auto space-y-2">
                {(me?.sessions ?? []).map((sess) => (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-stone-900/50 p-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <MonitorSmartphone
                          className="h-3.5 w-3.5 text-muted-foreground shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-foreground">
                          {sess.user_agent || "Browser session"}
                        </span>
                        {sess.is_current && (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-signal-500/40 text-signal-400"
                          >
                            Current
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        IP: {sess.ip_address || "unknown"} · Last seen{" "}
                        {new Date(sess.last_seen_at).toLocaleString("en-US", {
                          timeZone: "UTC",
                        })}{" "}
                        UTC
                      </div>
                    </div>
                    {!sess.is_current && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={revokingId === sess.id}
                        onClick={() => handleRevokeSession(sess.id)}
                        aria-label="Revoke session"
                        className="text-rose-300 hover:text-rose-200 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="accounts" className="space-y-3 pt-3">
            {(["github", "google"] as const).map((provider) => {
              const linked = me?.oauth_accounts.find(
                (a) => a.provider === provider
              );
              const configured =
                provider === "github"
                  ? providers.github_enabled
                  : providers.google_enabled;
              if (!linked && !configured) {
                return null;
              }
              return (
                <div
                  key={provider}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-stone-900/50 p-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {provider === "github" ? (
                      <GitHubMark className="h-4 w-4 shrink-0" />
                    ) : (
                      <span className="font-mono font-bold text-sm">G</span>
                    )}
                    <div className="min-w-0">
                      <div className="font-medium capitalize text-foreground">
                        {provider}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {linked
                          ? linked.provider_email || "Connected"
                          : "Not connected"}
                      </div>
                    </div>
                  </div>
                  {linked ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        unlinkingProvider === provider ||
                        (!me?.user.has_password && linkedProviders.size <= 1)
                      }
                      onClick={() => handleUnlinkOAuth(provider)}
                    >
                      {unlinkingProvider === provider
                        ? "Unlinking..."
                        : "Unlink"}
                    </Button>
                  ) : (
                    <Button asChild size="sm" variant="outline">
                      <a
                        href={`/api/auth/oauth/${provider}/start?mode=link&redirect_url=/tasks`}
                      >
                        Connect
                      </a>
                    </Button>
                  )}
                </div>
              );
            })}
            {!providers.github_enabled &&
              !providers.google_enabled &&
              (me?.oauth_accounts.length ?? 0) === 0 && (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  No external OAuth providers are configured on this server.
                </p>
              )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

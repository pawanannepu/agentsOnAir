"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Loader2,
  LogOut,
  MailPlus,
  Trash2,
  UserMinus,
  Users,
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
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { agentFetchJson } from "@/lib/review-api";
import { clearClientAccessTokenCache } from "@/lib/auth-client";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  role: "org:admin" | "org:member";
}

export interface OrgMemberItem {
  user_id: string;
  email: string;
  username: string;
  display_name?: string | null;
  role: "org:admin" | "org:member";
  joined_at?: string | null;
}

export interface OrgInvitationItem {
  id: string;
  org_id: string;
  email: string;
  role: "org:admin" | "org:member";
  expires_at: string;
}

export function OrgIdentityAndDangerPanel({
  canPersistToApi,
  getToken,
  isAdmin,
}: {
  canPersistToApi: boolean;
  getToken?: () => Promise<string | null>;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [org, setOrg] = React.useState<OrgSummary | null>(null);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [savingIdentity, setSavingIdentity] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    const loadCurrent = async () => {
      const res = await agentFetchJson<{ organization: OrgSummary }>(
        "/api/v1/organizations/current",
        { getToken }
      );
      if (res.ok && active && res.data.organization) {
        setOrg(res.data.organization);
        setName(res.data.organization.name);
        setSlug(res.data.organization.slug);
      }
    };
    void loadCurrent();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken]);

  const handleUpdateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPersistToApi) {
      toast.success("Organization profile updated.");
      return;
    }
    setSavingIdentity(true);
    try {
      const res = await fetch("/api/auth/organizations/current", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        organization?: OrgSummary;
      } | null;
      if (!res.ok || !data?.organization) {
        toast.error(
          extractAuthErrorMessage(data, "Failed to update organization.")
            .message
        );
        return;
      }
      setOrg(data.organization);
      toast.success("Organization profile updated.");
      router.refresh();
    } finally {
      setSavingIdentity(false);
    }
  };

  const handleLeaveOrg = async () => {
    if (!canPersistToApi) return;
    setLeaving(true);
    try {
      const res = await fetch("/api/auth/organizations/members/self", {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          extractAuthErrorMessage(data, "Unable to leave organization.").message
        );
        return;
      }
      clearClientAccessTokenCache();
      toast.success("You left the organization.");
      router.push("/tasks");
      router.refresh();
    } finally {
      setLeaving(false);
    }
  };

  const handleDeleteOrg = async () => {
    if (!canPersistToApi) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/auth/organizations/current", {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          extractAuthErrorMessage(data, "Unable to delete organization.")
            .message
        );
        return;
      }
      clearClientAccessTokenCache();
      toast.success("Organization soft deleted.");
      router.push("/tasks");
      router.refresh();
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2
              className="h-4 w-4 text-emerald-400"
              aria-hidden="true"
            />
            <span>Organization Profile</span>
          </CardTitle>
          <CardDescription className="text-xs">
            {isAdmin
              ? "Manage the workspace name and URL slug for your organization."
              : "Read only summary of your active organization workspace."}
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleUpdateOrg}>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <label
                htmlFor="org-general-name"
                className="font-medium text-foreground"
              >
                Organization name
              </label>
              <Input
                id="org-general-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!isAdmin}
                minLength={2}
                maxLength={80}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="org-general-slug"
                className="font-medium text-foreground"
              >
                Workspace slug
              </label>
              <Input
                id="org-general-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                disabled={!isAdmin}
                className="font-mono"
              />
            </div>
            {!isAdmin && org && (
              <div className="sm:col-span-2 flex items-center gap-2 text-muted-foreground">
                <span>Your role:</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {org.role}
                </Badge>
              </div>
            )}
          </CardContent>
          {isAdmin && (
            <CardFooter className="border-t border-border pt-3 flex justify-end">
              <Button type="submit" size="sm" disabled={savingIdentity}>
                {savingIdentity && (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                )}
                Save Organization
              </Button>
            </CardFooter>
          )}
        </form>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2 text-rose-300">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>Membership & Workspace Lifecycle</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Leave this organization or permanently soft delete the workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-zinc-900/50 p-3">
            <div>
              <div className="font-medium text-foreground">
                Leave organization
              </div>
              <div className="text-[11px] text-muted-foreground">
                Revokes your membership. Sole remaining administrators must
                promote another admin first.
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={leaving || !canPersistToApi}
              onClick={handleLeaveOrg}
              className="gap-1.5"
            >
              {leaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Leave Organization</span>
            </Button>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
              <div>
                <div className="font-medium text-rose-200">
                  Soft delete organization
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Blocked while tasks are queued, in progress, or awaiting
                  input. Audit logs remain immutable.
                </div>
              </div>
              {confirmDelete ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={deleting}
                    onClick={handleDeleteOrg}
                    className="gap-1.5"
                  >
                    {deleting && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span>Confirm Delete</span>
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={!canPersistToApi}
                  onClick={() => setConfirmDelete(true)}
                  className="gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete Organization</span>
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function OrgMembersPanel({
  canPersistToApi,
  getToken,
}: {
  canPersistToApi: boolean;
  getToken?: () => Promise<string | null>;
}) {
  const [members, setMembers] = React.useState<OrgMemberItem[]>([]);
  const [loading, setLoading] = React.useState(canPersistToApi);
  const [busyUserId, setBusyUserId] = React.useState<string | null>(null);

  const loadMembers = React.useCallback(async () => {
    if (!canPersistToApi) return;
    setLoading(true);
    try {
      const res = await agentFetchJson<{ members: OrgMemberItem[] }>(
        "/api/v1/organizations/members",
        { getToken }
      );
      if (res.ok) {
        setMembers(res.data.members ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [canPersistToApi, getToken]);

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    void (async () => {
      try {
        const res = await agentFetchJson<{ members: OrgMemberItem[] }>(
          "/api/v1/organizations/members",
          { getToken }
        );
        if (res.ok && active) {
          setMembers(res.data.members ?? []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken]);

  const handleRoleChange = async (
    userId: string,
    role: "org:admin" | "org:member"
  ) => {
    setBusyUserId(userId);
    try {
      const res = await agentFetchJson<{ role: string }>(
        `/api/v1/organizations/members/${userId}`,
        { method: "PATCH", body: { role }, getToken }
      );
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Member role updated.");
      await loadMembers();
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemove = async (userId: string) => {
    setBusyUserId(userId);
    try {
      const res = await agentFetchJson<{ status: string }>(
        `/api/v1/organizations/members/${userId}`,
        { method: "DELETE", getToken }
      );
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Member removed from organization.");
      await loadMembers();
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Users className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <span>Organization Members</span>
        </CardTitle>
        <CardDescription className="text-xs">
          Manage administrator and member permissions. Every active organization
          retains at least one org:admin.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2.5 text-xs">
        {loading ? (
          <div className="py-6 text-center text-muted-foreground">
            Loading members...
          </div>
        ) : members.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground">
            No members found.
          </div>
        ) : (
          members.map((member) => (
            <div
              key={member.user_id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-zinc-900/50 p-3"
            >
              <div className="min-w-0">
                <div className="font-medium text-foreground truncate">
                  {member.display_name || `@${member.username}`}
                </div>
                <div className="text-[11px] font-mono text-muted-foreground truncate">
                  @{member.username} · {member.email}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={member.role}
                  disabled={busyUserId === member.user_id}
                  onValueChange={(val) =>
                    void handleRoleChange(
                      member.user_id,
                      val as "org:admin" | "org:member"
                    )
                  }
                >
                  <SelectTrigger
                    className="w-32 h-8 text-xs font-mono"
                    aria-label={`Role for ${member.username}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="org:admin">org:admin</SelectItem>
                    <SelectItem value="org:member">org:member</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busyUserId === member.user_id}
                  onClick={() => void handleRemove(member.user_id)}
                  aria-label={`Remove ${member.username}`}
                  className="text-rose-300 hover:text-rose-200"
                >
                  <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

export function OrgInvitationsPanel({
  canPersistToApi,
  getToken,
}: {
  canPersistToApi: boolean;
  getToken?: () => Promise<string | null>;
}) {
  const [invitations, setInvitations] = React.useState<OrgInvitationItem[]>([]);
  const [loading, setLoading] = React.useState(canPersistToApi);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<"org:admin" | "org:member">(
    "org:member"
  );
  const [sendEmail, setSendEmail] = React.useState(true);
  const [creating, setCreating] = React.useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = React.useState<string | null>(
    null
  );
  const [copied, setCopied] = React.useState(false);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);

  const loadInvitations = React.useCallback(async () => {
    if (!canPersistToApi) return;
    setLoading(true);
    try {
      const res = await agentFetchJson<{ invitations: OrgInvitationItem[] }>(
        "/api/v1/organizations/invitations",
        { getToken }
      );
      if (res.ok) {
        setInvitations(res.data.invitations ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [canPersistToApi, getToken]);

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    void (async () => {
      try {
        const res = await agentFetchJson<{ invitations: OrgInvitationItem[] }>(
          "/api/v1/organizations/invitations",
          { getToken }
        );
        if (res.ok && active) {
          setInvitations(res.data.invitations ?? []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canPersistToApi, getToken]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setCreating(true);
    setLatestInviteUrl(null);
    try {
      const res = await agentFetchJson<{
        invitation: OrgInvitationItem;
        invite_url: string;
        email_sent: boolean;
      }>("/api/v1/organizations/invitations", {
        method: "POST",
        body: {
          email: email.trim().toLowerCase(),
          role,
          send_email: sendEmail,
        },
        getToken,
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setLatestInviteUrl(res.data.invite_url);
      setEmail("");
      toast.success(
        res.data.email_sent
          ? "Invitation created and email sent."
          : "Invitation link generated."
      );
      await loadInvitations();
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    if (!latestInviteUrl) return;
    await navigator.clipboard.writeText(latestInviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRevoke = async (id: string) => {
    setRevokingId(id);
    try {
      const res = await agentFetchJson<{ status: string }>(
        `/api/v1/organizations/invitations/${id}`,
        { method: "DELETE", getToken }
      );
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Invitation revoked.");
      await loadInvitations();
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <MailPlus className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>Invite Teammate</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Create a 7 day shareable invitation link (and optionally deliver via
            SMTP).
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleCreateInvite}>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label
                  htmlFor="invite-email"
                  className="font-medium text-foreground"
                >
                  Teammate email
                </label>
                <Input
                  id="invite-email"
                  type="email"
                  placeholder="teammate@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="invite-role"
                  className="font-medium text-foreground"
                >
                  Role
                </label>
                <Select
                  value={role}
                  onValueChange={(val) =>
                    setRole(val as "org:admin" | "org:member")
                  }
                >
                  <SelectTrigger id="invite-role" className="font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="org:member">org:member</SelectItem>
                    <SelectItem value="org:admin">org:admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={sendEmail}
                onChange={(e) => setSendEmail(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-emerald-500"
              />
              <span>Send invitation email (if SMTP is configured)</span>
            </label>

            {latestInviteUrl && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
                <code className="truncate text-[11px] font-mono text-emerald-300">
                  {latestInviteUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopy}
                  className="shrink-0 gap-1.5"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copied ? "Copied" : "Copy link"}</span>
                </Button>
              </div>
            )}
          </CardContent>
          <CardFooter className="border-t border-border pt-3 flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={creating || !canPersistToApi}
              className="gap-1.5"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Create Invitation</span>
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pending Invitations</CardTitle>
          <CardDescription className="text-xs">
            Active unaccepted invitations for this organization.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 text-xs">
          {loading ? (
            <div className="py-6 text-center text-muted-foreground">
              Loading invitations...
            </div>
          ) : invitations.length === 0 ? (
            <div className="py-6 text-center text-muted-foreground">
              No pending invitations.
            </div>
          ) : (
            invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-zinc-900/50 p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground truncate">
                      {inv.email}
                    </span>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {inv.role}
                    </Badge>
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground">
                    Expires{" "}
                    {new Date(inv.expires_at).toLocaleDateString("en-US", {
                      timeZone: "UTC",
                    })}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={revokingId === inv.id}
                  onClick={() => void handleRevoke(inv.id)}
                  aria-label={`Revoke invitation for ${inv.email}`}
                  className="text-rose-300 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

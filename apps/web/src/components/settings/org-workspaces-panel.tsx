"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRightLeft,
  Building2,
  Check,
  Loader2,
  LogOut,
  Pencil,
  Trash2,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { clearClientAccessTokenCache } from "@/lib/auth-client";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import type { OrgSummary } from "@/components/settings/org-admin-panels";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

export interface AddOrganizationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canPersistToApi?: boolean;
  onOrganizationCreated?: (org: OrgSummary) => void;
}

export function AddOrganizationDialog({
  open,
  onOpenChange,
  canPersistToApi = false,
  onOrganizationCreated,
}: AddOrganizationDialogProps) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  const resetForm = () => {
    setName("");
    setSlug("");
    setError(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !creating) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedName = name.trim();
    const cleanedSlug = slug.trim().toLowerCase();

    if (cleanedName.length < 2 || cleanedName.length > 80) {
      setError("Organization name must be 2 to 80 characters.");
      return;
    }
    if (cleanedSlug && !SLUG_PATTERN.test(cleanedSlug)) {
      setError("Slug must be 3 to 64 lowercase letters, numbers, or hyphens.");
      return;
    }

    if (!canPersistToApi) {
      const localSlug =
        cleanedSlug ||
        cleanedName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") ||
        `org-${Date.now()}`;
      const localOrg: OrgSummary = {
        id: `org-local-${Date.now()}`,
        name: cleanedName,
        slug: localSlug,
        role: "org:admin",
      };
      onOrganizationCreated?.(localOrg);
      resetForm();
      onOpenChange(false);
      toast.success(`Created workspace ${localOrg.name}.`);
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("/api/auth/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanedName,
          slug: cleanedSlug || null,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        organization?: OrgSummary;
      } | null;

      if (!res.ok || !data?.organization) {
        setError(
          extractAuthErrorMessage(data, "Failed to create organization.")
            .message
        );
        return;
      }

      clearClientAccessTokenCache();
      onOrganizationCreated?.(data.organization);
      resetForm();
      onOpenChange(false);
      toast.success(
        `Created workspace ${data.organization.name} and switched to it.`
      );
      router.refresh();
    } catch {
      setError("Unable to reach authentication service.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2
              className="h-4 w-4 text-emerald-400"
              aria-hidden="true"
            />
            <span>Add Organization</span>
          </DialogTitle>
          <DialogDescription>
            Create a new isolated workspace for repositories, tasks, model keys,
            and review rules.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
            >
              <AlertCircle
                className="h-4 w-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="settings-add-org-name"
              className="block text-xs font-medium text-foreground"
            >
              Organization name
            </label>
            <Input
              id="settings-add-org-name"
              type="text"
              placeholder="Platform Engineering"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(error)}
              minLength={2}
              maxLength={80}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="settings-add-org-slug"
              className="block text-xs font-medium text-foreground"
            >
              Workspace slug{" "}
              <span className="text-muted-foreground">(optional)</span>
            </label>
            <Input
              id="settings-add-org-slug"
              type="text"
              placeholder="platform-engineering"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={creating}
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={creating}
              className="gap-1.5"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{creating ? "Creating..." : "Create Organization"}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface OrgWorkspacesPanelProps {
  canPersistToApi: boolean;
  activeOrgId?: string | null;
  initialOrganizations?: OrgSummary[];
  reloadNonce?: number;
  onOpenAddDialog?: () => void;
  onOrganizationsSynced?: (orgs: OrgSummary[], activeId: string | null) => void;
}

export function OrgWorkspacesPanel({
  canPersistToApi,
  activeOrgId = null,
  initialOrganizations = [],
  reloadNonce = 0,
  onOpenAddDialog,
  onOrganizationsSynced,
}: OrgWorkspacesPanelProps) {
  const router = useRouter();
  const [apiOrganizations, setApiOrganizations] = React.useState<
    OrgSummary[] | null
  >(null);
  const [activeIdOverride, setActiveIdOverride] = React.useState<
    string | null | undefined
  >(undefined);
  const [loading, setLoading] = React.useState(canPersistToApi);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const [switchingId, setSwitchingId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState("");
  const [editSlug, setEditSlug] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);

  const [confirmAction, setConfirmAction] = React.useState<{
    orgId: string;
    type: "delete" | "leave";
  } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const organizations = canPersistToApi
    ? (apiOrganizations ?? initialOrganizations)
    : initialOrganizations;
  const currentActiveId =
    activeIdOverride !== undefined
      ? activeIdOverride
      : (activeOrgId ?? organizations[0]?.id ?? null);

  const updateOrgs = (
    updater: (prev: OrgSummary[]) => OrgSummary[],
    nextActiveId?: string | null
  ) => {
    const nextList = updater(organizations);
    const resolvedActive =
      nextActiveId !== undefined ? nextActiveId : currentActiveId;
    if (canPersistToApi) {
      setApiOrganizations(nextList);
    }
    if (nextActiveId !== undefined) {
      setActiveIdOverride(nextActiveId);
    }
    onOrganizationsSynced?.(nextList, resolvedActive);
  };

  React.useEffect(() => {
    if (!canPersistToApi) return;
    let active = true;
    const run = async () => {
      try {
        const res = await fetch("/api/auth/organizations", {
          cache: "no-store",
        });
        const data = (await res.json().catch(() => null)) as {
          organizations?: OrgSummary[];
        } | null;
        if (!active) return;
        if (!res.ok) {
          setLoadError(
            extractAuthErrorMessage(data, "Failed to load organizations.")
              .message
          );
          return;
        }
        const list = Array.isArray(data?.organizations)
          ? data.organizations
          : [];
        setApiOrganizations(list);
        setLoadError(null);
      } catch {
        if (active) setLoadError("Unable to load organizations.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [canPersistToApi, reloadNonce]);

  const handleSwitchOrg = async (org: OrgSummary) => {
    if (org.id === currentActiveId) return;
    if (!canPersistToApi) {
      updateOrgs((prev) => prev, org.id);
      toast.success(`Switched workspace to ${org.name}.`);
      return;
    }

    setSwitchingId(org.id);
    try {
      const res = await fetch("/api/auth/organizations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ org_id: org.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          extractAuthErrorMessage(data, "Failed to switch organization.")
            .message
        );
        return;
      }
      clearClientAccessTokenCache();
      setActiveIdOverride(org.id);
      toast.success(`Switched workspace to ${org.name}.`);
      router.refresh();
    } catch {
      toast.error("Unable to switch organization.");
    } finally {
      setSwitchingId(null);
    }
  };

  const startEdit = (org: OrgSummary) => {
    setConfirmAction(null);
    setEditingId(org.id);
    setEditName(org.name);
    setEditSlug(org.slug);
  };

  const handleSaveEdit = async (e: React.FormEvent, orgId: string) => {
    e.preventDefault();
    const cleanedName = editName.trim();
    const cleanedSlug = editSlug.trim().toLowerCase();

    if (cleanedName.length < 2 || cleanedName.length > 80) {
      toast.error("Organization name must be 2 to 80 characters.");
      return;
    }
    if (!SLUG_PATTERN.test(cleanedSlug)) {
      toast.error(
        "Slug must be 3 to 64 lowercase letters, numbers, or hyphens."
      );
      return;
    }

    if (!canPersistToApi) {
      updateOrgs((prev) =>
        prev.map((item) =>
          item.id === orgId
            ? { ...item, name: cleanedName, slug: cleanedSlug }
            : item
        )
      );
      setEditingId(null);
      toast.success("Organization updated.");
      return;
    }

    setSavingEdit(true);
    try {
      const res = await fetch(
        `/api/auth/organizations/${encodeURIComponent(orgId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: cleanedName, slug: cleanedSlug }),
        }
      );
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
      updateOrgs((prev) =>
        prev.map((item) => (item.id === orgId ? data.organization! : item))
      );
      setEditingId(null);
      toast.success("Organization updated.");
      router.refresh();
    } catch {
      toast.error("Unable to update organization.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteOrg = async (org: OrgSummary) => {
    if (!canPersistToApi) {
      const remaining = organizations.filter((item) => item.id !== org.id);
      const nextActive =
        currentActiveId === org.id
          ? (remaining[0]?.id ?? null)
          : currentActiveId;
      updateOrgs(() => remaining, nextActive);
      setConfirmAction(null);
      toast.success(`Deleted ${org.name}.`);
      return;
    }

    setBusyId(org.id);
    try {
      const res = await fetch(
        `/api/auth/organizations/${encodeURIComponent(org.id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json().catch(() => null)) as {
        active_org?: OrgSummary | null;
      } | null;
      if (!res.ok) {
        toast.error(
          extractAuthErrorMessage(data, "Unable to delete organization.")
            .message
        );
        return;
      }
      let nextActive = currentActiveId;
      if (org.id === currentActiveId) {
        clearClientAccessTokenCache();
        nextActive = data?.active_org?.id ?? null;
      }
      updateOrgs(
        (prev) => prev.filter((item) => item.id !== org.id),
        nextActive
      );
      setConfirmAction(null);
      toast.success(`Deleted ${org.name}.`);
      router.refresh();
    } catch {
      toast.error("Unable to delete organization.");
    } finally {
      setBusyId(null);
    }
  };

  const handleLeaveOrg = async (org: OrgSummary) => {
    if (!canPersistToApi) {
      const remaining = organizations.filter((item) => item.id !== org.id);
      const nextActive =
        currentActiveId === org.id
          ? (remaining[0]?.id ?? null)
          : currentActiveId;
      updateOrgs(() => remaining, nextActive);
      setConfirmAction(null);
      toast.success(`Left ${org.name}.`);
      return;
    }

    setBusyId(org.id);
    try {
      const res = await fetch(
        `/api/auth/organizations/${encodeURIComponent(org.id)}/members/self`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          extractAuthErrorMessage(data, "Unable to leave organization.").message
        );
        return;
      }
      if (org.id === currentActiveId) {
        clearClientAccessTokenCache();
      }
      updateOrgs((prev) => prev.filter((item) => item.id !== org.id));
      setConfirmAction(null);
      toast.success(`Left ${org.name}.`);
      router.refresh();
    } catch {
      toast.error("Unable to leave organization.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2
              className="h-4 w-4 text-emerald-400"
              aria-hidden="true"
            />
            <span>Organizations</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Create multiple organizations, switch your active workspace, or
            rename, leave, and delete organizations you manage.
          </CardDescription>
        </div>
        {onOpenAddDialog && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenAddDialog}
            className="gap-1.5 shrink-0"
          >
            <span>+ Add Organization</span>
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading organizations...</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-rose-300"
          >
            {loadError}
          </div>
        ) : organizations.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-muted-foreground">
            No organizations found yet. Click{" "}
            <span className="font-medium text-foreground">
              + Add Organization
            </span>{" "}
            to create your first workspace.
          </div>
        ) : (
          organizations.map((org) => {
            const isActive = org.id === currentActiveId;
            const isAdmin = org.role === "org:admin";
            const isEditing = editingId === org.id;
            const pendingConfirm =
              confirmAction?.orgId === org.id ? confirmAction.type : null;
            const isBusy = busyId === org.id;

            return (
              <div
                key={org.id}
                className="rounded-lg border border-border bg-zinc-900/50 p-3.5 space-y-3"
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => void handleSaveEdit(e, org.id)}
                    className="space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={`edit-org-name-${org.id}`}
                          className="font-medium text-foreground"
                        >
                          Organization name
                        </label>
                        <Input
                          id={`edit-org-name-${org.id}`}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          minLength={2}
                          maxLength={80}
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`edit-org-slug-${org.id}`}
                          className="font-medium text-foreground"
                        >
                          Workspace slug
                        </label>
                        <Input
                          id={`edit-org-slug-${org.id}`}
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value)}
                          className="font-mono text-xs"
                          required
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingEdit}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={savingEdit}
                        className="gap-1.5"
                      >
                        {savingEdit && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        <span>Save</span>
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm text-foreground truncate">
                          {org.name}
                        </span>
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono"
                        >
                          {org.role}
                        </Badge>
                        {isActive && (
                          <Badge
                            variant="succeeded"
                            className="text-[10px] gap-1"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Active</span>
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground truncate">
                        slug: {org.slug}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {!isActive && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={switchingId === org.id || isBusy}
                          onClick={() => void handleSwitchOrg(org)}
                          className="h-7 text-xs gap-1.5"
                        >
                          {switchingId === org.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ArrowRightLeft
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          )}
                          <span>Switch</span>
                        </Button>
                      )}

                      {isAdmin && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => startEdit(org)}
                          aria-label={`Edit ${org.name}`}
                          className="h-7 text-xs gap-1"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>Edit</span>
                        </Button>
                      )}

                      {pendingConfirm === "leave" ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => setConfirmAction(null)}
                            className="h-7 text-xs"
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={isBusy}
                            onClick={() => void handleLeaveOrg(org)}
                            className="h-7 text-xs gap-1"
                          >
                            {isBusy && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            <span>Confirm Leave</span>
                          </Button>
                        </div>
                      ) : pendingConfirm === "delete" ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => setConfirmAction(null)}
                            className="h-7 text-xs"
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={isBusy}
                            onClick={() => void handleDeleteOrg(org)}
                            className="h-7 text-xs gap-1"
                          >
                            {isBusy && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            <span>Confirm Delete</span>
                          </Button>
                        </div>
                      ) : (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() =>
                              setConfirmAction({
                                orgId: org.id,
                                type: "leave",
                              })
                            }
                            aria-label={`Leave ${org.name}`}
                            className="h-7 text-xs text-muted-foreground hover:text-foreground gap-1"
                          >
                            <LogOut className="h-3 w-3" aria-hidden="true" />
                            <span>Leave</span>
                          </Button>

                          {isAdmin && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmAction({
                                  orgId: org.id,
                                  type: "delete",
                                })
                              }
                              aria-label={`Delete ${org.name}`}
                              className="h-7 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 gap-1"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Delete</span>
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

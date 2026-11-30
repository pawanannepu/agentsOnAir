"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Building2, Check, Loader2, Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clearClientAccessTokenCache } from "@/lib/auth-client";
import { extractAuthErrorMessage } from "@/components/auth/auth-providers-bar";
import {
  ORG_FORBIDDEN_EVENT,
  type OrgForbiddenDetail,
} from "@/lib/org-recovery";
import type { SidebarOrgSummary } from "@/lib/auth-server";

export interface OrgRecoveryDialogProps {
  initialError?: OrgForbiddenDetail | null;
}

export function OrgRecoveryDialog({
  initialError = null,
}: OrgRecoveryDialogProps) {
  const router = useRouter();
  const [orgError, setOrgError] = React.useState<OrgForbiddenDetail | null>(
    initialError
  );
  const [orgs, setOrgs] = React.useState<SidebarOrgSummary[]>([]);
  const [loadingOrgs, setLoadingOrgs] = React.useState(false);
  const [switchingId, setSwitchingId] = React.useState<string | null>(null);
  const [newName, setNewName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const handleForbidden = (event: Event) => {
      const customEvent = event as CustomEvent<OrgForbiddenDetail>;
      if (customEvent.detail) {
        setOrgError(customEvent.detail);
      }
    };

    window.addEventListener(ORG_FORBIDDEN_EVENT, handleForbidden);
    return () => {
      window.removeEventListener(ORG_FORBIDDEN_EVENT, handleForbidden);
    };
  }, []);

  React.useEffect(() => {
    if (!orgError) return;
    let active = true;
    const loadOrgs = async () => {
      setLoadingOrgs(true);
      setActionError(null);
      try {
        const res = await fetch("/api/auth/organizations", {
          cache: "no-store",
        });
        if (res.ok && active) {
          const data = (await res.json()) as {
            organizations?: SidebarOrgSummary[];
          };
          setOrgs(Array.isArray(data.organizations) ? data.organizations : []);
        }
      } finally {
        if (active) setLoadingOrgs(false);
      }
    };
    void loadOrgs();
    return () => {
      active = false;
    };
  }, [orgError]);

  const handleSelectOrg = async (orgId: string) => {
    setActionError(null);
    setSwitchingId(orgId);
    try {
      const res = await fetch("/api/auth/organizations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ org_id: orgId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setActionError(
          extractAuthErrorMessage(data, "Unable to switch organization.")
            .message
        );
        return;
      }
      clearClientAccessTokenCache();
      setOrgError(null);
      router.push("/tasks");
      router.refresh();
    } finally {
      setSwitchingId(null);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const cleaned = newName.trim();
    if (cleaned.length < 2 || cleaned.length > 80) {
      setActionError("Organization name must be 2 to 80 characters.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/auth/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cleaned }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setActionError(
          extractAuthErrorMessage(data, "Unable to create organization.")
            .message
        );
        return;
      }
      clearClientAccessTokenCache();
      setNewName("");
      setOrgError(null);
      router.push("/tasks");
      router.refresh();
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={Boolean(orgError)}
      onOpenChange={(open) => {
        if (!open) {
          setOrgError(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-400">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {orgError?.code === "org_inactive"
                ? "Organization Inactive or Removed"
                : "Active Organization Required"}
            </span>
          </DialogTitle>
          <DialogDescription>
            {orgError?.message ||
              "Select or create an active organization to continue working in the console."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {actionError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
            >
              {actionError}
            </div>
          )}

          {loadingOrgs ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              Loading your organizations...
            </div>
          ) : orgs.length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-medium text-foreground">
                Switch to an active organization
              </div>
              <div className="space-y-1.5 max-h-44 overflow-auto">
                {orgs.map((org) => (
                  <button
                    key={org.id}
                    type="button"
                    disabled={switchingId === org.id}
                    onClick={() => void handleSelectOrg(org.id)}
                    className="w-full flex items-center justify-between gap-3 rounded-lg border border-border bg-zinc-900/60 px-3 py-2 text-left text-xs hover:bg-accent/60 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Building2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate font-medium text-foreground">
                        {org.name}
                      </span>
                    </span>
                    {switchingId === org.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <Check className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <form
            onSubmit={handleCreateOrg}
            className="space-y-2.5 border-t border-border pt-3"
          >
            <label
              htmlFor="recovery-create-org"
              className="block text-xs font-medium text-foreground"
            >
              Or create a new organization
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="recovery-create-org"
                placeholder="New workspace name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                minLength={2}
                maxLength={80}
              />
              <Button
                type="submit"
                size="sm"
                disabled={creating}
                className="gap-1.5 shrink-0"
              >
                {creating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                <span>Create</span>
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

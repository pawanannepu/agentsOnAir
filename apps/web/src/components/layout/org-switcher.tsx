"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  Check,
  ChevronsUpDown,
  Loader2,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import type { SidebarOrgSummary } from "@/lib/auth-server";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

export interface OrganizationSwitcherProps {
  activeOrg: SidebarOrgSummary | null;
  orgs: SidebarOrgSummary[];
  isCollapsed?: boolean;
  onOrgsChanged?: (
    activeOrg: SidebarOrgSummary,
    orgs: SidebarOrgSummary[]
  ) => void;
}

export function OrganizationSwitcher({
  activeOrg,
  orgs,
  isCollapsed = false,
  onOrgsChanged,
}: OrganizationSwitcherProps) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [switchingOrgId, setSwitchingOrgId] = React.useState<string | null>(
    null
  );
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  const handleSwitch = async (target: SidebarOrgSummary) => {
    if (target.id === activeOrg?.id) {
      setMenuOpen(false);
      return;
    }
    setSwitchingOrgId(target.id);
    try {
      const res = await fetch("/api/auth/organizations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ org_id: target.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(
          extractAuthErrorMessage(data, "Failed to switch organization.")
            .message
        );
        return;
      }
      clearClientAccessTokenCache();
      setMenuOpen(false);
      onOrgsChanged?.(target, orgs);
      toast.success(`Switched workspace to ${target.name}`);
      router.refresh();
    } catch {
      toast.error("Unable to switch organization.");
    } finally {
      setSwitchingOrgId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const cleanedName = name.trim();
    const cleanedSlug = slug.trim().toLowerCase();

    if (cleanedName.length < 2 || cleanedName.length > 80) {
      setCreateError("Organization name must be 2 to 80 characters.");
      return;
    }
    if (cleanedSlug && !SLUG_PATTERN.test(cleanedSlug)) {
      setCreateError(
        "Slug must be 3 to 64 lowercase letters, numbers, or hyphens."
      );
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
        organization?: SidebarOrgSummary;
      } | null;
      if (!res.ok || !data?.organization) {
        setCreateError(
          extractAuthErrorMessage(data, "Failed to create organization.")
            .message
        );
        return;
      }

      clearClientAccessTokenCache();
      const createdOrg = data.organization;
      const nextOrgs = [...orgs, createdOrg];
      onOrgsChanged?.(createdOrg, nextOrgs);
      setCreateOpen(false);
      setMenuOpen(false);
      setName("");
      setSlug("");
      toast.success(`Created workspace ${createdOrg.name}`);
      router.refresh();
    } catch {
      setCreateError("Unable to create organization.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setMenuOpen((prev) => !prev)}
        aria-expanded={menuOpen}
        aria-haspopup="listbox"
        aria-label={
          activeOrg?.name
            ? `Switch organization (${activeOrg.name})`
            : "Switch organization"
        }
        title={activeOrg ? activeOrg.name || undefined : "Local Workspace"}
        className={cn(
          "flex items-center rounded-lg border border-border bg-stone-900/60 text-xs text-foreground transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isCollapsed
            ? "h-9 w-9 justify-center mx-auto"
            : "w-full justify-between px-2.5 py-2 gap-2"
        )}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Building2
            className="h-3.5 w-3.5 text-signal-400 shrink-0"
            aria-hidden="true"
          />
          {!isCollapsed &&
            (activeOrg && !activeOrg.name ? (
              // Name still streaming in from the server.
              <span
                aria-hidden="true"
                className="h-3 w-24 animate-pulse rounded bg-stone-700/60"
              />
            ) : (
              <span className="truncate font-medium">
                {activeOrg ? activeOrg.name : "Local Workspace"}
              </span>
            ))}
        </span>
        {!isCollapsed && (
          <ChevronsUpDown
            className="h-3.5 w-3.5 text-muted-foreground shrink-0"
            aria-hidden="true"
          />
        )}
      </button>

      {menuOpen && (
        <div
          role="listbox"
          aria-label="Organizations"
          className={cn(
            "absolute z-50 mt-1.5 rounded-lg border border-border bg-popover p-1.5 shadow-xl",
            isCollapsed ? "left-full top-0 ml-2 w-60" : "left-0 right-0"
          )}
        >
          <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
            Workspaces
          </div>
          <div className="max-h-56 overflow-auto space-y-0.5">
            {orgs.length === 0 ? (
              <div className="px-2 py-2 text-xs text-muted-foreground">
                No active workspaces
              </div>
            ) : (
              orgs.map((org) => {
                const isSelected = org.id === activeOrg?.id;
                return (
                  <button
                    key={org.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={switchingOrgId === org.id}
                    onClick={() => void handleSwitch(org)}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      isSelected
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground hover:bg-accent/60"
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{org.name}</div>
                      <div className="truncate text-[10px] font-mono text-muted-foreground">
                        {org.role}
                      </div>
                    </div>
                    {switchingOrgId === org.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : isSelected ? (
                      <Check
                        className="h-3.5 w-3.5 text-signal-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          <div className="my-1.5 border-t border-border" />
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setCreateOpen(true);
            }}
            className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-signal-400 hover:bg-accent/60 transition-colors"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Create organization</span>
          </button>
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Organization</DialogTitle>
            <DialogDescription>
              Create a new isolated workspace for repositories, tasks, and
              reviews.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className="space-y-4" noValidate>
            {createError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-rose-300"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{createError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="switcher-create-org-name"
                className="block text-xs font-medium text-foreground"
              >
                Organization name
              </label>
              <Input
                id="switcher-create-org-name"
                type="text"
                placeholder="Platform Security"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={80}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="switcher-create-org-slug"
                className="block text-xs font-medium text-foreground"
              >
                Slug <span className="text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="switcher-create-org-slug"
                type="text"
                placeholder="platform-security"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating} className="gap-1.5">
                {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Create workspace</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

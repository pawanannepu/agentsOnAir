"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Terminal,
  FolderGit2,
  Settings,
  ChevronLeft,
  ChevronRight,
  Bot,
  GitPullRequest,
  BarChart3,
  UserCircle2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/components/brand/logo";
import { OrganizationSwitcher } from "@/components/layout/org-switcher";
import { ProfileSecurityModal } from "@/components/layout/profile-security-modal";
import type { SidebarOrgSummary, SidebarUserSummary } from "@/lib/auth-server";

const SIDEBAR_COOKIE = "aoa_sidebar_state";

export interface SidebarProps {
  activeRunCount?: number;
  initialCollapsed?: boolean;
  initialUser?: SidebarUserSummary | null;
  initialActiveOrg?: SidebarOrgSummary | null;
  initialOrgs?: SidebarOrgSummary[];
  /** Phones and small tablets: whether the navigation drawer is open. */
  mobileOpen?: boolean;
  /** Called when the drawer asks to open or close (link tap, Escape, backdrop). */
  onMobileOpenChange?: (open: boolean) => void;
}

export function Sidebar({
  activeRunCount = 0,
  initialCollapsed = false,
  initialUser = null,
  initialActiveOrg = null,
  initialOrgs = [],
  mobileOpen = false,
  onMobileOpenChange,
}: SidebarProps) {
  const pathname = usePathname();
  const isCookieCollapsed = React.useSyncExternalStore(
    () => () => {},
    () => {
      const match = document.cookie.match(/aoa_sidebar_state=([^;]+)/);
      return match ? match[1] === "collapsed" : initialCollapsed;
    },
    () => initialCollapsed
  );
  const [userCollapsed, setUserCollapsed] = React.useState<boolean | null>(
    null
  );
  // Below 768px the sidebar is an off-canvas drawer, always shown expanded.
  const isNarrow = React.useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const mql = window.matchMedia("(max-width: 767px)");
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 767px)").matches,
    () => false
  );
  const isCollapsed =
    !isNarrow && (userCollapsed !== null ? userCollapsed : isCookieCollapsed);
  const drawerOpen = isNarrow && mobileOpen;
  const closeDrawer = React.useCallback(
    () => onMobileOpenChange?.(false),
    [onMobileOpenChange]
  );
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!drawerOpen) return;
    closeButtonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen, closeDrawer]);

  const baseUserKey = `${initialUser?.id ?? ""}:${initialUser?.username ?? ""}:${initialUser?.display_name ?? ""}`;
  const baseOrgKey = `${initialActiveOrg?.id ?? ""}:${initialActiveOrg?.name ?? ""}:${initialActiveOrg?.slug ?? ""}:${initialOrgs
    .map((o) => `${o.id}:${o.name}:${o.slug}:${o.role}`)
    .join(",")}`;

  const [userOverride, setUserOverride] = React.useState<{
    baseKey: string;
    user: SidebarUserSummary;
  } | null>(null);
  const [orgOverride, setOrgOverride] = React.useState<{
    baseKey: string;
    activeOrg: SidebarOrgSummary;
    orgs: SidebarOrgSummary[];
  } | null>(null);
  const [profileOpen, setProfileOpen] = React.useState(false);

  const user =
    userOverride && userOverride.baseKey === baseUserKey
      ? userOverride.user
      : initialUser;
  const activeOrg =
    orgOverride && orgOverride.baseKey === baseOrgKey
      ? orgOverride.activeOrg
      : initialActiveOrg;
  const orgs =
    orgOverride && orgOverride.baseKey === baseOrgKey
      ? orgOverride.orgs
      : initialOrgs;

  const toggleCollapse = () => {
    const nextState = !isCollapsed;
    setUserCollapsed(nextState);
    document.cookie = `${SIDEBAR_COOKIE}=${nextState ? "collapsed" : "expanded"}; path=/; max-age=31536000; SameSite=Lax`;
  };

  const navItems = [
    {
      label: "Tasks",
      href: "/tasks",
      icon: Terminal,
      badge: activeRunCount > 0 ? activeRunCount : undefined,
    },
    {
      label: "Reviews",
      href: "/reviews",
      icon: GitPullRequest,
    },
    {
      label: "Analytics",
      href: "/analytics",
      icon: BarChart3,
    },
    {
      label: "Repositories",
      href: "/repositories",
      icon: FolderGit2,
    },
    {
      label: "Settings",
      href: "/settings",
      icon: Settings,
    },
  ];

  const userDisplay =
    user?.display_name?.trim() ||
    (user?.username ? `@${user.username}` : "Account");

  return (
    <>
      {drawerOpen && (
        <div
          aria-hidden="true"
          onClick={closeDrawer}
          className="aoa-overlay-animate fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] md:hidden"
          data-state="open"
        />
      )}
      <aside
        id="console-sidebar"
        aria-label="Console navigation"
        inert={isNarrow && !mobileOpen}
        className={cn(
          "sticky top-0 z-30 flex h-dvh shrink-0 select-none flex-col self-start border-r border-border bg-[oklch(12.6%_0.004_60)] transition-[width] duration-300 ease-out",
          isCollapsed ? "w-16" : "w-60",
          // Phones and small tablets: an off-canvas drawer over the content
          "max-md:fixed max-md:left-0 max-md:top-0 max-md:z-50 max-md:w-[min(18rem,85vw)] max-md:shadow-[0_0_60px_oklch(0%_0_0/0.7)] max-md:transition-transform",
          mobileOpen ? "max-md:translate-x-0" : "max-md:-translate-x-full"
        )}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between border-b border-border px-3.5">
          <Link
            href="/tasks"
            onClick={closeDrawer}
            className={cn(
              "flex items-center gap-2.5 transition-opacity hover:opacity-85",
              isCollapsed && "justify-center w-full"
            )}
          >
            <LogoMark size={30} />
            {!isCollapsed && (
              <div className="flex flex-col">
                <span className="flex items-baseline gap-[3px]">
                  <span className="font-wide text-[15px] font-bold leading-none text-foreground">
                    agentsOnAir
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-[5px] w-[5px] rounded-full bg-signal-500 shadow-[0_0_6px_var(--color-signal-500)]"
                  />
                </span>
                <span className="eyebrow mt-1.5 text-[9.5px] text-muted-foreground">
                  console v0.1.0
                </span>
              </div>
            )}
          </Link>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeDrawer}
            aria-label="Close navigation"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Organization Switcher */}
        <div
          className={cn(
            "border-b border-border",
            isCollapsed ? "px-2 py-2 flex justify-center" : "px-3 py-2.5"
          )}
        >
          <OrganizationSwitcher
            activeOrg={activeOrg}
            orgs={orgs}
            isCollapsed={isCollapsed}
            onOrgsChanged={(nextActive, nextOrgs) => {
              setOrgOverride({
                baseKey: baseOrgKey,
                activeOrg: nextActive,
                orgs: nextOrgs,
              });
            }}
          />
        </div>

        {/* Navigation links */}
        <nav
          aria-label="Console"
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2"
        >
          {!isCollapsed && (
            <p
              aria-hidden="true"
              className="eyebrow px-3 pb-2 pt-3 text-[10px] text-muted-foreground/70"
            >
              Workspace
            </p>
          )}
          {navItems.map((item) => {
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={closeDrawer}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive
                    ? "bg-accent text-foreground shadow-[inset_0_1px_0_oklch(100%_0_0/0.04)] before:absolute before:inset-y-1.5 before:-left-2 before:w-[3px] before:rounded-r-full before:bg-signal-500 before:shadow-[0_0_10px_var(--color-signal-500)]"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  isCollapsed && "justify-center px-0 py-2.5"
                )}
                title={isCollapsed ? item.label : undefined}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0 transition-colors",
                    isActive
                      ? "text-signal-400"
                      : "text-muted-foreground group-hover:text-foreground"
                  )}
                />
                {!isCollapsed && (
                  <span className="flex-1 truncate">{item.label}</span>
                )}
                {!isCollapsed && item.badge !== undefined && (
                  <span className="flex items-center gap-1 rounded-[4px] border border-signal-500/40 bg-signal-500/15 px-1.5 py-px font-mono text-[10.5px] font-semibold text-signal-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-signal-400 animate-pulse" />
                    {item.badge}
                  </span>
                )}
                {isCollapsed && item.badge !== undefined && (
                  <span className="absolute top-1 right-2 h-2 w-2 rounded-full bg-signal-400" />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Platform Status indicator */}
        {!isCollapsed && (
          <div className="relative mx-3 mb-3 overflow-hidden rounded-lg border border-border bg-card p-3 text-xs">
            <div
              aria-hidden="true"
              className="bg-halftone pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full opacity-40 [mask-image:radial-gradient(circle,black,transparent_70%)]"
            />
            <div className="relative flex items-center justify-between text-[11px] font-medium text-foreground">
              <span className="flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5 text-muted-foreground" />
                Engine
              </span>
              <span className="eyebrow flex items-center gap-1.5 rounded-[4px] border border-signal-500/50 bg-signal-500/10 px-1.5 py-1 text-[9.5px] text-signal-300">
                <span className="h-1.5 w-1.5 rounded-full bg-signal-400 shadow-[0_0_6px_var(--color-signal-400)] motion-safe:animate-aoa-blink" />
                Online
              </span>
            </div>
            <div className="relative mt-1.5 text-[10.5px] leading-snug text-muted-foreground">
              E2B sandboxes ready with Docker fallback
            </div>
          </div>
        )}

        {/* Sidebar footer with Profile & Security trigger and collapse toggle */}
        <div className="border-t border-border p-2 flex items-center justify-between gap-2">
          {!isCollapsed && (
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              aria-label="Open profile and security settings"
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-bone text-ink">
                <UserCircle2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="truncate font-medium">{userDisplay}</span>
            </button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleCollapse}
            className={cn(
              "h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground max-md:hidden",
              isCollapsed && "mx-auto"
            )}
            title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </Button>
        </div>

        <ProfileSecurityModal
          open={profileOpen}
          onOpenChange={setProfileOpen}
          initialUser={user}
          onUserUpdated={(updated) =>
            setUserOverride({ baseKey: baseUserKey, user: updated })
          }
        />
      </aside>
    </>
  );
}

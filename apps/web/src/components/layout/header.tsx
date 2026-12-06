"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type BreadcrumbItem, useBreadcrumbs } from "./breadcrumb-context";

export interface HeaderProps {
  onOpenCommand: () => void;
  isStreamActive?: boolean;
  /** Opens the navigation drawer on phones and small tablets. */
  onOpenNav?: () => void;
  /** Whether the navigation drawer is open, for the menu button's state. */
  navOpen?: boolean;
}

const noopSubscribe = () => () => {};

function deriveRouteBreadcrumbs(pathname: string | null): BreadcrumbItem[] {
  if (!pathname) return [];
  if (pathname === "/tasks") return [{ label: "Tasks" }];
  if (pathname.startsWith("/tasks/")) {
    const taskId = pathname.slice("/tasks/".length).split("/")[0] ?? "";
    return taskId
      ? [{ label: "Tasks", href: "/tasks" }, { label: taskId.slice(0, 8) }]
      : [{ label: "Tasks" }];
  }
  if (pathname.startsWith("/reviews")) return [{ label: "Reviews" }];
  if (pathname.startsWith("/analytics")) return [{ label: "Analytics" }];
  if (pathname.startsWith("/repositories")) return [{ label: "Repositories" }];
  if (pathname.startsWith("/settings")) return [{ label: "Settings" }];
  return [];
}

export function Header({
  onOpenCommand,
  isStreamActive = false,
  onOpenNav,
  navOpen = false,
}: HeaderProps) {
  const pathname = usePathname();
  const { breadcrumbs, initialBreadcrumbs } = useBreadcrumbs();
  const isHydrated = React.useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  );

  const routeBreadcrumbs = React.useMemo(
    () => deriveRouteBreadcrumbs(pathname),
    [pathname]
  );

  // During SSR & the client hydration pass, never read effect-mutated breadcrumbs
  // so selective hydration cannot diverge between server HTML and client hydration.
  const activeBreadcrumbs = isHydrated
    ? breadcrumbs.length > 0
      ? breadcrumbs
      : routeBreadcrumbs
    : initialBreadcrumbs.length > 0
      ? initialBreadcrumbs
      : routeBreadcrumbs;

  return (
    <header className="sticky top-0 z-20 flex h-14 w-full items-center justify-between gap-3 border-b border-border bg-background/80 px-3 sm:px-6 backdrop-blur-md supports-[backdrop-filter]:bg-background/65">
      <div className="flex min-w-0 items-center gap-2">
        {onOpenNav && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onOpenNav}
            aria-label="Open navigation"
            aria-expanded={navOpen}
            aria-controls="console-sidebar"
            className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground md:hidden"
          >
            <Menu className="h-4 w-4" />
          </Button>
        )}
        {/* Breadcrumb path */}
        <nav
          aria-label="Breadcrumb"
          className="eyebrow flex min-w-0 items-center gap-1.5 text-[10.5px] text-muted-foreground"
        >
          <Link
            href="/tasks"
            className="shrink-0 transition-colors hover:text-foreground"
          >
            Console
          </Link>
          {activeBreadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.label + idx}>
              <span aria-hidden="true" className="text-muted-foreground/40">
                /
              </span>
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="min-w-0 max-w-[200px] truncate transition-colors hover:text-foreground"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span className="min-w-0 max-w-[240px] truncate text-foreground">
                  {crumb.label}
                </span>
              )}
            </React.Fragment>
          ))}
        </nav>
      </div>

      {/* Right actions: search command trigger and connection pulse */}
      <div className="flex shrink-0 items-center gap-3">
        {/* Command palette search trigger */}
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenCommand}
          className="h-8 gap-2 px-3 text-xs font-normal text-muted-foreground hover:text-foreground sm:w-44 sm:justify-start lg:w-56"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Search...</span>
          <kbd className="pointer-events-none ml-auto hidden h-5 select-none items-center gap-0.5 rounded border border-border bg-background px-1.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-flex">
            <span className="text-xs">⌘</span>K
          </kbd>
        </Button>

        {/* Live SSE status indicator */}
        <div className="eyebrow hidden h-8 items-center gap-2 rounded-md border border-border bg-card/60 px-2.5 text-[10px] text-muted-foreground lg:flex">
          {isStreamActive ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-signal-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-signal-400"></span>
              </span>
              <span className="text-signal-400">Live SSE</span>
            </>
          ) : (
            <>
              <span className="h-2 w-2 rounded-full bg-signal-400"></span>
              <span className="text-stone-400">FastAPI Online</span>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

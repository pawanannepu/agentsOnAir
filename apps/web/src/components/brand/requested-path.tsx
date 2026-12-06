"use client";

import { usePathname } from "next/navigation";

/** The path that missed, printed like a request line. */
export function RequestedPath() {
  const pathname = usePathname();
  return (
    <>
      <span className="text-signal-400">GET</span> {pathname ?? "/"}{" "}
      <span className="text-muted-foreground/60">→ 404</span>
    </>
  );
}

import * as React from "react";
import { cn } from "@/lib/utils";
import { Mascot, type MascotMood } from "./mascot";

export interface EmptyStateProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  mood?: MascotMood;
  className?: string;
}

/** An empty or idle panel with the mascot's head and a short line. */
export function EmptyState({
  title,
  description,
  action,
  mood = "resting",
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-10 text-center",
        className
      )}
    >
      <Mascot mood={mood} headOnly className="h-20 w-auto opacity-90" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {description && (
          <p className="mx-auto max-w-sm text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

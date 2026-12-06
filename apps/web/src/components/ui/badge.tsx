import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] border px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80",
        outline: "border-border text-foreground",
        queued:
          "border-stone-700 bg-stone-800/70 text-stone-300 font-mono text-[10.5px] uppercase tracking-[0.08em]",
        running:
          "border-signal-500/50 bg-signal-500/12 text-signal-300 font-mono text-[10.5px] uppercase tracking-[0.08em] shadow-[0_0_14px_-4px_var(--color-signal-500)]",
        waiting:
          "border-amber-400/35 bg-amber-400/10 text-amber-300 font-mono text-[10.5px] uppercase tracking-[0.08em]",
        awaiting_approval:
          "border-amber-400/35 bg-amber-400/10 text-amber-300 font-mono text-[10.5px] uppercase tracking-[0.08em]",
        succeeded:
          "border-success/35 bg-success/10 text-success font-mono text-[10.5px] uppercase tracking-[0.08em]",
        failed:
          "border-rose-500/40 bg-rose-500/10 text-rose-300 font-mono text-[10.5px] uppercase tracking-[0.08em]",
        cancelled:
          "border-stone-700 bg-stone-900/50 text-stone-400 font-mono text-[10.5px] uppercase tracking-[0.08em]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {
  pulse?: boolean;
}

export function Badge({
  className,
  variant,
  pulse = false,
  children,
  ...props
}: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props}>
      {pulse && (
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-current opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-current"></span>
        </span>
      )}
      {children}
    </div>
  );
}

export { badgeVariants };

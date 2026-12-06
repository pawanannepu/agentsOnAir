import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium tracking-[-0.005em] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out motion-safe:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary font-semibold text-primary-foreground shadow-[inset_0_1px_0_oklch(100%_0_0/0.28),0_1px_2px_oklch(0%_0_0/0.5)] hover:bg-signal-400 hover:shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_0_0_3px_oklch(70%_0.195_44/0.18),0_6px_18px_-6px_oklch(70%_0.195_44/0.6)]",
        destructive:
          "bg-destructive font-semibold text-destructive-foreground shadow-[inset_0_1px_0_oklch(100%_0_0/0.2)] hover:bg-destructive/90 hover:shadow-md",
        outline:
          "border border-border bg-card/50 shadow-[inset_0_1px_0_oklch(100%_0_0/0.04)] hover:bg-accent hover:text-accent-foreground hover:border-stone-500",
        secondary:
          "border border-border bg-secondary text-secondary-foreground shadow-[inset_0_1px_0_oklch(100%_0_0/0.05)] hover:bg-accent hover:border-stone-600",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-signal-400 underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { buttonVariants };

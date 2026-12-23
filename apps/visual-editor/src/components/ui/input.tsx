import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-7 w-full min-w-0 rounded-md border border-input-border bg-input px-2 text-[13px] text-input-foreground placeholder:text-faint transition-colors hover:border-border-strong focus:border-primary focus:outline-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "h-7 w-full rounded-md border border-input-border bg-input px-1.5 text-[13px] text-input-foreground focus:border-primary focus:outline-none",
        className,
      )}
      {...props}
    />
  ),
);
Select.displayName = "Select";

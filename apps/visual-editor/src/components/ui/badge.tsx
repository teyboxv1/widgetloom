import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full px-1.5 text-[11px] leading-4 font-medium", {
  variants: {
    variant: {
      default: "bg-badge text-badge-foreground",
      outline: "border border-border text-muted-foreground",
      success: "border border-success text-success",
      warning: "border border-warning text-warning",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

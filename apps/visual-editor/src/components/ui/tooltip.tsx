import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Hover/focus tooltip in pure CSS. It wraps its child in a span, so it also
 * shows for disabled buttons (which get no pointer events themselves).
 */
export function Tooltip({
  content,
  side = "bottom",
  align = "center",
  children,
}: {
  content: ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  children: ReactNode;
}) {
  if (!content) return <>{children}</>;
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 w-max max-w-72 rounded-md border border-tooltip-border bg-tooltip px-2 py-1 text-[11px] leading-snug font-normal text-tooltip-foreground opacity-0 shadow-popover transition-opacity",
          "group-hover/tip:opacity-100 group-hover/tip:delay-500 group-focus-within/tip:opacity-100",
          side === "bottom" ? "top-full mt-1" : "bottom-full mb-1",
          align === "center" && "left-1/2 -translate-x-1/2",
          align === "start" && "left-0",
          align === "end" && "right-0",
        )}
      >
        {content}
      </span>
    </span>
  );
}

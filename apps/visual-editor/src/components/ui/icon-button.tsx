import * as React from "react";
import { cn } from "@/lib/utils";
import { Tooltip } from "./tooltip";

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Codicon name without the `codicon-` prefix, e.g. "debug-restart". */
  icon: string;
  /** Accessible name; also the tooltip unless [tooltip] is given. */
  label: string;
  tooltip?: React.ReactNode;
  shortcut?: string;
  /** Toggle buttons: rendered as pressed. */
  pressed?: boolean;
  align?: "start" | "center" | "end";
  /** Where the tooltip opens: "top" for a button at the bottom of something that cuts it off. */
  side?: "top" | "bottom";
}

/** Square toolbar button with a codicon, a tooltip and an optional pressed state. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon, label, tooltip, shortcut, pressed, align, side, className, ...props }, ref) => (
    <Tooltip
      align={align}
      side={side}
      content={
        <>
          {tooltip ?? label}
          {shortcut && <kbd className="ml-1.5 font-sans text-[#9ca8b8]">{shortcut}</kbd>}
        </>
      }
    >
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        className={cn(
          "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
          pressed && "bg-toggled text-toggled-foreground hover:bg-toggled hover:text-toggled-foreground",
          className,
        )}
        {...props}
      >
        <span aria-hidden className={`codicon codicon-${icon}`} />
      </button>
    </Tooltip>
  ),
);
IconButton.displayName = "IconButton";

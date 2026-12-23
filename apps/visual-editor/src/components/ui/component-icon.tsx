import { cn } from "@/lib/utils";

/** Four diamonds: a reusable widget of the project (a component), drawn in the component colour. */
export function ComponentIcon({ className, size = 16 }: { className?: string; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 16 16" className={cn("shrink-0 text-component", className)} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
      <path d="M8 1.5 10.25 3.75 8 6 5.75 3.75z" />
      <path d="M8 10 10.25 12.25 8 14.5 5.75 12.25z" />
      <path d="M3.75 5.75 6 8 3.75 10.25 1.5 8z" />
      <path d="M12.25 5.75 14.5 8 12.25 10.25 10 8z" />
    </svg>
  );
}

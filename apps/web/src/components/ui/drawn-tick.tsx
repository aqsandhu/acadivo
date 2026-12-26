import { cn } from "@/lib/utils";

/** A tick that draws itself: saved, paid, sent, all done. */
export function DrawnTick({ size = 56, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden className={cn("shrink-0", className)}>
      <circle cx="28" cy="28" r="27" className="fill-success/15" />
      <path d="M17 29.5 L25 37 L40 20.5" pathLength={1} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" className="animate-draw-tick stroke-success [stroke-dasharray:1] [stroke-dashoffset:1]" />
    </svg>
  );
}

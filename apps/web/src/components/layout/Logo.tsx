import { cn } from "@/lib/utils";

/** Acadivo mark: an open book forming an "A", in the brand green. */
export function LogoMark({ className, size = 36 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={cn("shrink-0", className)} aria-hidden>
      <rect width="40" height="40" rx="11" fill="hsl(var(--primary))" />
      <path d="M20 9 L31 31 H26.4 L20 17.6 L13.6 31 H9 Z" fill="hsl(var(--primary-foreground))" />
      <path d="M14.5 25.5 C17 24 23 24 25.5 25.5" stroke="hsl(var(--chart-3))" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ className, subtitle }: { className?: string; subtitle?: string | null }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      <div className="min-w-0 leading-tight">
        <p className="text-lg font-extrabold tracking-tight" style={{ fontFamily: "var(--font-sans)" }}>
          Acadivo
        </p>
        {subtitle && <p className="truncate text-xs opacity-70">{subtitle}</p>}
      </div>
    </div>
  );
}

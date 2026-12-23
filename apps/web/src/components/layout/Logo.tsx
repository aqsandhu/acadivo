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

/** The school's own logo when it has one (School settings), otherwise the Acadivo mark. */
export function SchoolMark({ logo, size = 36 }: { logo?: string | null; size?: number }) {
  const src = logo && /^https?:\/\//i.test(logo) ? logo : null;
  if (!src) return <LogoMark size={size} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }} className="shrink-0 bg-white object-contain p-0.5" referrerPolicy="no-referrer" />
  );
}

/** Acadivo wordmark; inside a school the school's own logo (from School settings) replaces the mark. */
export function Logo({ className, subtitle, schoolLogo }: { className?: string; subtitle?: string | null; schoolLogo?: string | null }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <SchoolMark logo={schoolLogo} />
      <div className="min-w-0 leading-tight">
        <p className="text-lg font-extrabold tracking-tight" style={{ fontFamily: "var(--font-sans)" }}>
          Acadivo
        </p>
        {subtitle && <p className="truncate text-xs opacity-70">{subtitle}</p>}
      </div>
    </div>
  );
}

import { useId } from "react";
import { cn } from "@/lib/utils";

/** Acadivo mark: a white "A" on a pine tile with a marigold crossbar that curves like an open page. */
export function LogoMark({ className, size = 36 }: { className?: string; size?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={cn("shrink-0", className)} aria-hidden focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.24" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.04" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11.5" className="fill-[hsl(164_74%_24%)] dark:fill-[hsl(162_60%_29%)]" />
      <rect width="40" height="40" rx="11.5" fill={`url(#${id})`} />
      <path d="M20 9.6L30.6 30.6H26.2L20 18L13.8 30.6H9.4z" fill="#fff" stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
      <path d="M14.3 25.6C17 23.9 23 23.9 25.7 25.6" fill="none" stroke="hsl(var(--marigold))" strokeWidth="2.7" strokeLinecap="round" />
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
        <p className="text-lg font-semibold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
          Acadivo
        </p>
        {subtitle && <p className="truncate text-xs opacity-70">{subtitle}</p>}
      </div>
    </div>
  );
}

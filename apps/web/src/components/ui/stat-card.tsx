import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Skeleton } from "./skeleton";

const tones = {
  primary: "bg-primary/10 text-primary",
  blue: "bg-chart-2/15 text-chart-2",
  amber: "bg-chart-3/15 text-chart-3",
  rose: "bg-chart-4/15 text-chart-4",
  violet: "bg-chart-5/15 text-chart-5",
};

export function StatCard({
  label,
  value,
  icon,
  hint,
  tone = "primary",
  href,
  loading,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  tone?: keyof typeof tones;
  href?: string;
  loading?: boolean;
}) {
  const body = (
    <div className={cn("surface flex items-start gap-4 p-4 sm:p-5", href && "transition-shadow hover:shadow-lift")}>
      {icon && <div className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl [&_svg]:h-5 [&_svg]:w-5", tones[tone])}>{icon}</div>}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        {loading ? <Skeleton className="mt-2 h-7 w-20" /> : <p className="mt-0.5 text-2xl font-bold tracking-tight ltr-nums">{value}</p>}
        {hint && !loading && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return (
    <div className={cn("grid gap-3 sm:gap-4", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-3", cols === 4 && "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4")}>
      {children}
    </div>
  );
}

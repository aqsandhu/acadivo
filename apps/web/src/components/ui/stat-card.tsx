import type { ReactNode } from "react";
import Link from "next/link";
import type { Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "./area-icon";
import { Skeleton } from "./skeleton";

/** Older tone names, mapped to the area colours. New code passes `area`. */
const TONE: Record<"primary" | "blue" | "amber" | "rose" | "violet", Area> = { primary: "pine", blue: "sky", amber: "marigold", rose: "rose", violet: "violet" };

export function StatCard({
  label,
  value,
  icon,
  hint,
  tone = "primary",
  area,
  href,
  loading,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  tone?: keyof typeof TONE;
  area?: Area;
  href?: string;
  loading?: boolean;
}) {
  const a = area ?? TONE[tone];
  const body = (
    <div className={cn("surface relative flex h-full flex-col gap-2.5 overflow-hidden p-4 sm:flex-row sm:items-start sm:gap-3.5 sm:p-5", href && "transition duration-200 hover:-translate-y-0.5 hover:shadow-lift")}>
      {icon && (
        <>
          <AreaIcon area={a} size={36} className="sm:hidden">
            {icon}
          </AreaIcon>
          <AreaIcon area={a} size={44} className="hidden sm:inline-flex">
            {icon}
          </AreaIcon>
        </>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug text-muted-foreground sm:text-sm">{label}</p>
        {loading ? <Skeleton className="mt-2 h-7 w-20" /> : <p className="num-block font-display mt-0.5 text-[21px] font-semibold leading-tight sm:text-2xl">{value}</p>}
        {hint && !loading && <p className="mt-1 text-xs leading-snug text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full rounded-2xl focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Two tiles per row on phones (a third one takes the full row), up to four on wide screens. */
export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return (
    <div className={cn("stagger grid grid-cols-2 gap-2.5 sm:gap-4", cols === 3 && "[&>*:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-3 sm:[&>*:last-child:nth-child(odd)]:col-span-1", cols === 4 && "xl:grid-cols-4")}>
      {children}
    </div>
  );
}

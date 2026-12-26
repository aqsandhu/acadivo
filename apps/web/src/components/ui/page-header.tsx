"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { areaFor, type Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "./area-icon";
import { DocumentTitle } from "./document-title";

/** Page title in the colour of its area (taken from the address unless given). */
export function PageHeader({
  title,
  description,
  actions,
  icon,
  area,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  area?: Area;
  className?: string;
}) {
  const pathname = usePathname();
  return (
    <div className={cn("mb-5 flex flex-col gap-4 sm:mb-7 sm:flex-row sm:items-center sm:justify-between", className)}>
      {typeof title === "string" && <DocumentTitle title={title} />}
      <div className="flex min-w-0 items-center gap-3.5">
        {icon && (
          <AreaIcon area={area ?? areaFor(pathname)} solid size={48}>
            {icon}
          </AreaIcon>
        )}
        <div className="min-w-0">
          {/* Nastaliq draws taller than Latin at the same size: a step smaller keeps the Urdu title level with its 48px icon. */}
          <h1 className="text-[22px] font-semibold leading-tight sm:text-[28px] rtl:text-[20px] rtl:sm:text-[24px]">{title}</h1>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground sm:text-[15px]">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

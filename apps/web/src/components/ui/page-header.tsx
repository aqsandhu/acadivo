"use client";

import { Fragment, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AREA, areaFor, type Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "./area-icon";
import { DocumentTitle } from "./document-title";

/** A quiet arcade (the arched doors of the school in the home page's skyline), drawn in the colour of the area. */
function Arcade({ className }: { className?: string }) {
  const arch = (x: number, w: number, h: number) => `M${x} 96V${96 - h + w / 2}a${w / 2} ${w / 2} 0 0 1 ${w} 0V96z`;
  return (
    <svg aria-hidden viewBox="0 0 320 96" preserveAspectRatio="xMaxYMax slice" className={className} fill="currentColor">
      <path opacity={0.5} d={[0, 46, 92, 138].map((x) => arch(x, 34, 58)).join("")} />
      <path d={arch(190, 52, 88) + arch(254, 34, 58) + arch(298, 34, 58)} />
      <path opacity={0.5} d="M0 30h178v5H0zM248 30h72v5h-72z" />
    </svg>
  );
}

function Band({ area, className }: { area: Area; className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute -inset-x-3 -inset-y-3 -z-10 overflow-hidden rounded-[20px] sm:-inset-x-4 print:hidden", AREA[area].text, className)}>
      <div className="absolute inset-0 bg-gradient-to-r from-current to-transparent opacity-[.08] rtl:bg-gradient-to-l dark:opacity-[.11]" />
      <Arcade className="absolute bottom-0 end-0 h-full w-[320px] max-w-[60%] opacity-[.08] [mask-image:linear-gradient(to_top,black_25%,transparent)] rtl:-scale-x-100 dark:opacity-[.10]" />
    </div>
  );
}

/**
 * Page title in the colour of its area (taken from the address unless given): a soft band of the area's colour with a
 * drawn arcade behind it, and under the title the one to three facts that matter on this page ("30 students · 3 classes").
 */
export function PageHeader({
  title,
  description,
  actions,
  icon,
  area,
  facts,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  area?: Area;
  /** One to three short facts about what is on this page. Empty entries are left out. */
  facts?: ReactNode[];
  className?: string;
}) {
  const pathname = usePathname();
  const a = area ?? areaFor(pathname);
  const shown = (facts ?? []).filter((f) => f !== null && f !== undefined && f !== false && f !== "");
  return (
    <div className={cn("relative isolate mb-5 flex flex-col gap-4 sm:mb-7 sm:flex-row sm:items-center sm:justify-between", className)}>
      {typeof title === "string" && <DocumentTitle title={title} />}
      {/* The band reaches a little past the text into the page's own padding, so it costs no height. On phones it lies behind the title only. */}
      <Band area={a} className="hidden sm:block" />
      <div className="relative flex min-w-0 items-center gap-3.5">
        <Band area={a} className="sm:hidden" />
        {icon && (
          <AreaIcon area={a} solid size={48}>
            {icon}
          </AreaIcon>
        )}
        <div className="min-w-0">
          {/* Nastaliq draws taller than Latin at the same size: a step smaller keeps the Urdu title level with its 48px icon. */}
          <h1 className="text-[22px] font-semibold leading-tight sm:text-[28px] rtl:text-[20px] rtl:sm:text-[24px]">{title}</h1>
          {description && <p className={cn("mt-0.5 max-w-2xl text-sm text-muted-foreground sm:text-[15px]", shown.length > 0 && "hidden sm:block")}>{description}</p>}
          {shown.length > 0 && (
            <p data-testid="page-facts" className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-foreground/80 sm:text-sm">
              {shown.map((f, i) => (
                <Fragment key={i}>
                  {i > 0 && <span aria-hidden className={cn("h-1 w-1 shrink-0 rounded-full", AREA[a].bar)} />}
                  <span>{f}</span>
                </Fragment>
              ))}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

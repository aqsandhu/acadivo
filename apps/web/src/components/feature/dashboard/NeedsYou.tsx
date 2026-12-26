"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AreaIcon } from "@/components/ui/area-icon";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Skeleton } from "@/components/ui/skeleton";

export interface NeedItem {
  key: string;
  area: Area;
  icon: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  href: string;
  /** Word on the button-like end of the row, e.g. "Mark now". */
  action?: ReactNode;
}

/**
 * "What needs you now": the first block of every home screen. Whole rows are tappable.
 * When nothing waits it says so in one calm line instead of a row of empty cards.
 */
export function NeedsYou({ items, loading, title, allDone }: { items: NeedItem[]; loading?: boolean; title?: ReactNode; allDone?: ReactNode }) {
  const { t } = useI18n();
  if (loading) {
    return (
      <section className="surface space-y-3 p-4" aria-busy>
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </section>
    );
  }
  if (items.length === 0) {
    return (
      <section className="surface flex items-center gap-3 p-4" data-testid="needs-you-clear">
        <DrawnTick size={36} />
        <p className="font-medium">{allDone ?? t("dash.allDone")}</p>
      </section>
    );
  }
  return (
    <section className="surface overflow-hidden" data-testid="needs-you" aria-labelledby="needs-you-title">
      <h2 id="needs-you-title" className="px-4 pb-1 pt-4 text-base font-semibold sm:px-5">
        {title ?? t("dash.needsYou")}
      </h2>
      <ul className="divide-y">
        {items.map((it) => (
          <li key={it.key}>
            <Link href={it.href} className="group flex min-h-[64px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 sm:px-5">
              <AreaIcon area={it.area} size={42}>
                {it.icon}
              </AreaIcon>
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug">{it.title}</span>
                {it.hint && <span className="mt-0.5 block text-[13px] text-muted-foreground">{it.hint}</span>}
              </span>
              {it.action ? (
                <span className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground transition-transform group-active:scale-95">{it.action}</span>
              ) : (
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

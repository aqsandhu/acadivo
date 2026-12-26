"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "./button";

export function Pagination({ page, totalPages, total, onPage }: { page: number; totalPages: number; total?: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  if (totalPages <= 1 && !total) return null;
  const count = total !== undefined ? <span className="text-muted-foreground">{t("common.showing", { count: total })}</span> : <span />;
  // Everything fits on one page: only say how many there are, no dead "Page 1 of 1" arrows.
  if (totalPages <= 1) return <div className="border-t px-4 py-3 text-sm">{count}</div>;
  return (
    <nav aria-label={t("shell.pagination")} className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm">
      {count}
      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="icon-sm" className="h-10 w-10 rounded-full" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t("common.previous")}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <span className="min-w-[5.5rem] px-1 text-center font-medium text-muted-foreground ltr-nums" aria-live="polite">
          {t("common.page", { page, pages: Math.max(1, totalPages) })}
        </span>
        <Button variant="outline" size="icon-sm" className="h-10 w-10 rounded-full" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label={t("common.next")}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>
    </nav>
  );
}

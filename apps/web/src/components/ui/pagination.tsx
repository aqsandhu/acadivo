"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "./button";

export function Pagination({ page, totalPages, total, onPage }: { page: number; totalPages: number; total?: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  if (totalPages <= 1 && !total) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
      <span className="text-muted-foreground">{total !== undefined ? t("common.showing", { count: total }) : ""}</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t("common.previous")}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <span className="text-muted-foreground ltr-nums">{t("common.page", { page, pages: Math.max(1, totalPages) })}</span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label={t("common.next")}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>
    </nav>
  );
}

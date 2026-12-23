"use client";

import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { DocumentTitle } from "@/components/ui/document-title";

/** Friendly dashboard header: greeting, today's date and quick actions. */
export function Hero({ subtitle, actions, children }: { subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const f = useFormat();
  const h = new Date().getHours();
  const key = h < 12 ? "shell.greetingMorning" : h < 17 ? "shell.greetingAfternoon" : "shell.greetingEvening";
  return (
    <section className="relative mb-6 overflow-hidden rounded-2xl border bg-card p-5 shadow-soft sm:p-7">
      <DocumentTitle title={t("nav.dashboard")} />
      <div className="absolute inset-0 bg-hero" aria-hidden />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-primary">{f.longDay(new Date())}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{t(key, { name: user?.firstName ?? "" })}</h1>
          {subtitle && <p className="mt-1.5 max-w-xl text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children && <div className="relative mt-5">{children}</div>}
    </section>
  );
}

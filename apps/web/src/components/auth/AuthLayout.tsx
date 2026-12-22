"use client";

import type { ReactNode } from "react";
import { BellRing, CalendarCheck, ShieldCheck, Wallet } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Logo } from "@/components/layout/Logo";
import { LanguageToggle, ThemeToggle } from "@/components/layout/ThemeToggle";

export function AuthLayout({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const features = [
    { icon: BellRing, text: t("auth.featureMessaging") },
    { icon: CalendarCheck, text: t("auth.featureAttendance") },
    { icon: Wallet, text: t("auth.featureFees") },
  ];
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-sidebar p-12 text-sidebar-foreground lg:flex lg:flex-col">
        <div className="absolute -start-24 -top-24 h-96 w-96 rounded-full bg-primary/30 blur-3xl" aria-hidden />
        <div className="absolute -bottom-32 end-0 h-96 w-96 rounded-full bg-chart-2/20 blur-3xl" aria-hidden />
        <Logo className="relative" />
        <div className="relative mt-auto max-w-md">
          <h2 className="text-4xl font-bold leading-tight tracking-tight">{t("auth.welcome")}</h2>
          <p className="mt-4 text-lg text-sidebar-foreground/75">{t("app.tagline")}</p>
          <ul className="mt-10 space-y-4">
            {features.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10">
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="font-medium">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-12 flex items-center gap-2 text-sm text-sidebar-muted">
          <ShieldCheck className="h-4 w-4" aria-hidden /> {t("auth.secureNote")}
        </p>
      </section>
      <section className="flex flex-col bg-hero">
        <div className="flex items-center justify-between p-4 sm:p-6">
          <Logo className="lg:invisible" />
          <div className="flex items-center gap-1">
            <LanguageToggle />
            <ThemeToggle />
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center px-4 pb-16 sm:px-6">
          <div className="w-full max-w-[420px]">
            <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-2 text-muted-foreground">{subtitle}</p>}
            <div className="mt-8">{children}</div>
          </div>
        </div>
      </section>
    </div>
  );
}

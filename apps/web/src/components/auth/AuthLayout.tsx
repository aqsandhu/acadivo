"use client";

import type { ReactNode } from "react";
import { BellRing, CalendarCheck, ShieldCheck, Wallet } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Logo } from "@/components/layout/Logo";
import { LanguageToggle, ThemeToggle } from "@/components/layout/ThemeToggle";
import { SchoolSky } from "@/components/art/SchoolSky";

/**
 * Public pages (log in, set / forgot / reset password): the school under today's sky as a tall
 * panel on desktop and as a header on phones, then a short title and the form on a card.
 * `aside` is a second card under the form (the "First time here?" path on the login page).
 */
export function AuthLayout({ title, subtitle, children, aside }: { title: ReactNode; subtitle?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const { t } = useI18n();
  const features = [
    { icon: BellRing, text: t("auth.featureMessaging") },
    { icon: CalendarCheck, text: t("auth.featureAttendance") },
    { icon: Wallet, text: t("auth.featureFees") },
  ];
  return (
    <div className="relative grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative isolate hidden overflow-hidden p-12 text-white lg:flex lg:flex-col">
        <SchoolSky variant="panel" />
        <div aria-hidden className="absolute inset-x-0 top-0 h-[66%] bg-gradient-to-b from-[hsl(192_62%_9%/0.62)] via-[hsl(192_62%_9%/0.4)] via-70% to-transparent" />
        <Logo className="relative" />
        <div className="relative mt-[8vh] max-w-lg [text-shadow:0_1px_2px_hsl(192_62%_9%/0.4)]">
          <h2 className="font-display text-[40px] font-semibold leading-tight tracking-tight">{t("auth.welcome")}</h2>
          <p className="mt-3 max-w-md text-lg text-white">{t("app.tagline")}</p>
          <ul className="mt-7 flex flex-wrap gap-2.5 [text-shadow:none]">
            {features.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-2 rounded-full border border-white/25 bg-[hsl(192_62%_9%/0.42)] py-2 pe-4 ps-3 text-sm font-medium backdrop-blur-md">
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-6 flex items-center gap-2 text-sm text-white">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden /> {t("auth.secureNote")}
          </p>
        </div>
      </section>

      <section className="relative flex min-w-0 flex-col">
        {/* phones and tablets: the scene as a header */}
        <div className="relative isolate h-[176px] shrink-0 overflow-hidden p-4 text-white sm:h-[220px] sm:p-6 lg:hidden">
          <SchoolSky variant="header" />
          <div aria-hidden className="absolute inset-x-0 top-0 h-3/4 bg-gradient-to-b from-[hsl(192_62%_9%/0.5)] to-transparent" />
          <Logo className="relative [text-shadow:0_1px_2px_hsl(192_62%_9%/0.4)]" />
        </div>
        <div className="absolute end-3 top-3 z-10 flex items-center gap-0.5 rounded-full bg-card/90 p-0.5 shadow-soft backdrop-blur-md sm:end-5 sm:top-5 lg:bg-transparent lg:shadow-none lg:backdrop-blur-none">
          <LanguageToggle className="rounded-full" />
          <ThemeToggle className="rounded-full" />
        </div>
        <div className="relative -mt-7 flex flex-1 justify-center rounded-t-3xl bg-background px-4 pb-12 pt-7 sm:px-6 lg:mt-0 lg:items-center lg:rounded-none lg:py-20">
          <div className="w-full max-w-[440px]">
            <h1 className="font-display text-[26px] font-semibold tracking-tight sm:text-3xl">{title}</h1>
            {subtitle && <p className="mt-1.5 text-muted-foreground">{subtitle}</p>}
            <div className="surface mt-6 p-5 sm:p-7">{children}</div>
            {aside && <div className="mt-4">{aside}</div>}
          </div>
        </div>
      </section>
    </div>
  );
}

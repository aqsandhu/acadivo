"use client";

import Link from "next/link";
import { Home } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/Logo";
import { SchoolSky } from "@/components/art/SchoolSky";
import { Spot } from "@/components/art/Spot";

export default function NotFound() {
  const { t } = useI18n();
  const { user } = useAuth();
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="relative isolate h-[38dvh] min-h-[200px] shrink-0 overflow-hidden p-4 text-white sm:p-6">
        <SchoolSky variant="header" />
        <div aria-hidden className="absolute inset-x-0 top-0 h-2/3 bg-gradient-to-b from-[hsl(192_62%_9%/0.5)] to-transparent" />
        <Logo className="relative [text-shadow:0_1px_2px_hsl(192_62%_9%/0.4)]" />
      </div>
      <main className="relative -mt-7 flex flex-1 flex-col items-center gap-3 rounded-t-3xl bg-background px-6 pb-12 pt-8 text-center">
        <Spot name="search" area="pine" size={140} />
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{t("shell.notFoundTitle")}</h1>
        <p className="max-w-sm text-muted-foreground">{t("shell.notFoundBody")}</p>
        <Button asChild size="lg" className="mt-2">
          <Link href={user ? homeFor(user.role) : "/login"}>
            <Home aria-hidden /> {user ? t("shell.goHome") : t("auth.loginButton")}
          </Link>
        </Button>
      </main>
    </div>
  );
}

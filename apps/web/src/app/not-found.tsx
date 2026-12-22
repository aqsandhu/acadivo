"use client";

import Link from "next/link";
import { Compass } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  const { t } = useI18n();
  const { user } = useAuth();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Compass className="h-8 w-8" aria-hidden />
      </span>
      <h1 className="text-2xl font-bold">{t("shell.notFoundTitle")}</h1>
      <p className="text-muted-foreground">{t("shell.notFoundBody")}</p>
      <Button asChild>
        <Link href={user ? homeFor(user.role) : "/login"}>{t("shell.goHome")}</Link>
      </Button>
    </div>
  );
}

"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Home, RotateCw } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";
import { Spot } from "@/components/art/Spot";

/** A part of the site could not be fetched: usually a new version went live while this tab was open. */
export function isStaleBuild(error: Error | null | undefined): boolean {
  return !!error && (error.name === "ChunkLoadError" || /Loading (CSS )?chunk|Failed to load chunk|Failed to fetch dynamically imported module|error loading dynamically imported module/i.test(error.message || ""));
}

/**
 * Shown when a page breaks while it is being drawn. The person gets plain words and two ways on
 * ("Try again", "Go to my dashboard"), never the program's own English error text.
 */
export function RouteCrash({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const stale = isStaleBuild(error);
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center" data-testid="route-crash">
      <Spot tone="destructive" size={116} name="oops" />
      <h1 className="font-display text-xl font-semibold">{t("common.errorTitle")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t(stale ? "shell.crashStale" : "shell.crashBody")}</p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        {/* A stale tab needs the new files: a full reload, not a second try with the old ones. */}
        <Button onClick={() => (stale ? window.location.reload() : reset())}>
          <RotateCw aria-hidden /> {t(stale ? "shell.crashReload" : "common.retry")}
        </Button>
        <Button asChild variant="outline">
          <Link href={user ? homeFor(user.role) : "/login"}>
            <Home aria-hidden /> {user ? t("shell.goHome") : t("auth.loginButton")}
          </Link>
        </Button>
      </div>
    </div>
  );
}

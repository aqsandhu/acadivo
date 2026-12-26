"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      aria-label={dark ? t("common.lightMode") : t("common.darkMode")}
      title={dark ? t("common.lightMode") : t("common.darkMode")}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {dark ? <Sun className="!h-5 !w-5" /> : <Moon className="!h-5 !w-5" />}
    </Button>
  );
}

/** `compact`: on a phone show "EN" instead of "English" (the app bar needs the room for the school name). */
export function LanguageToggle({ className, compact }: { className?: string; compact?: boolean }) {
  const { t, toggleLocale, locale } = useI18n();
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      onClick={toggleLocale}
      lang={locale === "en" ? "ur" : "en"}
      aria-label={t("common.switchLanguage")}
    >
      {locale === "en" ? (
        <span className="font-urdu-word text-base leading-none">اردو</span>
      ) : !compact ? (
        <span className="font-sans">English</span>
      ) : (
        <span className="font-sans">
          <span className="sm:hidden" aria-hidden>
            EN
          </span>
          <span className="max-sm:sr-only">English</span>
        </span>
      )}
    </Button>
  );
}

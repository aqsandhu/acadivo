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

export function LanguageToggle({ className }: { className?: string }) {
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
      <span className={locale === "en" ? "font-urdu-word text-base leading-none" : "font-sans"}>{locale === "en" ? "اردو" : "English"}</span>
    </Button>
  );
}

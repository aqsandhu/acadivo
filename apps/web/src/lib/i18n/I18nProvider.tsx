"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { interpolate, lookup, type KeysOf, type Locale, type Tree } from "./core";
import { messages, type Messages } from "./messages";

export type TKey = KeysOf<Messages>;
export type TFn = (key: TKey, vars?: Record<string, string | number>) => string;

interface I18nValue {
  locale: Locale;
  dir: "ltr" | "rtl";
  setLocale: (l: Locale) => void;
  toggleLocale: () => void;
  t: TFn;
  /** Translate a dynamic key (e.g. an enum value); falls back to the raw value, humanised. */
  tx: (key: string, fallback?: string) => string;
}

const STORAGE_KEY = "acadivo.locale";
const URDU_FONT_ID = "acadivo-urdu-font";

export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  const pair = lookup(messages as unknown as Tree, key);
  if (!pair) return key;
  return interpolate(locale === "ur" ? pair[1] : pair[0], vars);
}

function humanise(v: string): string {
  return v
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** Load the Nastaliq font only when Urdu is used (keeps first load light). */
function ensureUrduFont() {
  if (typeof document === "undefined" || document.getElementById(URDU_FONT_ID)) return;
  const link = document.createElement("link");
  link.id = URDU_FONT_ID;
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap";
  document.head.appendChild(link);
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children, initialLocale = "en" }: { children: ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "ur" || saved === "en") setLocaleState(saved);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.lang = locale === "ur" ? "ur" : "en";
    el.dir = locale === "ur" ? "rtl" : "ltr";
    if (locale === "ur") ensureUrduFont();
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      window.localStorage.setItem(STORAGE_KEY, l);
      document.cookie = `acadivo_locale=${l}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax`;
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<I18nValue>(() => {
    const t: TFn = (key, vars) => translate(locale, key, vars);
    const tx = (key: string, fallback?: string) => {
      const pair = lookup(messages as unknown as Tree, key);
      if (pair) return locale === "ur" ? pair[1] : pair[0];
      const last = fallback ?? key.split(".").pop() ?? key;
      return humanise(last);
    };
    return {
      locale,
      dir: locale === "ur" ? "rtl" : "ltr",
      setLocale,
      toggleLocale: () => setLocale(locale === "ur" ? "en" : "ur"),
      t,
      tx,
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // Allows components to render in isolation (tests) with English.
    const t: TFn = (key, vars) => translate("en", key, vars);
    return {
      locale: "en",
      dir: "ltr",
      setLocale: () => undefined,
      toggleLocale: () => undefined,
      t,
      tx: (key, fallback) => {
        const pair = lookup(messages as unknown as Tree, key);
        return pair ? pair[0] : humanise(fallback ?? key.split(".").pop() ?? key);
      },
    };
  }
  return ctx;
}

export const useT = () => useI18n().t;

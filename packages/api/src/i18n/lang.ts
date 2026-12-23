/**
 * @file src/i18n/lang.ts
 * @description The two languages of Acadivo and how the API picks one.
 *
 *  - A person's saved language is `User.language` ("en" | "ur"; default "en").
 *  - A request's language: the app's `Accept-Language` header when it names Urdu or English
 *    (the web and mobile apps send their UI language), otherwise the signed-in user's saved
 *    language, otherwise English.
 */

import type { Request } from "express";

export type Lang = "en" | "ur";
export const LANGS: readonly Lang[] = ["en", "ur"];
export const DEFAULT_LANG: Lang = "en";

/** "ur", "ur-PK", "urdu", "Urdu" → "ur"; anything else → "en". */
export function normalizeLang(value: unknown): Lang {
  if (typeof value !== "string") return DEFAULT_LANG;
  const v = value.trim().toLowerCase();
  return v === "ur" || v.startsWith("ur-") || v.startsWith("ur_") || v === "urdu" ? "ur" : "en";
}

/**
 * The language the header asks for, or undefined when it names neither Urdu nor English.
 * Honours q-values ("en;q=0.4, ur" → ur).
 */
export function headerLang(header: string | string[] | undefined | null): Lang | undefined {
  const raw = Array.isArray(header) ? header.join(",") : header;
  if (!raw || typeof raw !== "string") return undefined;
  const tags = raw
    .split(",")
    .map((part, i) => {
      const [tag, ...rest] = part.trim().split(";");
      const qPart = rest.find((r) => r.trim().startsWith("q="));
      const q = qPart ? Number(qPart.trim().slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((t) => t.tag && t.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const t of tags) {
    const primary = t.tag.split(/[-_]/)[0];
    if (primary === "ur") return "ur";
    if (primary === "en") return "en";
  }
  return undefined;
}

/**
 * True when the header is exactly an app language code ("ur" / "en"), as the Acadivo web and
 * mobile apps send it. Browsers send lists like "en-US,en;q=0.9", which say nothing about the
 * language picked inside the app, so those never change a saved language.
 */
export function isAppLanguageHeader(header: string | string[] | undefined | null): Lang | undefined {
  if (typeof header !== "string") return undefined;
  const v = header.trim().toLowerCase();
  return v === "ur" || v === "en" ? v : undefined;
}

/** The language of a request (see the file comment). */
export function requestLang(req: Pick<Request, "headers"> & { user?: { language?: string } }): Lang {
  return headerLang(req.headers?.["accept-language"]) ?? (req.user?.language ? normalizeLang(req.user.language) : DEFAULT_LANG);
}

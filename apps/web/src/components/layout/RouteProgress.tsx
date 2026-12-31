"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useI18n } from "@/lib/i18n/I18nProvider";

/** A fast page never shows the line; a slow one shows it soon enough to say "your tap was taken". */
const SHOW_AFTER_MS = 120;
/** Never left running: a navigation that was called off (dialog asked "save first?", server down) ends the line. */
const GIVE_UP_MS = 20_000;

/** The in-app page a click on this link opens, or null (same page, new tab, download, another site). */
export function linkTarget(e: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target">, here: Pick<Location, "origin" | "pathname" | "search" | "href">): string | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  let url: URL;
  try {
    url = new URL(a.getAttribute("href") ?? "", here.href);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname === here.pathname && url.search === here.search) return null;
  return url.pathname + url.search;
}

/**
 * A thin moving line under the top bar from the moment a link is tapped until its page is there.
 * On a slow connection the old page stays on screen while the new one loads; without this line a
 * tap on the menu looked as if nothing had happened.
 */
export function RouteProgress() {
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  const { t } = useI18n();
  const [waiting, setWaiting] = useState(false);
  const [visible, setVisible] = useState(false);

  // The page (or its address) changed: we have arrived.
  useEffect(() => {
    setWaiting(false);
  }, [pathname, search]);

  useEffect(() => {
    // Bubble phase on purpose: a click the unsaved-work guard stopped never gets here.
    const onClick = (e: MouseEvent) => {
      if (linkTarget(e, window.location)) setWaiting(true);
    };
    const stop = () => setWaiting(false);
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", stop);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", stop);
    };
  }, []);

  useEffect(() => {
    if (!waiting) return setVisible(false);
    const show = window.setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    const giveUp = window.setTimeout(() => setWaiting(false), GIVE_UP_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(giveUp);
    };
  }, [waiting]);

  if (!visible) return null;
  return (
    <div role="progressbar" aria-label={t("common.loading")} data-nav-pending className="pointer-events-none absolute inset-x-0 -bottom-px h-[3px] overflow-hidden bg-primary/15">
      <span className="route-progress block h-full w-2/5 rounded-full bg-primary" />
    </div>
  );
}

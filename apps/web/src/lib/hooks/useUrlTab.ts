"use client";

import { useCallback, useEffect, useState } from "react";

/** The tab named in the address (?tab=…), when it is one this page has; otherwise null. */
export function tabFromUrl<T extends string>(search: string, allowed: readonly T[], key = "tab"): T | null {
  const wanted = new URLSearchParams(search).get(key);
  return wanted !== null && (allowed as readonly string[]).includes(wanted) ? (wanted as T) : null;
}

/** The address with the tab written in; the first tab leaves the address clean. */
export function urlWithTab(href: string, tab: string, fallback: string, key = "tab"): string {
  const url = new URL(href);
  if (tab === fallback) url.searchParams.delete(key);
  else url.searchParams.set(key, tab);
  return url.pathname + url.search + url.hash;
}

/**
 * A page's open tab, remembered in the address as ?tab=…: a reload, a shared link and the back
 * button all come back to the same tab instead of the first one. Works like useState.
 *
 * The address is read after the first paint (the server cannot see it for a signed-in page),
 * and written with replaceState so switching tabs does not fill the browser history.
 */
export function useUrlTab<T extends string>(fallback: T, allowed: readonly T[], key = "tab"): [T, (v: T) => void] {
  const [tab, setTabState] = useState<T>(fallback);
  const allowedKey = allowed.join("|");

  useEffect(() => {
    const list = allowedKey.split("|") as T[];
    const read = () => {
      const wanted = tabFromUrl(window.location.search, list, key);
      if (wanted) setTabState(wanted);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [allowedKey, key]);

  const setTab = useCallback(
    (v: T) => {
      setTabState(v);
      if (typeof window === "undefined") return;
      const next = urlWithTab(window.location.href, v, fallback, key);
      if (next !== window.location.pathname + window.location.search + window.location.hash) {
        window.history.replaceState(window.history.state, "", next);
      }
    },
    [fallback, key],
  );

  return [tab, setTab];
}

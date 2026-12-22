"use client";
/**
 * Load a client-only module after the page is interactive (browser idle), or at once when the
 * user shows intent (hover / focus / tap). Keeps rarely-opened widgets — menus, popovers — out
 * of the first-load JavaScript, which matters on slow mobile internet.
 */
import { useCallback, useEffect, useRef, useState } from "react";

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

export function useDeferredImport<T>(load: () => Promise<T>): [T | null, () => void] {
  const [mod, setMod] = useState<T | null>(null);
  const started = useRef(false);
  const loadRef = useRef(load);
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;
    loadRef.current().then(
      (m) => setMod(() => m),
      () => {
        started.current = false; // network hiccup: try again on the next intent
      }
    );
  }, []);
  useEffect(() => {
    const w = window as IdleWindow;
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(start, { timeout: 5000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(start, 2500);
    return () => window.clearTimeout(id);
  }, [start]);
  return [mod, start];
}

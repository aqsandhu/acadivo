"use client";
import { useEffect } from "react";

const SUFFIX = " · Acadivo";

/** Titles asked for by the pages on screen, oldest first: the newest one is the tab's title. */
const wanted: Array<{ id: number; title: string }> = [];
let nextId = 1;
let observer: MutationObserver | null = null;

function apply() {
  const top = wanted[wanted.length - 1];
  if (top && document.title !== top.title) document.title = top.title;
}

/**
 * The framework writes its own <title> ("Acadivo") again after a move from one page to the next,
 * sometimes after the page has already named itself. Watch the head and put the page's name back.
 */
function watch() {
  if (observer || typeof MutationObserver === "undefined") return;
  observer = new MutationObserver(apply);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
}

/** Sets the browser tab title ("Fees · Acadivo") from a client page's heading. */
export function DocumentTitle({ title }: { title: string }) {
  useEffect(() => {
    const clean = title.trim();
    if (!clean) return;
    const entry = { id: nextId++, title: `${clean}${SUFFIX}` };
    const before = document.title;
    wanted.push(entry);
    watch();
    apply();
    return () => {
      const at = wanted.findIndex((w) => w.id === entry.id);
      if (at >= 0) wanted.splice(at, 1);
      if (wanted.length > 0) apply();
      else {
        observer?.disconnect();
        observer = null;
        // Nothing names the tab any more (a page without a heading comes next): what was there before.
        if (document.title === entry.title) document.title = before;
      }
    };
  }, [title]);
  return null;
}

"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";

const FADE = 36;
const CHOSEN = '[aria-pressed="true"],[aria-checked="true"],[aria-selected="true"],[aria-current]';

/** Which sides of a sideways-scrolling strip still hide something ("start" follows the reading direction). */
export function moreSides(scrollLeft: number, scrollWidth: number, clientWidth: number) {
  const max = scrollWidth - clientWidth;
  const pos = Math.abs(scrollLeft); // negative in RTL
  return { start: max > 4 && pos > 4, end: max > 4 && pos < max - 4 };
}

/** The mask that melts the strip away on the sides with more to see. Works on any background, in both themes. */
export function fadeMask(more: { start: boolean; end: boolean }, rtl: boolean): CSSProperties | undefined {
  if (!more.start && !more.end) return undefined;
  const left = rtl ? more.end : more.start;
  const right = rtl ? more.start : more.end;
  const image = `linear-gradient(to right, ${left ? "transparent" : "#000"} 0, #000 ${FADE}px, #000 calc(100% - ${FADE}px), ${right ? "transparent" : "#000"} 100%)`;
  return { maskImage: image, WebkitMaskImage: image };
}

/**
 * The scrolling part of a row of chips, tabs or days. When the row does not fit, the edge with more
 * content fades softly (so nothing looks cut off), the fade goes away at the end, and the chosen
 * item (aria-pressed / aria-checked / aria-selected) is brought into view. Rows that fit or wrap are
 * left exactly as they are. The caller's classes decide the layout (flex, overflow-x-auto …).
 */
export function ScrollRow({ style, onScroll, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ start: false, end: false });
  const [rtl, setRtl] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = moreSides(el.scrollLeft, el.scrollWidth, el.clientWidth);
    setMore((m) => (m.start === next.start && m.end === next.end ? m : next));
    setRtl(getComputedStyle(el).direction === "rtl");
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [measure, children]);

  // Bring the chosen item into the strip (never scrolls the page itself). Instant on first paint.
  // Only when the choice changes: a re-render must not pull the strip back from where the user scrolled it.
  const first = useRef(true);
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    const chosen = el.querySelector<HTMLElement>(CHOSEN);
    if (!chosen || chosen === last.current) return;
    last.current = chosen;
    const box = el.getBoundingClientRect();
    const item = chosen.getBoundingClientRect();
    if (item.left >= box.left + FADE && item.right <= box.right - FADE) {
      first.current = false;
      return;
    }
    const left = el.scrollLeft + (item.left - box.left) - (box.width - item.width) / 2;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo?.({ left, behavior: first.current || reduce ? "auto" : "smooth" });
    first.current = false;
    measure();
  });

  return (
    <div
      ref={ref}
      {...rest}
      onScroll={(e) => {
        measure();
        onScroll?.(e);
      }}
      style={{ ...style, ...fadeMask(more, rtl) }}
    >
      {children}
    </div>
  );
}

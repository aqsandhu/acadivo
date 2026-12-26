"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TabItem<V extends string = string> {
  value: V;
  label: ReactNode;
  count?: number;
  /** Small icon before the label. */
  icon?: ReactNode;
}

/**
 * Accessible segmented tabs (arrow keys move between tabs). When the tabs do not fit, the strip
 * scrolls sideways: a soft fade on the edge says there is more, the chosen tab always slides into
 * view, and on phones the strip snaps tab by tab.
 */
export function Tabs<V extends string>({
  items,
  value,
  onChange,
  className,
  label,
}: {
  items: TabItem<V>[];
  value: V;
  onChange: (v: V) => void;
  className?: string;
  label?: string;
}) {
  const id = useId();
  const strip = useRef<HTMLDivElement | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [more, setMore] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft); // negative in RTL
    setMore((m) => {
      const next = { start: pos > 4, end: pos < max - 4 };
      return next.start === m.start && next.end === m.end ? m : next;
    });
  }, []);

  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, items.length]);

  // Bring the chosen tab to the middle of the strip (never scrolls the page itself).
  const index = items.findIndex((it) => it.value === value);
  const first = useRef(true);
  useEffect(() => {
    const el = strip.current;
    const btn = refs.current[index];
    if (!el || !btn || el.scrollWidth <= el.clientWidth) return;
    const left = btn.offsetLeft - (el.clientWidth - btn.offsetWidth) / 2;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo?.({ left, behavior: first.current || reduce ? "auto" : "smooth" });
    first.current = false;
  }, [index]);

  const onKey = (e: KeyboardEvent, i: number) => {
    const dirRtl = document.documentElement.dir === "rtl";
    let next = i;
    if (e.key === (dirRtl ? "ArrowLeft" : "ArrowRight")) next = (i + 1) % items.length;
    else if (e.key === (dirRtl ? "ArrowRight" : "ArrowLeft")) next = (i - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next]!.value);
  };

  const fade = "pointer-events-none absolute inset-y-0 z-[1] w-9 from-[hsl(var(--muted))] via-[hsl(var(--muted)/0.85)] to-transparent transition-opacity duration-200";
  return (
    <div className={cn("relative inline-flex max-w-full overflow-hidden rounded-[14px] bg-muted", className)}>
      <div
        ref={strip}
        role="tablist"
        aria-label={label}
        onScroll={measure}
        className="relative flex max-w-full snap-x snap-proximity gap-1 overflow-x-auto overscroll-x-contain scroll-px-8 p-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((it, i) => {
          const selected = it.value === value;
          return (
            <button
              key={it.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              id={`${id}-${it.value}`}
              role="tab"
              type="button"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => onKey(e, i)}
              onClick={() => onChange(it.value)}
              className={cn(
                // 44px on touch screens, a little lower where a mouse points precisely. Tall enough for Urdu.
                "inline-flex min-h-11 shrink-0 snap-center items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:min-h-10 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0",
                selected ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {it.icon}
              {it.label}
              {it.count !== undefined && (
                <span className={cn("rounded-full px-1.5 text-xs ltr-nums", selected ? "bg-primary/10 text-[hsl(var(--primary-ink))]" : "bg-background/60")}>{it.count}</span>
              )}
            </button>
          );
        })}
      </div>
      <span aria-hidden className={cn(fade, "start-0 bg-gradient-to-r rtl:bg-gradient-to-l", more.start ? "opacity-100" : "opacity-0")} />
      <span aria-hidden className={cn(fade, "end-0 bg-gradient-to-l rtl:bg-gradient-to-r", more.end ? "opacity-100" : "opacity-0")} />
    </div>
  );
}

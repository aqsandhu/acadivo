"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { ScrollRow } from "./scroll-row";

/**
 * Multi-select as toggle chips (big tap targets, works well on phones). A caller that keeps the chips
 * on one scrolling line gets a soft fade on the edge with more chips, and the chosen chip in view.
 */
export function ChipGroup<V extends string>({
  options,
  value,
  onChange,
  label,
  single,
  className,
}: {
  options: { value: V; label: string }[];
  value: V[];
  onChange: (v: V[]) => void;
  label?: string;
  single?: boolean;
  className?: string;
}) {
  const toggle = (v: V) => {
    if (single) return onChange([v]);
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  };
  return (
    <ScrollRow role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(o.value)}
            className={cn(
              "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition duration-150 active:scale-[0.97] [@media(pointer:coarse)]:min-h-11",
              on ? "border-primary bg-primary text-primary-foreground shadow-soft dark:shadow-none" : "border-border bg-card text-foreground/85 hover:border-primary/40 hover:bg-primary/[.05]"
            )}
          >
            {on && <Check className="h-4 w-4 animate-in zoom-in-50 duration-150" strokeWidth={2.5} aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </ScrollRow>
  );
}

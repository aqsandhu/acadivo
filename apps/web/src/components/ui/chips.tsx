"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** Multi-select as toggle chips (big tap targets, works well on phones). */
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
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(o.value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
              on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
            )}
          >
            {on && <Check className="h-3.5 w-3.5" aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

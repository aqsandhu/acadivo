"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}

export function Switch({ checked, onCheckedChange, className, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        // 52x30 track; the invisible ::before widens the touch area to 44px high.
        "relative inline-flex h-[30px] w-[52px] shrink-0 cursor-pointer items-center rounded-full p-[3px] transition-colors duration-200 before:absolute before:-inset-x-1 before:-inset-y-[7px] before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-primary" : "bg-input",
        className
      )}
      {...props}
    >
      <span
        className={cn(
          "pointer-events-none flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-[0_1px_3px_hsl(var(--shadow-color)/0.35)] transition-transform duration-200 ease-out",
          checked ? "translate-x-[22px] rtl:-translate-x-[22px]" : "translate-x-0"
        )}
      >
        <svg viewBox="0 0 12 12" aria-hidden className={cn("h-3 w-3 text-primary transition-opacity duration-150", checked ? "opacity-100" : "opacity-0")}>
          <path d="M2.5 6.4l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </button>
  );
}

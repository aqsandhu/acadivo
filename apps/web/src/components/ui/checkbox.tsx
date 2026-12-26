import * as React from "react";
import { cn } from "@/lib/utils";

export const Checkbox = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="checkbox"
      className={cn("h-[22px] w-[22px] shrink-0 cursor-pointer rounded-md border-input accent-[hsl(var(--primary))] transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-60", className)}
      {...props}
    />
  )
);
Checkbox.displayName = "Checkbox";

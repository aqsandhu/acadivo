import * as React from "react";
import { cn } from "@/lib/utils";

export const Checkbox = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="checkbox"
      className={cn("h-5 w-5 shrink-0 cursor-pointer rounded border-input accent-[hsl(var(--primary))] disabled:cursor-not-allowed", className)}
      {...props}
    />
  )
);
Checkbox.displayName = "Checkbox";

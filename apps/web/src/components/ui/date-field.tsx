"use client";

import * as React from "react";
import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { inputClass } from "./input";

export interface DateFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue"> {
  /** The day as YYYY-MM-DD ("" when empty), exactly like a native date input. */
  value?: string;
  defaultValue?: string;
  /** Classes for the outer box (width); `className` goes to the input itself (height …). */
  wrapClassName?: string;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A date box people can read: "27 Dec 2026" / "27 دسمبر 2026" instead of the browser's
 * "12/27/2026". Underneath it is still the native date input, so the calendar, the keyboard,
 * validation (min, max, required), forms, labels and tests that `fill()` an ISO date all work
 * as before. The readable date sits on top; it steps aside while someone types the date.
 */
export const DateField = React.forwardRef<HTMLInputElement, DateFieldProps>(function DateField(
  { value, defaultValue, className, wrapClassName, onChange, onKeyDown, onBlur, onClick, disabled, ...props },
  ref
) {
  const { t } = useI18n();
  const f = useFormat();
  const [inner, setInner] = React.useState(defaultValue ?? "");
  const [typing, setTyping] = React.useState(false);
  const day = value ?? inner;
  const friendly = ISO_DAY.test(day) ? f.date(`${day}T12:00:00+05:00`) : "";

  return (
    <span className={cn("relative block w-full", wrapClassName)}>
      <input
        {...props}
        ref={ref}
        type="date"
        disabled={disabled}
        value={value}
        defaultValue={value === undefined ? defaultValue : undefined}
        data-friendly={typing ? undefined : "true"}
        className={cn(inputClass, "date-field", className)}
        onChange={(e) => {
          setInner(e.target.value);
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          // Typing a date by hand: show the browser's own boxes while it happens.
          if (e.key.length === 1 || e.key.startsWith("Arrow") || e.key === "Backspace" || e.key === "Delete") setTyping(true);
          onKeyDown?.(e);
        }}
        onBlur={(e) => {
          setTyping(false);
          onBlur?.(e);
        }}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented || typing) return;
          // One tap anywhere on the box opens the calendar, not only the small icon.
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* the browser opens it its own way */
          }
        }}
      />
      {!typing && (
        <span
          aria-hidden
          data-testid="date-field-text"
          className={cn(
            "date-field-text pointer-events-none absolute inset-0 flex items-center justify-between gap-2 overflow-hidden whitespace-nowrap px-3.5 text-[15px]",
            !friendly && "text-muted-foreground/70",
            disabled && "opacity-60"
          )}
        >
          <span className="truncate">{friendly || t("common.chooseDate")}</span>
          <CalendarDays className="h-[18px] w-[18px] shrink-0 text-muted-foreground" />
        </span>
      )}
    </span>
  );
});

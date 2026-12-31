"use client";

import * as React from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { friendlyError } from "@/lib/i18n/validation";
import { Label } from "./label";

/**
 * Label + control + hint + error. The child control gets id/aria props
 * automatically so screen readers announce the label and the error.
 */
export function Field({
  label,
  hint,
  error,
  optional,
  children,
  className,
  id: idProp,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  optional?: boolean;
  children: React.ReactElement;
  className?: string;
  id?: string;
}) {
  const { t, locale } = useI18n();
  const auto = React.useId();
  const id = idProp ?? auto;
  const wrapRef = React.useRef<HTMLDivElement>(null);
  // Once the user edits the control, the error they were shown no longer applies:
  // hide it until the form is sent again (submit) or a different error arrives.
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  if (!error && dismissed !== null) setDismissed(null);
  const shownError = error && error !== dismissed ? error : undefined;
  const errorRef = React.useRef(error);
  errorRef.current = error;
  const onEdit = React.useCallback(() => {
    if (errorRef.current) setDismissed(errorRef.current);
  }, []);
  React.useEffect(() => {
    const form = wrapRef.current?.closest("form");
    if (!form) return;
    const onSubmit = () => setDismissed(null);
    form.addEventListener("submit", onSubmit, true);
    // In a dialog the send button usually sits in the footer, outside the form, so no submit event
    // reaches the form: pressing it would look dead while the same error is still true.
    const dialog = form.closest("[role=dialog]");
    const onPress = (e: Event) => {
      const button = (e.target as Element | null)?.closest?.("button");
      if (button && !form.contains(button)) setDismissed(null);
    };
    dialog?.addEventListener("click", onPress, true);
    return () => {
      form.removeEventListener("submit", onSubmit, true);
      dialog?.removeEventListener("click", onPress, true);
    };
  }, []);
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = shownError ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(" ") || undefined;
  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    id,
    "aria-invalid": shownError ? true : undefined,
    "aria-describedby": describedBy,
  });
  return (
    // onChange only (React fires it on every keystroke). An extra onInputCapture here re-rendered in the
    // middle of the event and the first character typed after an error was lost ("Zara" became "ara").
    <div ref={wrapRef} onChangeCapture={onEdit} className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="flex items-baseline gap-1.5">
        <span>{label}</span>
        {optional && <span className="rounded-full bg-muted px-2 py-px text-[11.5px] font-normal text-muted-foreground rtl:text-[12.5px]">{t("common.optional")}</span>}
      </Label>
      {child}
      {hint && !shownError && (
        <p id={hintId} className="text-[13px] leading-snug text-muted-foreground">
          {hint}
        </p>
      )}
      {shownError && (
        <p id={errId} role="alert" className="flex items-start gap-1.5 text-[13px] font-medium leading-snug text-[hsl(var(--destructive-ink))]">
          <CircleAlert className="mt-px h-4 w-4 shrink-0" aria-hidden />
          <span>{friendlyError(shownError, locale)}</span>
        </p>
      )}
    </div>
  );
}

/** Banner for a form-level error (e.g. API message). */
export function FormError({ message }: { message?: string | null }) {
  const { locale } = useI18n();
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-destructive/25 bg-destructive/[.08] px-3.5 py-3 text-sm font-medium text-[hsl(var(--destructive-ink))]">
      <CircleAlert className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden />
      <span className="min-w-0">{friendlyError(message, locale)}</span>
    </div>
  );
}

export function FormGrid({ children, cols = 2, className }: { children: React.ReactNode; cols?: 1 | 2 | 3; className?: string }) {
  return (
    <div className={cn("grid gap-4", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-2 lg:grid-cols-3", className)}>{children}</div>
  );
}

/**
 * Wraps a control plus a button inside a Field. It drops the id Field hands its child,
 * so give the Field an `id` and put the same id on the inner control: the label then
 * points at the input, not at this wrapper.
 */
export function FieldGroup({ children, className }: { children: React.ReactNode; className?: string; id?: string }) {
  return <div className={cn("flex gap-2", className)}>{children}</div>;
}

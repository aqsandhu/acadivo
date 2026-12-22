"use client";

import * as React from "react";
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
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(" ") || undefined;
  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
  });
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="flex items-baseline gap-1.5">
        <span>{label}</span>
        {optional && <span className="text-xs font-normal text-muted-foreground">({t("common.optional")})</span>}
      </Label>
      {child}
      {hint && !error && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} role="alert" className="text-xs font-medium text-destructive">
          {friendlyError(error, locale)}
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
    <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm font-medium text-destructive">
      {friendlyError(message, locale)}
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

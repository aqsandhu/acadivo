import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", {
  variants: {
    tone: {
      neutral: "bg-muted text-muted-foreground",
      primary: "bg-primary/10 text-[hsl(var(--primary-ink))]",
      success: "bg-success/10 text-[hsl(var(--success-ink))]",
      warning: "bg-warning/15 text-[hsl(var(--warning-ink))]",
      danger: "bg-destructive/10 text-[hsl(var(--destructive-ink))]",
      info: "bg-info/10 text-[hsl(var(--info-ink))]",
      outline: "border text-foreground",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export type Tone = NonNullable<BadgeProps["tone"]>;

/** Colour for common status enums. */
export function toneFor(status?: string | null): Tone {
  switch ((status ?? "").toUpperCase()) {
    case "PRESENT":
    case "PAID":
    case "ACTIVE":
    case "COMPLETED":
    case "GRADED":
    case "SUBMITTED":
    case "PASS":
    case "PROMOTED":
    case "ANSWERED":
    case "GRADED_LATE":
      return "success";
    case "LATE":
    case "PARTIAL":
    case "PENDING":
    case "HALF_DAY":
    case "PAUSED":
    case "TRIAL":
    case "HIGH":
    case "OPEN":
    case "SUBMITTED_LATE":
      return "warning";
    case "ABSENT":
    case "UNPAID":
    case "OVERDUE":
    case "SUSPENDED":
    case "REJECTED":
    case "FAIL":
    case "EXPIRED":
    case "URGENT":
    case "CANCELLED":
    case "MISSING":
      return "danger";
    case "LEAVE":
    case "EXCUSED":
    case "WAIVED":
    case "DRAFT":
    case "SCHEDULED":
    case "ONGOING":
      return "info";
    default:
      return "neutral";
  }
}

"use client";
/** Small pieces shared by the teacher pages. */
import type { ReactNode } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dirOf } from "@/lib/i18n/format";
import { EmptyState } from "@/components/ui/states";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import type { Rec } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/** "Class 5" + "A" → "5-A" from any record that carries class and section (nested or flat). */
export function pairLabel(r?: Rec | null): string {
  if (!r) return "";
  const cls = String((r.class as Rec | undefined)?.name ?? r.className ?? "");
  const sec = String((r.section as Rec | undefined)?.name ?? r.sectionName ?? "");
  return cls ? shortClassLabel(cls, sec || undefined) : sec;
}

/** Heading of a block on a page. */
export function SectionTitle({ children, hint, action, className }: { children: ReactNode; hint?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1", className)}>
      <div className="min-w-0">
        <h2 className="font-display text-[17px] font-semibold leading-tight">{children}</h2>
        {hint && <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

/** A thin bar made of coloured parts (present / late / absent, handed in / not …). */
export function SplitBar({ parts, className, label }: { parts: { key: string; value: number; className: string }[]; className?: string; label?: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div role="img" aria-label={label} className={cn("flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted", className)}>
      {total > 0 &&
        parts
          .filter((p) => p.value > 0)
          .map((p) => <span key={p.key} className={cn("h-full rounded-full transition-[flex-grow] duration-300 ease-out", p.className)} style={{ flexGrow: p.value, flexBasis: 0 }} />)}
    </div>
  );
}

/**
 * "Anaya Iqbal · 5-A · 1 h ago": each part is its own direction island, so English names and
 * numbers inside an Urdu line stay in the order they were written.
 */
export function Dots({ parts, className }: { parts: ReactNode[]; className?: string }) {
  const shown = parts.filter((p) => p !== "" && p !== null && p !== undefined && p !== false);
  return (
    <span className={cn("block", className)}>
      {shown.map((p, i) => (
        <span key={i}>
          {i > 0 && <span aria-hidden> · </span>}
          <bdi dir={dirOf(p)} className="[&>span]:align-baseline">{p}</bdi>
        </span>
      ))}
    </span>
  );
}

/** Wrap a name or class label so it keeps its own direction inside a translated sentence. */
export const iso = (s: unknown) => `\u2068${String(s ?? "")}\u2069`;

/** Today's period that is running at `now` ("HH:MM", school time), if any. */
export function classOnNow<T extends { startTime?: unknown; endTime?: unknown }>(today: T[], now: string): T | undefined {
  return today.find((c) => c.startTime && c.endTime && String(c.startTime).slice(0, 5) <= now && now < String(c.endTime).slice(0, 5));
}

/** True once we know this teacher has no class at all (a new account the office has not set up yet). */
export function useNoClasses(): boolean {
  const q = useClasses();
  return !q.initialLoading && !q.error && q.data !== undefined && q.classes.length === 0;
}

/**
 * Shown instead of a class picker with nothing in it: a teacher cannot give themselves a class,
 * so say who does and offer the one thing they can do (write to the office).
 */
export function NoClassesYet({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("surface", className)} data-testid="no-classes-yet">
      <EmptyState
        illustration="calendar"
        title={t("classroom.tdash.noClassesTitle")}
        description={t("classroom.tdash.noClassesBody")}
        action={
          <Button asChild variant="soft">
            <Link href="/messages">
              <MessageCircle /> {t("classroom.tdash.messageOffice")}
            </Link>
          </Button>
        }
      />
    </div>
  );
}

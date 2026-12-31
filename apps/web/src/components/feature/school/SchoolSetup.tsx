"use client";
/**
 * "Set up your school": the first thing a brand-new school sees on its home screen instead of
 * "All done". The steps stand in the order a real school works (classes → subjects → teachers →
 * students → timetable → fees → grading); the first open one is the big button. It disappears by
 * itself once every needed step is done.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, CalendarDays, Check, ChevronRight, GraduationCap, School, Sigma, UserCog, UserRoundCog, Wallet } from "lucide-react";
import { pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import type { Area } from "@/lib/areas";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { ProgressRing } from "@/components/charts/charts";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";

export type SetupKey = "classes" | "subjects" | "teachers" | "students" | "timetable" | "fees" | "grading" | "staff";

export interface SetupStep {
  key: SetupKey;
  href: string;
  done: boolean;
  /** Not needed for the school to run (the office's own login). Never blocks "all set". */
  optional?: boolean;
  /** Numbers for the "done" line, e.g. { n: 2, s: 3 }. */
  vars: Record<string, number>;
}

/**
 * The steps and what is already done, from the school dashboard's numbers. Pure, so it can be tested.
 * `base` is "/principal" or "/admin"; only the principal may create office accounts.
 */
export function setupSteps(d: Rec | null | undefined, base: "/principal" | "/admin"): SetupStep[] {
  const n = (k: string) => pickNum(d, k);
  const steps: SetupStep[] = [
    { key: "classes", href: `${base}/classes`, done: n("counts.classes") > 0, vars: { n: n("counts.classes"), s: n("counts.sections") } },
    { key: "subjects", href: `${base}/subjects`, done: n("counts.subjects") > 0, vars: { n: n("counts.subjects") } },
    { key: "teachers", href: n("counts.teachers") > 0 ? `${base}/teachers` : `${base}/teachers?add=1`, done: n("counts.teachers") > 0, vars: { n: n("counts.teachers") } },
    // A student needs a class: until one exists the step leads to the students page, which says so.
    { key: "students", href: n("counts.students") > 0 || n("counts.classes") === 0 ? `${base}/students` : `${base}/students?add=1`, done: n("counts.students") > 0, vars: { n: n("counts.students") } },
    { key: "timetable", href: `${base}/timetable`, done: n("setup.timetablePeriods") > 0, vars: { n: n("setup.timetablePeriods") } },
    { key: "fees", href: `${base}/fees?tab=structures`, done: n("setup.feeStructures") > 0, vars: { n: n("setup.feeStructures") } },
    { key: "grading", href: `${base}/grading`, done: n("setup.gradingSchemes") > 0, vars: { n: n("setup.gradingSchemes") } },
  ];
  if (base === "/principal") steps.push({ key: "staff", href: "/principal/staff", done: n("setup.staff") > 0, optional: true, vars: { n: n("setup.staff") } });
  return steps;
}

/** True while a needed step is still open: the home screen shows the list instead of "All done". */
export function setupOpen(steps: SetupStep[]) {
  return steps.some((s) => !s.done && !s.optional);
}

const LOOK: Record<SetupKey, { area: Area; icon: ReactNode }> = {
  classes: { area: "pine", icon: <School /> },
  subjects: { area: "sky", icon: <BookOpen /> },
  teachers: { area: "slate", icon: <UserCog /> },
  students: { area: "slate", icon: <GraduationCap /> },
  timetable: { area: "indigo", icon: <CalendarDays /> },
  fees: { area: "marigold", icon: <Wallet /> },
  grading: { area: "violet", icon: <Sigma /> },
  staff: { area: "teal", icon: <UserRoundCog /> },
};

export function SchoolSetup({ data, base }: { data: Rec | null | undefined; base: "/principal" | "/admin" }) {
  const { t } = useI18n();
  const f = useFormat();
  const steps = setupSteps(data, base);
  if (!data || !setupOpen(steps)) return null;
  const needed = steps.filter((s) => !s.optional);
  const doneCount = needed.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done && !s.optional);
  return (
    <section className="surface overflow-hidden" data-testid="school-setup" aria-labelledby="school-setup-title">
      <div className="flex items-center gap-4 border-b bg-primary/[.05] px-4 py-4 dark:bg-primary/[.09] sm:px-5">
        <ProgressRing value={doneCount} max={needed.length} size={56} thickness={6} area="pine" label={t("setup.progress", { done: doneCount, total: needed.length })}>
          <span className="num-block">
            {f.number(doneCount)}/{f.number(needed.length)}
          </span>
        </ProgressRing>
        <div className="min-w-0">
          <h2 id="school-setup-title" className="font-display text-lg font-semibold leading-snug">
            {t("setup.title")}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("setup.sub")}</p>
        </div>
      </div>
      <ol className="divide-y">
        {steps.map((s, i) => {
          const isNext = s === next;
          const look = LOOK[s.key];
          return (
            <li key={s.key} data-testid={`setup-step-${s.key}`} data-state={s.done ? "done" : isNext ? "next" : "open"}>
              <Link href={s.href} className={cn("group flex min-h-[68px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 sm:px-5", isNext && "bg-marigold/[.07] dark:bg-marigold/[.06]")}>
                {s.done ? (
                  <span className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[13px] bg-success/15 text-[hsl(var(--success-ink))]">
                    <Check className="h-5 w-5" strokeWidth={3} aria-hidden />
                  </span>
                ) : (
                  <AreaIcon area={look.area} size={42} className={cn(!isNext && "opacity-70")}>
                    {look.icon}
                  </AreaIcon>
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className={cn("font-medium leading-snug", s.done && "text-muted-foreground")}>
                      <span className="ltr-nums">{f.number(i + 1)}.</span> {t(`setup.${s.key}` as TKey)}
                    </span>
                    {s.optional && !s.done && <span className="text-xs text-muted-foreground">({t("setup.optional")})</span>}
                  </span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">{s.done ? t(`setup.${s.key}Done` as TKey, s.vars) : t(`setup.${s.key}Hint` as TKey)}</span>
                </span>
                {isNext ? (
                  <span className="shrink-0 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-tile transition-transform group-active:scale-95">{t("setup.start")}</span>
                ) : (
                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                )}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** "/principal" or "/admin": the same school pages are mounted under both. */
export function useSchoolBase(): "/principal" | "/admin" {
  return usePathname()?.startsWith("/principal") ? "/principal" : "/admin";
}

/**
 * "This needs X first": shown instead of an empty picker when a page depends on something a new
 * school has not added yet (a timetable needs classes…). One button leads straight to X.
 */
export function NeedFirst({ title, body, links, compact, className }: { title?: ReactNode; body: ReactNode; links: Array<{ to: string; label: ReactNode }>; compact?: boolean; className?: string }) {
  const { t } = useI18n();
  const base = useSchoolBase();
  return (
    <EmptyState
      compact={compact}
      className={className}
      title={title ?? t("setup.needClassTitle")}
      description={body}
      action={
        <span className="flex flex-wrap justify-center gap-2">
          {links.map((l, i) => (
            <Button key={l.to} asChild variant={i === 0 ? "default" : "outline"}>
              <Link href={`${base}/${l.to}`}>{l.label}</Link>
            </Button>
          ))}
        </span>
      }
    />
  );
}

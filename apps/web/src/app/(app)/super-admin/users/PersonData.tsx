"use client";

import type { ReactNode } from "react";
import { BookOpen, CalendarCheck, ChevronRight, Eye, GraduationCap, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, classLabel, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { auditItemLabel } from "@/lib/auditLabels";
import type { Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { shown } from "@/lib/i18n/names";
import { cn } from "@/lib/utils";
import { ProgressRing, statusColor } from "@/components/charts/charts";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Plan section 13: the super admin can reach every person's school data. A read-only record
 * under the profile: a student's attendance, results and fees; a teacher's classes and work;
 * a parent's children and dues; a principal's or office person's school and latest activity.
 */
export function PersonData({ id, onOpenPerson }: { id: string; onOpenPerson: (id: string) => void }) {
  const { t } = useI18n();
  const q = useApi<Rec>(E.superAdmin.userData(id));
  const d = q.data;
  return (
    <section data-testid="person-data" aria-busy={q.initialLoading}>
      <h3 className="font-display text-[15px] font-semibold">{t("platform.users.record.title")}</h3>
      <p className="mb-3 mt-0.5 flex items-start gap-1.5 text-[13px] leading-snug text-muted-foreground">
        <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("platform.users.record.note")}
      </p>
      {q.initialLoading ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[104px] rounded-2xl" />
          ))}
        </div>
      ) : !d ? (
        <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground" role="alert">
          {t("platform.users.record.failed")}
        </p>
      ) : d.student ? (
        <StudentRecord s={d.student as Rec} onOpenPerson={onOpenPerson} />
      ) : d.teacher ? (
        <TeacherRecord tch={d.teacher as Rec} />
      ) : d.parent ? (
        <ParentRecord p={d.parent as Rec} onOpenPerson={onOpenPerson} />
      ) : d.staff ? (
        <StaffRecord s={d.staff as Rec} />
      ) : (
        <p className="rounded-2xl bg-muted/50 p-4 text-sm text-muted-foreground">{t(String((d.user as Rec | undefined)?.role) === "SUPER_ADMIN" ? "platform.users.record.platformAccount" : "platform.users.record.noRecord")}</p>
      )}
    </section>
  );
}

function Tile({ area, icon, label, children, testId }: { area: Area; icon: ReactNode; label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border bg-card p-3.5" data-testid={testId}>
      <p className="mb-2 flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
        <AreaIcon area={area} size={26}>
          {icon}
        </AreaIcon>
        <span className="min-w-0 truncate">{label}</span>
      </p>
      <div className="flex min-w-0 flex-1 flex-col justify-center">{children}</div>
    </div>
  );
}

const Sub = ({ children }: { children: ReactNode }) => <h4 className="mb-1.5 mt-4 text-[13px] font-semibold text-muted-foreground">{children}</h4>;

function PersonRow({ person, badge, trailing, onOpen }: { person: Rec; badge?: ReactNode; trailing?: ReactNode; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const name = String(person.name ?? "");
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(String(person.id))}
        aria-label={t("platform.users.openPerson", { name })}
        className="group flex w-full items-center gap-3 px-3 py-2.5 text-start transition hover:bg-primary/[.04] focus-visible:bg-primary/[.06] focus-visible:outline-none"
      >
        <Avatar name={name} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-medium">{name}</span>
            {badge}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{trailing}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 transition group-hover:text-primary rtl:rotate-180" aria-hidden />
      </button>
    </li>
  );
}

function StudentRecord({ s, onOpenPerson }: { s: Rec; onOpenPerson: (id: string) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const att = (s.attendance as Rec | undefined) ?? {};
  const sum = (att.summary as Rec | undefined) ?? {};
  const days = asList<Rec>(att.days).slice().reverse();
  const results = asList<Rec>(s.results);
  const latest = results[0];
  const fees = (s.fees as Rec | undefined) ?? {};
  const totals = (fees.totals as Rec | undefined) ?? {};
  const bills = asList<Rec>(fees.records);
  const nextDue = fees.nextDue as Rec | undefined;
  const balance = num(totals.balance);
  const overdue = num(totals.overdue);
  const parents = asList<Rec>(s.parents);
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile area="leaf" icon={<CalendarCheck />} label={t("platform.users.record.attendance")} testId="record-attendance">
          {num(sum.total) === 0 ? (
            <p className="text-sm text-muted-foreground">{t("platform.users.record.noAttendance")}</p>
          ) : (
            <div className="flex items-center gap-3">
              <ProgressRing value={num(sum.percentage)} size={54} thickness={6} tone={num(sum.percentage) >= 75 ? "success" : num(sum.percentage) >= 60 ? "warning" : "danger"}>
                <span className="text-[13px] font-bold ltr-nums">{Math.round(num(sum.percentage))}%</span>
              </ProgressRing>
              <p className="min-w-0 text-[13px] leading-snug">{t("platform.users.record.daysShort", { present: f.number(num(sum.present) + num(sum.late)), total: f.number(sum.total) })}</p>
            </div>
          )}
        </Tile>
        <Tile area="violet" icon={<GraduationCap />} label={t("platform.users.record.result")} testId="record-result">
          {!latest ? (
            <p className="text-sm text-muted-foreground">{t("platform.users.record.noResult")}</p>
          ) : (
            <>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="num-block font-display text-2xl font-bold leading-none">{f.percent(latest.percentage)}</span>
                <span className="text-sm font-semibold">{t("platform.users.record.grade", { grade: String(latest.grade ?? "") })}</span>
              </p>
              <p className="mt-1 truncate text-[13px] text-muted-foreground">
                {tx(`classroom.terms.${latest.term}`)} · <bdi className="ltr-nums">{String(latest.academicYear ?? "")}</bdi>
              </p>
            </>
          )}
        </Tile>
        <Tile area="marigold" icon={<Wallet />} label={t("platform.users.record.fees")} testId="record-fees">
          {bills.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("platform.users.record.noFees")}</p>
          ) : balance <= 0 ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-success">
              <DrawnTick size={22} /> {t("platform.users.record.nothingDue")}
            </p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t("platform.users.record.stillDue")}</p>
              <p className={cn("num-block font-display text-xl font-bold leading-tight", overdue > 0 && "text-destructive")}>{f.money(balance)}</p>
              <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {overdue > 0 ? t("platform.users.record.overdue", { amount: f.money(overdue) }) : nextDue?.dueDate ? t("platform.users.record.dueOn", { date: f.date(nextDue.dueDate) }) : ""}
              </p>
            </>
          )}
        </Tile>
      </div>

      {days.length > 0 && (
        <div className="mt-3 rounded-2xl border p-3.5">
          <ul className="flex flex-wrap gap-1.5" aria-label={t("platform.users.record.attendance")}>
            {days.map((day) => (
              <li
                key={String(day.date)}
                title={`${f.dayMonth(day.date)}: ${tx(`enums.attendance.${day.status}`)}`}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-semibold text-white ltr-nums"
                style={{ background: statusColor(String(day.status)) }}
              >
                <span aria-hidden>{Number(String(day.date).slice(8, 10))}</span>
                <span className="sr-only">{`${f.dayMonth(day.date)}: ${tx(`enums.attendance.${day.status}`)}`}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {t("platform.users.record.days", { present: f.number(sum.present), absent: f.number(sum.absent), late: f.number(sum.late), leave: f.number(num(sum.leave) + num(sum.excused)) })}
          </p>
        </div>
      )}

      {results.length > 0 && (
        <>
          <Sub>{t("platform.users.record.results")}</Sub>
          <ul className="divide-y rounded-2xl border">
            {results.map((r) => (
              <li key={String(r.id)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {tx(`classroom.terms.${r.term}`)} · <bdi className="ltr-nums">{String(r.academicYear ?? "")}</bdi>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("platform.users.record.marks", { got: f.number(r.obtainedMarks), total: f.number(r.totalMarks) })}
                    {r.rank ? ` · ${t("platform.users.record.position", { n: f.number(r.rank) })}` : ""}
                    {r.isPublished === false ? ` · ${t("platform.users.record.notPublished")}` : ""}
                  </p>
                </div>
                <span className="text-sm font-semibold ltr-nums">{f.percent(r.percentage)}</span>
                <Badge tone={toneFor(String(r.status))}>{tx(`enums.resultStatus.${r.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}

      {bills.length > 0 && (
        <>
          <Sub>{t("platform.users.record.bills")}</Sub>
          <ul className="divide-y rounded-2xl border">
            {bills.map((b) => (
              <li key={String(b.id)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {shown.fee(b.name)}
                    {b.period ? <span className="text-muted-foreground"> · {shown.month(b.period)}</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">{t("platform.users.record.dueOn", { date: f.date(b.dueDate) })}</p>
                </div>
                <span className="text-sm font-semibold">{f.money(num(b.balance) > 0 ? b.balance : b.finalAmount)}</span>
                <Badge tone={toneFor(b.isOverdue ? "OVERDUE" : String(b.status))}>{tx(`enums.feeStatus.${b.isOverdue ? "OVERDUE" : b.status}`)}</Badge>
              </li>
            ))}
          </ul>
          {num(totals.paid) > 0 && <p className="mt-1.5 text-xs text-muted-foreground">{t("platform.users.record.paidSoFar", { amount: f.money(totals.paid) })}</p>}
        </>
      )}

      <Sub>{t("platform.users.record.parents")}</Sub>
      {parents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("platform.users.record.noParents")}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-2xl border" data-testid="record-parents">
          {parents.map((p) => (
            <PersonRow
              key={String(p.id)}
              person={p}
              onOpen={onOpenPerson}
              badge={<Badge>{tx(`enums.relation.${p.relation}`)}</Badge>}
              trailing={
                <>
                  <bdi className="ltr-nums">{String(p.phone ?? p.uniqueId ?? "")}</bdi>
                  {p.isPrimary ? ` · ${t("platform.users.record.mainContact")}` : ""}
                </>
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Numbers({ items }: { items: [label: string, value: unknown, warn?: boolean][] }) {
  const f = useFormat();
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([label, value, warn]) => (
        <div key={label} className="rounded-xl bg-muted/50 px-3 py-2.5">
          <dd className={cn("num-block font-display text-xl font-bold leading-tight", warn && num(value) > 0 && "text-warning")}>{f.number(value)}</dd>
          <dt className="mt-0.5 text-xs leading-snug text-muted-foreground">{label}</dt>
        </div>
      ))}
    </dl>
  );
}

function TeacherRecord({ tch }: { tch: Rec }) {
  const { t } = useI18n();
  const ct = tch.classTeacherOf as Rec | null | undefined;
  const assignments = asList<Rec>(tch.assignments);
  const a = tch.activity as Rec | null | undefined;
  const k = "platform.users.record.act";
  return (
    <div>
      {ct && (
        <p className="mb-2 inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary">
          <GraduationCap className="h-4 w-4" aria-hidden />
          {t("platform.users.record.classTeacher", { class: classLabel(ct) })}
        </p>
      )}
      <Sub>{t("platform.users.record.teaches")}</Sub>
      {assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("platform.users.record.noClasses")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" data-testid="record-teaches">
          {assignments.map((x, i) => (
            <li key={i} className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-[13px]">
              <BookOpen className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              <span className="font-medium">{shown.subject((x.subject as Rec | undefined)?.name)}</span>
              <span className="text-muted-foreground">· {classLabel(x)}</span>
            </li>
          ))}
        </ul>
      )}
      {a && (
        <>
          <Sub>{t("platform.users.record.last30")}</Sub>
          <Numbers
            items={[
              [t(`${k}.logins`), a.logins],
              [t(`${k}.attendance`), a.attendanceSessionsMarked],
              [t(`${k}.homework`), a.homeworkPosted],
              [t(`${k}.checked`), a.submissionsGraded],
              [t(`${k}.answers`), a.questionsAnswered],
              [t(`${k}.messages`), a.messagesSent],
              [t(`${k}.reports`), a.reportsSent],
              [t(`${k}.waiting`), a.reportRequestsPending, true],
            ]}
          />
        </>
      )}
    </div>
  );
}

function ParentRecord({ p, onOpenPerson }: { p: Rec; onOpenPerson: (id: string) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const children = asList<Rec>(p.children);
  const totals = (p.totals as Rec | undefined) ?? {};
  if (children.length === 0) return <p className="text-sm text-muted-foreground">{t("platform.users.record.noChildren")}</p>;
  return (
    <div>
      <ul className="divide-y overflow-hidden rounded-2xl border" data-testid="record-children">
        {children.map((c) => {
          const att = (c.attendance as Rec | undefined) ?? {};
          const fees = (c.fees as Rec | undefined) ?? {};
          const due = num(fees.balance);
          return (
            <PersonRow
              key={String(c.id)}
              person={c}
              onOpen={onOpenPerson}
              badge={<Badge>{tx(`enums.relation.${c.relation}`)}</Badge>}
              trailing={
                <>
                  {classLabel(c)}
                  {num(att.total) > 0 ? ` · ${t("platform.users.record.present", { n: `${Math.round(num(att.percentage))}%` })}` : ""}
                  {" · "}
                  <span className={cn(num(fees.overdue) > 0 ? "font-medium text-destructive" : due > 0 ? "font-medium text-foreground" : "")}>
                    {due > 0 ? `${t("platform.users.record.stillDue")}: ${f.money(due)}` : t("platform.users.record.nothingDue")}
                  </span>
                </>
              }
            />
          );
        })}
      </ul>
      {children.length > 1 && num(totals.balance) > 0 && (
        <p className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-2xl bg-muted/50 px-4 py-3 text-sm">
          <span className="text-muted-foreground">{t("platform.users.record.totalDue")}</span>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <strong className="num-block font-display text-lg">{f.money(totals.balance)}</strong>
            {num(totals.overdue) > 0 && <span className="text-[13px] text-destructive">{t("platform.users.record.overdue", { amount: f.money(totals.overdue) })}</span>}
          </span>
        </p>
      )}
    </div>
  );
}

function StaffRecord({ s }: { s: Rec }) {
  const { t, locale } = useI18n();
  const f = useFormat();
  const school = (s.school as Rec | undefined) ?? {};
  const a = (s.activity as Rec | undefined) ?? {};
  const recent = asList<Rec>(a.recent);
  const n = "platform.users.record.schoolNumbers";
  return (
    <div>
      <Sub>{t("platform.users.record.theirSchool")}</Sub>
      <Numbers items={[[t(`${n}.students`), school.students], [t(`${n}.teachers`), school.teachers], [t(`${n}.parents`), school.parents], [t(`${n}.classes`), school.classes]]} />
      <Sub>{t("platform.users.record.last30")}</Sub>
      <Numbers items={[[t("platform.users.record.act.logins"), a.logins], [t("platform.users.record.act.changes"), a.actions]]} />
      <Sub>{t("platform.users.record.lastDone")}</Sub>
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("platform.users.record.nothingDone")}</p>
      ) : (
        <ul className="divide-y rounded-2xl border" data-testid="record-recent">
          {recent.map((r) => {
            const act = String(r.action ?? "");
            const key = act === "CREATE" || act === "UPDATE" || act === "DELETE" ? act : "OTHER";
            return (
              <li key={String(r.id)} className="flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-sm">
                <span className="min-w-0">{t(`platform.users.record.did.${key}`, { item: auditItemLabel(r.entityType, locale) })}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{f.relative(r.createdAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

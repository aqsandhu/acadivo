"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import {
  BookOpenCheck,
  Bus,
  CalendarCheck,
  CalendarDays,
  CalendarHeart,
  Check,
  ChevronRight,
  Clock3,
  Sun,
  Download,
  FilePlus2,
  FileText,
  GraduationCap,
  Handshake,
  Megaphone,
  MessageCircle,
  Sparkles,
  Trophy,
  UserCog,
  UsersRound,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, num, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import type { Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { dayAtNoon, restDayToday, type SchoolDay } from "@/lib/school-day";
import { cn } from "@/lib/utils";
import { ProgressRing } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";
import { ChildSwitcher, toChild, useChild, type Child } from "@/components/learner/ChildContext";
import { DUE_TEXT, daysFromToday, useDueWords } from "@/components/learner/due";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { useEntitlements } from "@/lib/hooks/billing";
import { shown } from "@/lib/i18n/names";

/** How today's attendance looks on the child card: colour, icon and the sentence to say. */
const TODAY_SAYS = {
  PRESENT: "family.home.today.PRESENT",
  LATE: "family.home.today.LATE",
  HALF_DAY: "family.home.today.HALF_DAY",
  ABSENT: "family.home.today.ABSENT",
  LEAVE: "family.home.today.LEAVE",
  EXCUSED: "family.home.today.EXCUSED",
} as const;

const TODAY: Record<string, { box: string; dot: string; icon: ReactNode }> = {
  PRESENT: { box: "bg-success/[.09] border-success/25", dot: "bg-success text-success-foreground", icon: <Check strokeWidth={3} /> },
  LATE: { box: "bg-warning/[.12] border-warning/30", dot: "bg-warning text-warning-foreground", icon: <Clock3 strokeWidth={2.5} /> },
  HALF_DAY: { box: "bg-warning/[.12] border-warning/30", dot: "bg-warning text-warning-foreground", icon: <Clock3 strokeWidth={2.5} /> },
  ABSENT: { box: "bg-destructive/[.08] border-destructive/25", dot: "bg-destructive text-destructive-foreground", icon: <X strokeWidth={3} /> },
  LEAVE: { box: "bg-info/[.09] border-info/25", dot: "bg-info text-info-foreground", icon: <CalendarHeart strokeWidth={2.25} /> },
  EXCUSED: { box: "bg-info/[.09] border-info/25", dot: "bg-info text-info-foreground", icon: <CalendarHeart strokeWidth={2.25} /> },
};

export default function ParentDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const { child: picked, setChildId } = useChild();
  const q = useApi<Rec>(E.parent.dashboard);
  // Optional student AI helper: offered only when the school's plan allows it.
  const studentAiOn = useEntitlements().has("AI_STUDENT_VERIFY") === true;
  const d = q.data;
  const loading = q.initialLoading;
  const kids = asList<Rec>(d?.children);
  const reports = asList<Rec>(d?.reports);
  const notices = asList<Rec>(d?.announcements);
  const current = kids.find((k) => String(k.id) === picked?.id) ?? kids[0];
  const currentId = current ? String(current.id) : null;
  // A child who graduated or left (moved to the alumni network): no daily school items for that child (V19).
  const hasLeft = (k?: Rec) => !!k && (k.leftSchool === "GRADUATED" || k.leftSchool === "LEFT");
  const currentLeft = hasLeft(current);
  const dailyId = currentLeft ? null : currentId;

  // The next homework and the next parent-teacher day of the child on screen (both optional).
  const nextHw = asList<Rec>(useApi<unknown>(dailyId ? E.parent.childHomework(dailyId) : null, { status: "pending", page: 1, limit: 3 }).data);
  const ptmDay = asList<Rec>(useApi<Rec[]>(dailyId ? E.ptm.events : null, { when: "upcoming" }).data)[0];
  const ptmTeachers = asList<Rec>(useApi<Rec[]>(dailyId && ptmDay ? E.ptm.teachers : null, { studentId: dailyId ?? undefined }).data);
  const booking = ptmTeachers.find((x) => x.activeBooking)?.activeBooking as Rec | undefined;
  const canBook = !!ptmDay && !booking && ptmTeachers.some((x) => num(x.openSlots) > 0);

  const nameOf = (sid: unknown) => {
    const k = kids.find((x) => String(x.id) === String(sid));
    return k ? String(k.firstName ?? "") : "";
  };
  const go = (id: string, href: string) => {
    setChildId(id);
    router.push(href);
  };

  const needs: NeedItem[] = [];
  for (const k of kids) {
    const id = String(k.id);
    const name = String(k.firstName ?? "");
    const s = (k.stats ?? {}) as Rec;
    const due = pickNum(s, "fees.outstanding");
    const lateBills = pickNum(s, "fees.overdueCount");
    const nextDue = (s.fees as Rec | undefined)?.nextDue as Rec | null | undefined;
    const nextDueIn = nextDue ? daysFromToday(nextDue.dueDate) : null;
    if (due > 0 && lateBills > 0) {
      needs.push({ key: `fee-${id}`, area: "marigold", icon: <Wallet />, title: t("family.home.needFeeLate", { name, amount: f.money(pickNum(s, "fees.overdueAmount") || due) }), hint: t("family.home.billsLate", { n: f.number(lateBills) }), href: `/parent/fees?child=${id}&pay=1`, action: t("family.home.pay") });
    } else if (due > 0 && nextDueIn != null && nextDueIn <= 7) {
      needs.push({ key: `fee-${id}`, area: "marigold", icon: <Wallet />, title: t("family.home.needFeeDue", { name, amount: f.money(due) }), hint: t("family.due.on", { date: f.dayMonth(nextDue?.dueDate) }), href: `/parent/fees?child=${id}&pay=1`, action: t("family.home.pay") });
    }
    const hwLate = hasLeft(k) ? 0 : pickNum(s, "homework.overdue");
    const hwTodo = hasLeft(k) ? 0 : pickNum(s, "homework.pending");
    if (hwLate > 0) {
      needs.push({ key: `hwl-${id}`, area: "sky", icon: <BookOpenCheck />, title: t("family.home.needHwLate", { name, n: f.number(hwLate) }), hint: t("family.home.needHwLateHint"), href: `/parent/homework?child=${id}` });
    } else if (hwTodo > 0) {
      const first = id === currentId ? nextHw[0] : undefined;
      needs.push({ key: `hw-${id}`, area: "sky", icon: <BookOpenCheck />, title: t("family.home.needHw", { name, n: f.number(hwTodo) }), hint: first ? <HwHint h={first} /> : undefined, href: `/parent/homework?child=${id}` });
    }
  }
  for (const r of reports) {
    const age = daysFromToday(r.completedAt);
    if (age != null && age >= -14) {
      needs.push({ key: `rep-${r.id}`, area: "violet", icon: <FileText />, title: t("family.home.needReport", { name: nameOf(r.studentId), type: tx(`enums.reportType.${r.reportType}`) }), hint: fullName(r.teacher as Rec), href: `/parent/reports?child=${r.studentId}`, action: t("family.pdash.open") });
    }
  }
  if (canBook && current) {
    needs.push({ key: "ptm", area: "indigo", icon: <Handshake />, title: t("family.home.needMeeting", { date: f.dayMonth(ptmDay?.startsAt ?? ptmDay?.date) }), hint: t("family.home.needMeetingHint"), href: `/parent/meetings?child=${currentId}`, action: t("family.home.book") });
  }
  if (pickNum(d, "unread.messages") > 0) {
    needs.push({ key: "msg", area: "teal", icon: <MessageCircle />, title: t("family.home.needMessages", { n: f.number(pickNum(d, "unread.messages")) }), href: "/messages", action: t("family.home.read") });
  }

  const pendingAsks = pickNum(d, "totals.pendingReportRequests");

  return (
    <div className="page-container">
      <Hero
        subtitle={t("family.pdash.subtitle")}
        actions={
          <Button asChild variant="outline">
            <Link href="/messages">
              <MessageCircle /> {t("nav.messages")}
              {pickNum(d, "unread.messages") > 0 && <Badge tone="primary">{f.number(pickNum(d, "unread.messages"))}</Badge>}
            </Link>
          </Button>
        }
      />
      {q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : loading ? (
        <div className="space-y-6">
          <div className="surface p-5">
            <ListSkeleton rows={4} />
          </div>
          <NeedsYou items={[]} loading />
        </div>
      ) : kids.length === 0 || !current ? (
        <div className="surface">
          <EmptyState icon={<UsersRound className="h-7 w-7" />} title={t("family.pdash.noChildren")} />
        </div>
      ) : (
        <div className="space-y-6">
          <ChildSwitcher className="mb-0" />
          {/* Phone: child, what needs you, the daily jobs, then the rest. Wide: the card beside the to-do list, jobs below. */}
          <div className="stagger grid gap-6 lg:grid-cols-5 lg:items-start">
            {currentLeft ? (
              <section className="surface overflow-hidden lg:col-span-3 lg:col-start-1 lg:row-start-1" aria-label={fullName(current)} data-testid="child-graduated">
                <div className="flex items-center gap-3.5 bg-gradient-to-br from-area-violet/[.10] to-transparent px-4 pb-4 pt-5 sm:px-5">
                  <Avatar name={fullName(current)} src={current.avatar as string | undefined} size={60} className="ring-[3px] ring-card" />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display truncate text-xl font-semibold leading-tight">
                      <bdi>{fullName(current)}</bdi>
                    </h2>
                    <p className="mt-1">
                      <Badge tone="primary">
                        <GraduationCap className="h-3.5 w-3.5" aria-hidden /> {current.leftSchool === "GRADUATED" ? t("family.home.graduated") : t("family.home.leftSchool")}
                      </Badge>
                    </p>
                  </div>
                </div>
                <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">{t("family.home.graduatedBody", { name: String(current.firstName ?? "") })}</p>
              </section>
            ) : (
            <ChildCard
              restDay={restDayToday(q.data)}
              key={String(current.id)}
              kid={current}
              go={go}
              nextHw={nextHw[0]}
              booking={booking}
              studentAiOn={studentAiOn}
              familyDue={kids.length > 1 ? pickNum(d, "totals.feesOutstanding") : 0}
              feeInNeeds={needs.some((n) => n.key === `fee-${current.id}`)}
            />
            )}
            <div className="min-w-0 space-y-6 max-lg:order-1 lg:col-span-2 lg:col-start-4 lg:row-span-2 lg:row-start-1">
              <NeedsYou items={needs} allDone={t("family.home.allDone")} />
              <TodayCards base="/parent" role="PARENT" className="grid-cols-1" />
            </div>

            <section aria-labelledby="daily-jobs" className="min-w-0 max-lg:order-2 lg:col-span-5 lg:row-start-3">
              <h2 id="daily-jobs" className="mb-3 text-base font-semibold">
                {t("dash.dailyJobs")}
              </h2>
              {currentLeft ? (
                <TileGrid className="sm:grid-cols-3">
                  <ActionTile area="violet" icon={<Trophy />} label={t("nav.results")} href="/parent/results" />
                  <ActionTile area="marigold" icon={<Wallet />} label={t("nav.fees")} href="/parent/fees" />
                  <ActionTile area="violet" icon={<FileText />} label={t("nav.reports")} href="/parent/reports" />
                </TileGrid>
              ) : (
              <TileGrid className="sm:grid-cols-5 xl:grid-cols-9">
                <ActionTile area="leaf" icon={<CalendarCheck />} label={t("nav.attendance")} href="/parent/attendance" />
                <ActionTile area="sky" icon={<BookOpenCheck />} label={t("nav.homework")} href="/parent/homework" count={pickNum(current.stats as Rec, "homework.overdue") || undefined} />
                <ActionTile area="violet" icon={<Trophy />} label={t("nav.results")} href="/parent/results" />
                <ActionTile area="marigold" icon={<Wallet />} label={t("nav.fees")} href="/parent/fees" />
                <ActionTile area="clay" icon={<UtensilsCrossed />} label={t("family.home.lunch")} href="/parent/canteen" testId="tile-lunch" />
                <ActionTile area="marigold" icon={<Bus />} label={t("family.home.van")} href="/parent/transport" testId="tile-van" />
                <ActionTile area="indigo" icon={<CalendarDays />} label={t("nav.timetable")} href="/parent/timetable" />
                <ActionTile area="slate" icon={<UserCog />} label={t("nav.teachers")} href="/parent/teachers" />
                <ActionTile area="violet" icon={<FilePlus2 />} label={t("family.home.askReport")} href="/parent/reports?ask=1" testId="tile-ask-report" />
              </TileGrid>
              )}
            </section>

          </div>

          {(reports.length > 0 || pendingAsks > 0 || notices.length > 0) && (
            <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
              {(reports.length > 0 || pendingAsks > 0) && (
                <Panel title={t("family.pdash.latestReports")} action={<Button asChild variant="ghost" size="sm"><Link href="/parent/reports">{t("common.viewAll")}</Link></Button>} bodyClassName="px-2 pb-2">
                  <ul>
                    {pendingAsks > 0 && (
                      <li>
                        <Link href="/parent/reports" className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted/60">
                          <AreaIcon area="violet" size={38}>
                            <Clock3 />
                          </AreaIcon>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium leading-snug">{t("family.home.asksWaiting", { n: f.number(pendingAsks) })}</span>
                            <span className="block text-[13px] text-muted-foreground">{t("family.home.asksWaitingHint")}</span>
                          </span>
                          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                        </Link>
                      </li>
                    )}
                    {reports.map((r) => (
                      <li key={String(r.id)} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
                        <AreaIcon area="violet" size={38}>
                          <FileText />
                        </AreaIcon>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium leading-snug">
                            {tx(`enums.reportType.${r.reportType}`)}
                            {kids.length > 1 && nameOf(r.studentId) ? <span className="text-muted-foreground"> · {nameOf(r.studentId)}</span> : null}
                          </p>
                          <p className="flex flex-wrap gap-x-2 text-[13px] text-muted-foreground">
                            <bdi>{fullName(r.teacher as Rec)}</bdi>
                            <span>{f.date(r.completedAt)}</span>
                          </p>
                        </div>
                        <Button
                          size="icon"
                          variant="soft"
                          aria-label={t("classroom.reports.downloadPdf")}
                          onClick={() => void downloadFile(E.report.pdf(String(r.id)), `${nameOf(r.studentId)}-report.pdf`).catch((e: Error) => toast.error(e.message))}
                        >
                          <Download />
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              {notices.length > 0 && (
                <Panel title={t("school.dash.recentNotices")} action={<Button asChild variant="ghost" size="sm"><Link href="/notices">{t("common.viewAll")}</Link></Button>} bodyClassName="px-2 pb-2">
                  <ul>
                    {notices.slice(0, 4).map((n) => (
                      <li key={String(n.id)}>
                        <Link href="/notices" className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted/60">
                          <AreaIcon area="rose" size={38}>
                            <Megaphone />
                          </AreaIcon>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium leading-snug" dir="auto">
                              {String(n.title)}
                            </span>
                            <span className="block text-[13px] text-muted-foreground">{f.relative(n.createdAt ?? n.publishedAt)}</span>
                          </span>
                          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** "Science · Chapter 5 · due tomorrow" under a homework line. */
function HwHint({ h }: { h: Rec }) {
  const due = useDueWords()(h.dueDate);
  return (
    <span className="flex flex-wrap gap-x-1.5">
      <bdi className="truncate">{shown.subject(pickStr(h, "subject.name")) || String(h.title ?? "")}</bdi>
      <span className={DUE_TEXT[due.tone]}>· {due.text}</span>
    </span>
  );
}

/** One line of the child card: area icon, what it is, the answer; the whole line opens the page. */
function CardRow({ area, icon, label, value, hint, onClick, trailing, testId }: { area: Area; icon: ReactNode; label: ReactNode; value: ReactNode; hint?: ReactNode; onClick: () => void; trailing?: ReactNode; testId?: string }) {
  return (
    <li className="flex items-center gap-1 pe-3 sm:pe-4">
      <button type="button" onClick={onClick} data-testid={testId} className="group flex min-h-[68px] min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-start transition-colors hover:bg-muted/50 sm:px-5">
        <AreaIcon area={area} size={42}>
          {icon}
        </AreaIcon>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-muted-foreground">{label}</span>
          <span className="font-display block font-semibold leading-snug">{value}</span>
          {hint && <span className="mt-0.5 block text-[13px] text-muted-foreground">{hint}</span>}
        </span>
        {!trailing && <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />}
      </button>
      {trailing}
    </li>
  );
}

function ChildCard({ kid, go, nextHw, booking, studentAiOn, familyDue, feeInNeeds, restDay, className }: { /** Set on the school's weekly rest day: "No school today" instead of "not marked yet". */ restDay?: SchoolDay | null; /** The to-do list beside (on a phone: right below) already has this child's fee with a Pay button. */ feeInNeeds?: boolean; kid: Rec; go: (id: string, href: string) => void; nextHw?: Rec; booking?: Rec; studentAiOn: boolean; familyDue: number; className?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const dueWords = useDueWords();
  const c: Child = toChild(kid);
  const s = (kid.stats ?? {}) as Rec;
  const att = s.attendance as Rec | undefined;
  const today = (att?.today ?? null) as Rec | null;
  const status = today ? String(today.status) : "";
  const look = TODAY[status];
  // A mark always wins: a school that opens on its rest day and marks attendance shows the mark.
  const holiday = today ? null : (restDay ?? null);
  const pct = pickNum(s, "attendance.percentage");
  const latest = s.latestResult as Rec | null | undefined;
  const hwTodo = pickNum(s, "homework.pending");
  const hwLate = pickNum(s, "homework.overdue");
  const feeDue = pickNum(s, "fees.outstanding");
  const feeLate = pickNum(s, "fees.overdueCount");
  const nextDue = (s.fees as Rec | undefined)?.nextDue as Rec | null | undefined;
  const hwDue = nextHw ? dueWords(nextHw.dueDate) : null;
  const first = c.firstName || c.name;
  const feeRow = (
        <CardRow
          area="marigold"
          icon={<Wallet />}
          label={t("family.pdash.fees")}
          testId="child-fees"
          value={feeDue > 0 ? t("family.home.feeDue", { amount: f.money(feeDue) }) : pickNum(s, "fees.totalBilled") === 0 ? t("family.home.noBillsYet") : t("family.home.feePaid")}
          hint={
            feeDue > 0 ? (
              feeLate > 0 ? (
                <span className={DUE_TEXT.late}>{t("family.home.billsLate", { n: f.number(feeLate) })}</span>
              ) : nextDue ? (
                t("family.due.on", { date: f.dayMonth(nextDue.dueDate) })
              ) : undefined
            ) : familyDue > 0 ? (
              t("family.home.familyDue", { amount: f.money(familyDue) })
            ) : undefined
          }
          onClick={() => go(c.id, "/parent/fees")}
          trailing={
            feeDue > 0 ? (
              <Button size="sm" onClick={() => go(c.id, "/parent/fees?pay=1")} data-testid="child-pay">
                {t("family.home.pay")}
              </Button>
            ) : undefined
          }
        />
  );

  // Two boxes that read as one card on wide screens. On a phone the first (who, at school today?, fee to pay)
  // stays on top and the second (the month's figures) comes after the daily jobs.
  return (
    <>
    <section className={cn("surface overflow-hidden lg:col-span-3 lg:col-start-1 lg:row-start-1 lg:h-full lg:rounded-b-none lg:border-b-0 lg:shadow-none", className)} aria-label={c.name} data-testid="child-card">
      <div className="relative flex items-center gap-3.5 bg-gradient-to-br from-area-pine/[.10] via-area-leaf/[.05] to-transparent px-4 pb-4 pt-5 sm:px-5">
        <Avatar name={c.name} src={c.avatar} size={60} className="ring-[3px] ring-card" />
        <div className="min-w-0 flex-1">
          <h2 className="font-display truncate text-xl font-semibold leading-tight">
            <bdi>{c.name}</bdi>
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <bdi>
              {shown.clsSec(c.className, c.sectionName)}
            </bdi>
            {kid.rollNumber ? <span>{t("family.home.roll", { n: ltrIsolate(kid.rollNumber) })}</span> : c.uniqueId ? <span className="ltr-nums">{c.uniqueId}</span> : null}
          </p>
        </div>
        {c.relation && <Badge tone="outline" className="bg-card/70">{tx(`enums.relation.${c.relation}`)}</Badge>}
      </div>

      {att && (
        <div className="px-4 sm:px-5">
          <div data-testid="today-attendance" data-rest-day={holiday ? "true" : undefined} className={cn("flex items-center gap-3 rounded-2xl border p-3.5", look ? look.box : "border-border bg-muted/50")}>
            <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full [&_svg]:h-5 [&_svg]:w-5", look ? look.dot : holiday ? "bg-area-marigold/[.14] text-area-marigold" : "bg-card text-muted-foreground ring-1 ring-border")} aria-hidden>
              {look ? look.icon : holiday ? <Sun /> : <Clock3 />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[17px] font-semibold leading-snug">{today ? (status in TODAY_SAYS ? t(TODAY_SAYS[status as keyof typeof TODAY_SAYS], { name: first }) : t("family.pdash.today", { status: tx(`enums.attendance.${status}`) })) : holiday ? (holiday.holidayName ? t("family.home.holidayToday", { name: shown.holiday(holiday.holidayName) }) : t("family.home.noSchoolToday")) : t("family.home.todayNotMarked")}</p>
              <p className="text-[13px] text-muted-foreground">{today?.remarks ? <bdi>{String(today.remarks)}</bdi> : today ? f.longDay(new Date()) : holiday ? (holiday.nextSchoolDay ? t("family.home.noSchoolTodayHint", { day: f.longDay(dayAtNoon(holiday.nextSchoolDay)) }) : f.longDay(new Date())) : t("family.home.todayNotMarkedHint")}</p>
            </div>
          </div>
        </div>
      )}

      {feeDue > 0 && <ul className={cn("mt-3 border-t", feeInNeeds && "max-lg:hidden")}>{feeRow}</ul>}
      {(feeDue <= 0 || feeInNeeds) && <div className={cn("h-4", feeDue > 0 && "lg:hidden")} />}
    </section>
    <section className="surface overflow-hidden max-lg:order-3 lg:col-span-3 lg:col-start-1 lg:row-start-2 lg:-mt-6 lg:rounded-t-none" aria-label={t("family.home.moreAbout", { name: first })} data-testid="child-facts">
      <ul className="divide-y">
        <CardRow
          area="leaf"
          icon={<CalendarCheck />}
          label={t("family.sdash.attendanceMonth")}
          value={pickNum(s, "attendance.total") > 0 ? t("family.home.daysPresent", { a: f.number(pickNum(s, "attendance.present") + pickNum(s, "attendance.late")), b: f.number(pickNum(s, "attendance.total")) }) : t("family.home.noSchoolDays")}
          onClick={() => go(c.id, "/parent/attendance")}
          trailing={
            pickNum(s, "attendance.total") > 0 ? (
              <ProgressRing value={pct} size={48} thickness={5} tone={pct >= 75 ? "success" : "warning"} label={t("family.pdash.attendance")}>
                <span className="text-[11px]">{f.percent(Math.round(pct))}</span>
              </ProgressRing>
            ) : undefined
          }
        />
        <CardRow
          area="sky"
          icon={<BookOpenCheck />}
          label={t("family.pdash.homework")}
          value={hwTodo + hwLate > 0 ? t("family.home.hwToDo", { n: f.number(hwTodo + hwLate) }) : t("family.home.hwNone")}
          hint={
            hwLate > 0 ? (
              <span className={DUE_TEXT.late}>{t("family.sdash.overdue", { n: f.number(hwLate) })}</span>
            ) : nextHw && hwDue ? (
              <span className="flex flex-wrap gap-x-1.5">
                <bdi className="max-w-full truncate">{String(nextHw.title ?? "")}</bdi>
                <span className={DUE_TEXT[hwDue.tone]}>· {hwDue.text}</span>
              </span>
            ) : undefined
          }
          onClick={() => go(c.id, "/parent/homework")}
        />
        <CardRow
          area="violet"
          icon={<Trophy />}
          label={t("family.pdash.result")}
          value={
            latest ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="ltr-nums">{f.percent(pickNum(latest, "percentage"))}</span>
                {latest.grade ? (
                  <Badge tone="primary" className="bg-area-violet/[.12] text-area-violet">
                    <bdi dir="ltr">{String(latest.grade)}</bdi>
                  </Badge>
                ) : null}
              </span>
            ) : (
              t("family.sdash.noResult")
            )
          }
          hint={latest ? `${latest.term ? tx(`classroom.terms.${latest.term}`) : ""} ${ltrIsolate(latest.academicYear)}`.trim() : undefined}
          onClick={() => go(c.id, "/parent/results")}
        />
        {feeDue <= 0 && feeRow}
        {booking && (
          <CardRow area="indigo" icon={<Handshake />} label={t("ptm.title")} value={<span className="ltr-nums num-block">{`${f.dayMonth(booking.startAt)} · ${f.time(booking.startAt)}`}</span>} hint={t("family.home.meetingBooked")} onClick={() => go(c.id, "/parent/meetings")} />
        )}
        {studentAiOn && <CardRow area="violet" icon={<Sparkles />} label={t("family.home.aiLabel")} value={t("ai.plan.title")} onClick={() => go(c.id, "/parent/ai")} testId="child-ai-helper" />}
      </ul>
    </section>
    </>
  );
}

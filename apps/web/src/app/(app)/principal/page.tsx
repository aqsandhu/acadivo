"use client";

import Link from "next/link";
import { BellRing, CalendarCheck, FileClock, GraduationCap, Megaphone, MessageCircle, UserCog, UsersRound, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { DonutChart, ProgressBar } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";

export default function PrincipalDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.principal.dashboard);
  const d = q.data;
  const loading = q.initialLoading;
  const att = (d?.attendanceToday ?? {}) as Rec;
  const attData = [
    { label: tx("enums.attendance.PRESENT"), value: pickNum(att, "present"), color: "hsl(var(--success))" },
    { label: tx("enums.attendance.ABSENT"), value: pickNum(att, "absent"), color: "hsl(var(--destructive))" },
    { label: tx("enums.attendance.LATE"), value: pickNum(att, "late"), color: "hsl(var(--warning))" },
    { label: tx("enums.attendance.LEAVE"), value: pickNum(att, "leave"), color: "hsl(var(--info))" },
  ];
  const teachersTotal = pickNum(d, "counts.teachers") || 1;

  return (
    <div className="page-container">
      <Hero
        subtitle={t("school.dash.principalSubtitle")}
        actions={
          <>
            <Button asChild>
              <Link href="/principal/send">
                <BellRing /> {t("nav.sendNotification")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/notices">
                <Megaphone /> {t("school.dash.postNotice")}
              </Link>
            </Button>
          </>
        }
      />
      {q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard loading={loading} icon={<GraduationCap />} label={t("school.dash.students")} value={f.number(pickNum(d, "counts.students"))} hint={`${f.number(pickNum(d, "counts.classes"))} ${t("school.dash.classes")}`} href="/principal/students" />
            <StatCard loading={loading} tone="blue" icon={<UserCog />} label={t("school.dash.teachers")} value={f.number(pickNum(d, "counts.teachers"))} href="/principal/teachers" />
            <StatCard loading={loading} tone="violet" icon={<UsersRound />} label={t("school.dash.parents")} value={f.number(pickNum(d, "counts.parents"))} href="/principal/parents" />
            <StatCard loading={loading} tone="amber" icon={<CalendarCheck />} label={t("school.dash.attendanceToday")} value={f.percent(pickNum(att, "rate"))} hint={t("school.dash.notMarked", { n: f.number(pickNum(att, "notMarked")) })} href="/principal/reports" />
          </StatGrid>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("school.dash.attendanceBreakdown")}>
              <DonutChart data={attData} center={f.percent(pickNum(att, "rate"))} centerLabel={t("school.reports.rate")} format={f.number} />
            </Panel>
            <Panel title={t("nav.fees")} action={<Button asChild variant="ghost" size="sm"><Link href="/principal/reports?tab=fees">{t("common.viewAll")}</Link></Button>}>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-success/10 text-success">
                    <Wallet className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm text-muted-foreground">{t("school.dash.feesCollected")}</p>
                    <p className="text-xl font-bold">{f.money(pickNum(d, "fees.collectedThisMonth"))}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                    <Wallet className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm text-muted-foreground">{t("school.dash.outstanding")}</p>
                    <p className="text-xl font-bold">{f.money(pickNum(d, "fees.outstanding"))}</p>
                    <p className="text-xs text-muted-foreground">{t("school.dash.defaulters", { n: f.number(pickNum(d, "fees.defaulters")) })}</p>
                  </div>
                </div>
              </div>
            </Panel>
            <Panel title={t("school.dash.activeTeachers")}>
              <p className="text-3xl font-bold ltr-nums">
                {f.number(pickNum(d, "teachers.active7d"))} <span className="text-base font-normal text-muted-foreground">/ {f.number(pickNum(d, "counts.teachers"))}</span>
              </p>
              <ProgressBar className="mt-3" value={pickNum(d, "teachers.active7d")} max={teachersTotal} tone="success" label={t("school.dash.activeTeachers")} />
              <div className="mt-5 space-y-2 text-sm">
                <Link href="/principal/reports?tab=requests" className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 hover:bg-muted">
                  <span className="flex items-center gap-2">
                    <FileClock className="h-4 w-4 text-warning" /> {t("school.dash.pendingReports")}
                  </span>
                  <b className="ltr-nums">{f.number(pickNum(d, "pendingReportRequests"))}</b>
                </Link>
                <Link href="/messages" className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 hover:bg-muted">
                  <span className="flex items-center gap-2">
                    <MessageCircle className="h-4 w-4 text-primary" /> {t("nav.messages")}
                  </span>
                  <b className="ltr-nums">{f.number(pickNum(d, "unreadMessages"))}</b>
                </Link>
              </div>
            </Panel>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("school.dash.recentNotices")} action={<Button asChild variant="ghost" size="sm"><Link href="/notices">{t("common.viewAll")}</Link></Button>}>
              {asList<Rec>(d?.recentNotices).length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="divide-y">
                  {asList<Rec>(d?.recentNotices).map((n) => (
                    <li key={String(n.id)} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{String(n.title)}</p>
                        <p className="text-xs text-muted-foreground">{f.relative(n.createdAt)}</p>
                      </div>
                      <div className="flex gap-1">
                        {n.isPinned && <Badge tone="primary">{t("common.pinned")}</Badge>}
                        {n.priority && n.priority !== "NORMAL" && <Badge tone={toneFor(String(n.priority))}>{tx(`enums.priority.${n.priority}`)}</Badge>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("comms.compose.recent")} action={<Button asChild variant="ghost" size="sm"><Link href="/principal/send">{t("nav.sendNotification")}</Link></Button>}>
              {asList<Rec>(d?.recentNotifications).length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="divide-y">
                  {asList<Rec>(d?.recentNotifications).map((n) => (
                    <li key={String(n.id)} className="py-2.5">
                      <p className="truncate font-medium">{String(n.title ?? "")}</p>
                      <p className="text-xs text-muted-foreground">
                        {f.relative(n.createdAt)} · {t("comms.compose.sentTo", { n: pickNum(n, "recipientCount", "recipients", "sentCount") })}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

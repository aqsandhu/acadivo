"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpenCheck, CalendarCheck, ChevronRight, Download, FileText, MessageCircle, Sparkles, Trophy, UsersRound, Wallet } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { ProgressBar } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { toChild, useChild } from "@/components/learner/ChildContext";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { useEntitlements } from "@/lib/hooks/billing";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";

export default function ParentDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const { setChildId } = useChild();
  const q = useApi<Rec>(E.parent.dashboard);
  // Optional student AI helper: offered only when the school's plan allows it.
  const studentAiOn = useEntitlements().has("AI_STUDENT_VERIFY") === true;
  const d = q.data;
  const loading = q.initialLoading;
  const kids = asList<Rec>(d?.children);
  const reports = asList<Rec>(d?.reports);
  const nameOf = (sid: unknown) => {
    const k = kids.find((x) => String(x.id) === String(sid));
    return k ? String(k.firstName ?? "") : "";
  };
  const go = (id: string, href: string) => {
    setChildId(id);
    router.push(href);
  };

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
      ) : (
        <div className="space-y-6">
          <StatGrid cols={3}>
            <StatCard loading={loading} icon={<UsersRound />} label={t("family.pdash.children")} value={f.number(pickNum(d, "totals.children"))} />
            <StatCard loading={loading} tone="rose" icon={<Wallet />} label={t("family.pdash.outstanding")} value={f.money(pickNum(d, "totals.feesOutstanding"))} href="/parent/fees" />
            <StatCard loading={loading} tone="violet" icon={<FileText />} label={t("family.pdash.pendingRequests")} value={f.number(pickNum(d, "totals.pendingReportRequests"))} href="/parent/reports" />
          </StatGrid>
          <TodayCards base="/parent" role="PARENT" />

          {loading ? (
            <div className="surface p-4">
              <ListSkeleton rows={3} />
            </div>
          ) : kids.length === 0 ? (
            <div className="surface">
              <EmptyState icon={<UsersRound className="h-7 w-7" />} title={t("family.pdash.noChildren")} />
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {kids.map((k) => {
                const c = toChild(k);
                const s = (k.stats ?? {}) as Rec;
                const latest = s.latestResult as Rec | null | undefined;
                const att = pickNum(s, "attendance.percentage");
                const today = ((s.attendance as Rec | undefined)?.today ?? null) as Rec | null;
                return (
                  <section key={c.id} className="surface p-5" aria-label={c.name}>
                    <div className="mb-4 flex items-center gap-3">
                      <Avatar name={c.name} src={c.avatar} size={52} />
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-lg font-bold">{c.name}</h2>
                        <p className="truncate text-sm text-muted-foreground">
                          {c.className}
                          {c.sectionName ? ` – ${c.sectionName}` : ""} · <span className="ltr-nums">{c.uniqueId}</span>
                        </p>
                      </div>
                      {c.relation && <Badge tone="outline">{tx(`enums.relation.${c.relation}`)}</Badge>}
                    </div>
                    {(s.attendance as Rec | undefined) && (
                      <p className="mb-3" data-testid="today-attendance">
                        {today ? (
                          <Badge tone={toneFor(String(today.status))} className="text-sm">
                            {t("family.pdash.today", { status: tx(`enums.attendance.${today.status}`) })}
                          </Badge>
                        ) : (
                          <Badge tone="outline" className="text-sm">
                            {t("family.pdash.todayNotMarked")}
                          </Badge>
                        )}
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <button type="button" onClick={() => go(c.id, "/parent/attendance")} className="rounded-xl bg-muted/40 p-3 text-start hover:bg-muted">
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <CalendarCheck className="h-3.5 w-3.5" /> {t("family.pdash.attendance")}
                        </p>
                        <p className="mt-1 text-xl font-bold ltr-nums">{f.percent(att)}</p>
                        <ProgressBar className="mt-2" value={att} max={100} tone={att >= 75 ? "success" : "warning"} label={t("family.pdash.attendance")} />
                      </button>
                      <button type="button" onClick={() => go(c.id, "/parent/homework")} className="rounded-xl bg-muted/40 p-3 text-start hover:bg-muted">
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <BookOpenCheck className="h-3.5 w-3.5" /> {t("family.pdash.homework")}
                        </p>
                        <p className="mt-1 text-xl font-bold ltr-nums">{f.number(pickNum(s, "homework.pending"))}</p>
                        {pickNum(s, "homework.overdue") > 0 && <p className="text-xs text-destructive">{t("family.sdash.overdue", { n: f.number(pickNum(s, "homework.overdue")) })}</p>}
                      </button>
                      <button type="button" onClick={() => go(c.id, "/parent/results")} className="rounded-xl bg-muted/40 p-3 text-start hover:bg-muted">
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Trophy className="h-3.5 w-3.5" /> {t("family.pdash.result")}
                        </p>
                        <p className="mt-1 text-xl font-bold ltr-nums">{latest ? f.percent(pickNum(latest, "percentage")) : "—"}</p>
                        {latest?.grade && <p className="text-xs text-muted-foreground"><bdi dir="ltr">{String(latest.grade)}</bdi></p>}
                      </button>
                      <button type="button" onClick={() => go(c.id, "/parent/fees")} className="rounded-xl bg-muted/40 p-3 text-start hover:bg-muted">
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Wallet className="h-3.5 w-3.5" /> {t("family.pdash.fees")}
                        </p>
                        <p className="mt-1 text-xl font-bold ltr-nums">{f.money(pickNum(s, "fees.outstanding"))}</p>
                        {pickNum(s, "fees.overdueCount") > 0 && <p className="text-xs text-destructive">{t("family.fees.overdue", { n: f.number(pickNum(s, "fees.overdueCount")) })}</p>}
                      </button>
                    </div>
                    {studentAiOn && (
                      <button type="button" onClick={() => go(c.id, "/parent/ai")} className="mt-3 flex w-full items-center gap-2 rounded-xl border border-dashed border-primary/30 p-3 text-start text-sm hover:bg-primary/5" data-testid="child-ai-helper">
                        <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                        <span className="min-w-0 flex-1 font-medium">{t("ai.plan.title")}</span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" aria-hidden />
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("family.pdash.latestReports")} action={<Button asChild variant="ghost" size="sm"><Link href="/parent/reports">{t("common.viewAll")}</Link></Button>}>
              {reports.length === 0 ? (
                <EmptyState compact icon={<FileText className="h-7 w-7" />} />
              ) : (
                <ul className="divide-y">
                  {reports.map((r) => (
                    <li key={String(r.id)} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {nameOf(r.studentId)} · {tx(`enums.reportType.${r.reportType}`)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {fullName(r.teacher as Rec)} · {f.date(r.completedAt)}
                        </p>
                      </div>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("classroom.reports.downloadPdf")}
                        onClick={() => void downloadFile(E.report.pdf(String(r.id)), `${nameOf(r.studentId)}-report.pdf`).catch((e: Error) => toast.error(e.message))}
                      >
                        <Download />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("school.dash.recentNotices")} action={<Button asChild variant="ghost" size="sm"><Link href="/notices">{t("common.viewAll")}</Link></Button>}>
              {asList<Rec>(d?.announcements).length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="divide-y">
                  {asList<Rec>(d?.announcements).map((n) => (
                    <li key={String(n.id)} className="py-2.5">
                      <p className="truncate font-medium">{String(n.title)}</p>
                      <p className="text-xs text-muted-foreground">{f.relative(n.createdAt ?? n.publishedAt)}</p>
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

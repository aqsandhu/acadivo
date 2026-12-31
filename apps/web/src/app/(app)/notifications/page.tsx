"use client";

import { useState } from "react";
import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { dirOf, useFormat } from "@/lib/i18n/format";
import { notifKindLabel, useNotifications } from "@/lib/realtime/NotificationsProvider";
import { cn } from "@/lib/utils";
import { isToday, NotificationKindIcon } from "@/components/layout/notification-kind";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { useAuth } from "@/lib/auth/AuthProvider";

export default function NotificationsPage() {
  const { t, tx } = useI18n();
  const { user } = useAuth();
  const f = useFormat();
  const toast = useToast();
  const { open, markAllRead, unread, refresh } = useNotifications();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.notifications.list, { page, limit: 20, ...(filter === "unread" ? { unreadOnly: "true" } : {}) });
  const rows = asList<Rec>(q.data, "notifications");

  const remove = async (id: string) => {
    try {
      await api.delete(E.notifications.remove(id));
      invalidate(E.notifications.list);
      void refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const shown = rows.filter((n) => filter === "all" || !n.isRead);
  const today = shown.filter((n) => isToday(n.createdAt));
  const earlier = shown.filter((n) => !isToday(n.createdAt));
  const sections = [
    { key: "today", title: t("shell.today"), rows: today },
    { key: "earlier", title: t("shell.earlier"), rows: earlier },
  ].filter((s) => s.rows.length > 0);

  return (
    <div className="page-container max-w-3xl">
      <PageHeader
        icon={<Bell />}
        title={t("comms.notifications.title")}
        description={t("comms.notifications.subtitle")}
        actions={
          unread > 0 && (
            <Button variant="outline" onClick={() => void markAllRead().then(() => q.reload()).catch((e: Error) => toast.error(e.message))}>
              <CheckCheck /> {t("shell.markAllRead")}
            </Button>
          )
        }
      />
      <Tabs
        className="mb-4"
        value={filter}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
        items={[
          { value: "all", label: t("comms.notifications.all") },
          { value: "unread", label: t("comms.notifications.unreadOnly"), count: unread },
        ]}
      />
      <p className="mb-3 flex items-center gap-2 px-1 text-sm text-muted-foreground" aria-live="polite">
        <span className={cn("h-2.5 w-2.5 rounded-full", unread > 0 ? "bg-primary" : "bg-success")} aria-hidden />
        {unread > 0 ? t("shell.unreadCount", { count: f.number(unread) }) : t("shell.allRead")}
      </p>
      {q.initialLoading ? (
        <div className="surface p-5">
          <ListSkeleton rows={6} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : shown.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<Bell className="h-7 w-7" />} title={t("comms.notifications.empty")} description={user?.role === "SUPER_ADMIN" ? t("comms.notifications.emptyBodyPlatform") : t("comms.notifications.emptyBody")} />
        </div>
      ) : (
        <div className="space-y-5">
          {sections.map((section) => (
            <section key={section.key} aria-labelledby={`notif-${section.key}`}>
              <h2 id={`notif-${section.key}`} className="mb-2 flex items-center gap-2 px-1 text-[13px] font-semibold text-muted-foreground ltr:uppercase ltr:tracking-[0.08em]">
                {section.title}
                <span className="rounded-full bg-muted px-2 py-px text-[11.5px] font-medium normal-case tracking-normal ltr-nums">{f.number(section.rows.length)}</span>
              </h2>
              <ul className="surface divide-y divide-border/70 overflow-hidden">
                {section.rows.map((n) => {
                  const isNew = !n.isRead;
                  return (
                    <li key={String(n.id)} className={cn("group relative transition-colors", isNew ? "bg-primary/[.05] hover:bg-primary/[.08]" : "hover:bg-muted/50")}>
                      {isNew && <span className="absolute inset-y-3 start-0 w-1 rounded-e-full bg-primary" aria-hidden />}
                      {/* The whole row opens the notification; the delete button sits on top of it, at the end. */}
                      <button type="button" onClick={() => open(n)} className="flex w-full items-start gap-3.5 py-4 pe-14 ps-4 text-start outline-none focus-visible:bg-muted/60 sm:ps-5">
                        <NotificationKindIcon n={n} size={44} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className={cn("text-[15px] leading-relaxed", isNew ? "font-semibold text-foreground" : "font-medium text-foreground/85")}>{String(n.title ?? "")}</span>
                            {isNew && <Badge tone="primary">{t("shell.newBadge")}</Badge>}
                            {(n.priority === "HIGH" || n.priority === "URGENT") && <Badge tone="danger">{tx(`enums.priority.${n.priority}`)}</Badge>}
                          </span>
                          <span dir={dirOf(n.body)} className="mt-1 block whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{String(n.body ?? "")}</span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                            {n.type && <span className="font-medium">{tx(`enums.notificationType.${notifKindLabel(n)}`)}</span>}
                            {n.type && <span aria-hidden>·</span>}
                            <span>{section.key === "today" ? f.relative(n.createdAt) : f.dateTime(n.createdAt)}</span>
                          </span>
                        </span>
                        {isNew && <span className="sr-only">{t("comms.notifications.unreadOnly")}</span>}
                      </button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("common.delete")}
                        title={t("shell.deleteNotification")}
                        className="absolute end-1.5 top-2.5 text-muted-foreground/70 hover:bg-destructive/10 hover:text-destructive sm:end-3"
                        onClick={() => void remove(String(n.id))}
                      >
                        <Trash2 />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {q.meta && shown.length > 0 && (
        <div className="surface mt-4 overflow-hidden [&>*]:border-t-0">
          <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />
        </div>
      )}
    </div>
  );
}


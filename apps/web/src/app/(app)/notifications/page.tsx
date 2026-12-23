"use client";

import { useState } from "react";
import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { cn } from "@/lib/utils";
import { NotificationIcon } from "@/components/feature/NotificationIcon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";

export default function NotificationsPage() {
  const { t, tx } = useI18n();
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

  return (
    <div className="page-container max-w-4xl">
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
      <div className="surface overflow-hidden">
        {q.initialLoading ? (
          <div className="p-5">
            <ListSkeleton rows={6} />
          </div>
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Bell className="h-7 w-7" />} title={t("comms.notifications.empty")} description={t("comms.notifications.emptyBody")} />
        ) : (
          <ul className="divide-y">
            {rows
              .filter((n) => filter === "all" || !n.isRead)
              .map((n) => (
                <li key={String(n.id)} className={cn("group flex items-start gap-3 px-4 py-4 sm:px-5", !n.isRead && "bg-primary/[0.04]")}>
                  <NotificationIcon type={String(n.type ?? "")} />
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => open(n)}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cn("text-[15px]", !n.isRead && "font-semibold")}>{String(n.title ?? "")}</p>
                      {n.type && <Badge tone="neutral">{tx(`enums.notificationType.${notifKindLabel(n)}`)}</Badge>}
                      {(n.priority === "HIGH" || n.priority === "URGENT") && <Badge tone="danger">{tx(`enums.priority.${n.priority}`)}</Badge>}
                    </div>
                    <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{String(n.body ?? "")}</p>
                    <p className="mt-1.5 text-xs text-muted-foreground">{f.dateTime(n.createdAt)}</p>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {!n.isRead && <span className="h-2.5 w-2.5 rounded-full bg-primary" aria-label={t("comms.notifications.unreadOnly")} />}
                    <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} className="opacity-60 group-hover:opacity-100" onClick={() => void remove(String(n.id))}>
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
          </ul>
        )}
        {q.meta && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      </div>
    </div>
  );
}

/** Live-class and PTM notices travel as TIMETABLE_CHANGE; label them by what they are. */
function notifKindLabel(n: Rec): string {
  const kind = String((n.data as Rec | undefined)?.kind ?? "");
  if (kind === "live_class") return "LIVE_CLASS";
  if (kind === "ptm" || kind.startsWith("ptm")) return "PTM";
  return String(n.type);
}

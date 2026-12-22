"use client";

import * as Popover from "@radix-ui/react-popover";
import Link from "next/link";
import { Bell, CheckCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { NotificationIcon } from "@/components/feature/NotificationIcon";

export function NotificationBell() {
  const { t } = useI18n();
  const f = useFormat();
  const { unread, recent, open, markAllRead } = useNotifications();
  const { connected } = useRealtime();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={t("shell.notificationsLabel", { count: unread })}>
          <Bell className="!h-5 !w-5" />
          {unread > 0 && (
            <span className="absolute end-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground ltr-nums">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(92vw,380px)] rounded-xl border bg-popover text-popover-foreground shadow-lift animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div>
              <p className="font-semibold">{t("nav.notifications")}</p>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-success" : "bg-warning")} aria-hidden />
                {connected ? t("shell.realtimeOn") : t("shell.realtimeOff")}
              </p>
            </div>
            {unread > 0 && (
              <Button variant="ghost" size="sm" onClick={() => void markAllRead().catch(() => undefined)}>
                <CheckCheck /> {t("shell.markAllRead")}
              </Button>
            )}
          </div>
          <ul className="max-h-[60vh] divide-y overflow-y-auto">
            {recent.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t("shell.noNewNotifications")}</li>}
            {recent.map((n, i) => (
              <li key={String(n.id ?? i)}>
                <Popover.Close asChild>
                  <button type="button" onClick={() => open(n)} className={cn("flex w-full items-start gap-3 px-4 py-3 text-start hover:bg-muted/60", !n.isRead && "bg-primary/5")}>
                    <NotificationIcon type={String(n.type ?? "")} />
                    <div className="min-w-0 flex-1">
                      <p className={cn("line-clamp-1 text-sm", !n.isRead && "font-semibold")}>{String(n.title ?? "")}</p>
                      <p className="line-clamp-2 text-xs text-muted-foreground">{String(n.body ?? "")}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">{f.relative(n.createdAt)}</p>
                    </div>
                    {!n.isRead && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                  </button>
                </Popover.Close>
              </li>
            ))}
          </ul>
          <Popover.Close asChild>
            <Link href="/notifications" className="block border-t px-4 py-3 text-center text-sm font-semibold text-primary hover:bg-muted/50">
              {t("shell.seeAllNotifications")}
            </Link>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

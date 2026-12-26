"use client";
/** The notification popover (Radix). Loaded lazily by NotificationBell — see lib/lazy.ts. */

import * as Popover from "@radix-ui/react-popover";
import Link from "next/link";
import { CheckCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { NotificationKindIcon } from "./notification-kind";
import { BellButton } from "./NotificationBell";

export function NotificationBellPopover({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const { unread, recent, open, markAllRead } = useNotifications();
  const { connected } = useRealtime();
  return (
    <Popover.Root defaultOpen={defaultOpen}>
      <Popover.Trigger asChild>
        <BellButton />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(94vw,400px)] overflow-hidden rounded-3xl border bg-popover text-popover-foreground shadow-lift outline-none animate-in fade-in zoom-in-95 focus-visible:ring-0 focus-visible:ring-offset-0">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div>
              <p className="font-display font-semibold">{t("nav.notifications")}</p>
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
          <ul className="max-h-[min(60vh,calc(100dvh-11rem))] space-y-0.5 overflow-y-auto overscroll-contain p-1.5 pb-3">
            {recent.length === 0 && (
              <li className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
                <span className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-success/[.12] text-[hsl(var(--success-ink))]" aria-hidden>
                  <CheckCheck className="h-6 w-6" />
                </span>
                {t("shell.noNewNotifications")}
              </li>
            )}
            {recent.map((n, i) => (
              <li key={String(n.id ?? i)}>
                <Popover.Close asChild>
                  <button type="button" onClick={() => open(n)} className={cn("flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-start transition-colors hover:bg-muted/70", !n.isRead && "bg-primary/[.06]")}>
                    <NotificationKindIcon n={n} size={38} />
                    <div className="min-w-0 flex-1">
                      {/* dir=auto: an English notice inside the Urdu page keeps its full stop at the end, and the other way round. */}
                      <p dir="auto" className={cn("line-clamp-1 text-start text-sm", !n.isRead && "font-semibold")}>{String(n.title ?? "")}</p>
                      <p dir="auto" className="line-clamp-2 text-start text-xs text-muted-foreground">{String(n.body ?? "")}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{f.relative(n.createdAt)}</p>
                    </div>
                    {!n.isRead && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-primary" aria-hidden />}
                  </button>
                </Popover.Close>
              </li>
            ))}
          </ul>
          <Popover.Close asChild>
            <Link href="/notifications" className="flex min-h-12 items-center justify-center border-t px-4 text-sm font-semibold text-primary transition-colors hover:bg-muted/50">
              {t("shell.seeAllNotifications")}
            </Link>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

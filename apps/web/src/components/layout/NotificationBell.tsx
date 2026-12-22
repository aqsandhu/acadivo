"use client";

import { forwardRef, useState, type ComponentPropsWithoutRef } from "react";
import { Bell } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { useDeferredImport } from "@/lib/lazy";
import { Button } from "@/components/ui/button";

/** The bell with its unread badge (also the popover's trigger). */
export const BellButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(function BellButton(props, ref) {
  const { t } = useI18n();
  const { unread } = useNotifications();
  return (
    <Button ref={ref} variant="ghost" size="icon" className="relative" aria-label={t("shell.notificationsLabel", { count: unread })} {...props}>
      <Bell className="!h-5 !w-5" />
      {unread > 0 && (
        <span className="absolute end-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground ltr-nums">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Button>
  );
});

/**
 * Notification bell. The popover (Radix + positioning, ~30 kB) is not in the first-load
 * bundle: it loads when the browser is idle, or at once on hover / focus / tap.
 */
export function NotificationBell() {
  const [Popover, load] = useDeferredImport(() => import("./NotificationBellPopover").then((m) => m.NotificationBellPopover));
  const [openOnLoad, setOpenOnLoad] = useState(false);
  if (Popover) return <Popover defaultOpen={openOnLoad} />;
  return (
    <BellButton
      aria-haspopup="dialog"
      aria-expanded={false}
      onPointerEnter={load}
      onFocus={load}
      onClick={() => {
        setOpenOnLoad(true);
        load();
      }}
    />
  );
}

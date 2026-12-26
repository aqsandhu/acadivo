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
        <span className="absolute end-0.5 top-0.5 flex h-[19px] min-w-[19px] items-center justify-center rounded-full border-2 border-background bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground ltr-nums">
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

import { Bell, Bus, CalendarCheck, CalendarClock, ClipboardList, FileCheck2, Gift, GraduationCap, Handshake, HeartHandshake, Library, Megaphone, MessageCircle, Trophy, UtensilsCrossed, Video, Wallet, type LucideIcon } from "lucide-react";
import type { Area } from "@/lib/areas";
import type { Rec } from "@/lib/api/types";
import { notifKindLabel } from "@/lib/realtime/NotificationsProvider";
import { AreaIcon } from "@/components/ui/area-icon";

/** A notification wears the colour and icon of the area of school life it is about. */
const KIND: Record<string, { area: Area; icon: LucideIcon }> = {
  ANNOUNCEMENT: { area: "rose", icon: Megaphone },
  MESSAGE: { area: "teal", icon: MessageCircle },
  REPORT_READY: { area: "violet", icon: FileCheck2 },
  FEE_DUE: { area: "marigold", icon: Wallet },
  CASH: { area: "marigold", icon: Wallet },
  ATTENDANCE_ALERT: { area: "leaf", icon: CalendarCheck },
  HOMEWORK: { area: "sky", icon: ClipboardList },
  RESULT: { area: "violet", icon: Trophy },
  TIMETABLE_CHANGE: { area: "indigo", icon: CalendarClock },
  ADVERTISEMENT: { area: "rose", icon: Gift },
  TRANSPORT: { area: "marigold", icon: Bus },
  LIVE_CLASS: { area: "teal", icon: Video },
  PTM: { area: "indigo", icon: Handshake },
  ALUMNI: { area: "indigo", icon: GraduationCap },
  MENTORSHIP: { area: "coral", icon: HeartHandshake },
  LIBRARY: { area: "clay", icon: Library },
  CANTEEN: { area: "clay", icon: UtensilsCrossed },
};

export function notificationKind(n: Rec): { area: Area; icon: LucideIcon } {
  return KIND[notifKindLabel(n)] ?? KIND[String(n.type ?? "")] ?? { area: "slate", icon: Bell };
}

/** Icon tile of a notification: solid while it is unread, soft once read. */
export function NotificationKindIcon({ n, size = 40 }: { n: Rec; size?: number }) {
  const { area, icon: Icon } = notificationKind(n);
  return (
    <AreaIcon area={area} solid={!n.isRead} size={size}>
      <Icon aria-hidden />
    </AreaIcon>
  );
}

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" });

/** Did this arrive today (school time, PKT)? */
export function isToday(value: unknown, now: Date = new Date()): boolean {
  const d = new Date(String(value ?? ""));
  return !Number.isNaN(d.getTime()) && DAY.format(d) === DAY.format(now);
}

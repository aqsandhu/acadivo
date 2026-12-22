import { Bell, CalendarClock, CalendarX, ClipboardList, FileCheck2, Gift, Megaphone, MessageCircle, Trophy, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

const map: Record<string, { icon: typeof Bell; cls: string }> = {
  ANNOUNCEMENT: { icon: Megaphone, cls: "bg-chart-2/15 text-chart-2" },
  MESSAGE: { icon: MessageCircle, cls: "bg-primary/10 text-primary" },
  REPORT_READY: { icon: FileCheck2, cls: "bg-success/15 text-success" },
  FEE_DUE: { icon: Wallet, cls: "bg-warning/15 text-warning" },
  ATTENDANCE_ALERT: { icon: CalendarX, cls: "bg-destructive/10 text-destructive" },
  HOMEWORK: { icon: ClipboardList, cls: "bg-chart-5/15 text-chart-5" },
  RESULT: { icon: Trophy, cls: "bg-chart-3/15 text-chart-3" },
  TIMETABLE_CHANGE: { icon: CalendarClock, cls: "bg-info/10 text-info" },
  ADVERTISEMENT: { icon: Gift, cls: "bg-chart-4/15 text-chart-4" },
};

export function NotificationIcon({ type, className }: { type: string; className?: string }) {
  const m = map[type] ?? { icon: Bell, cls: "bg-muted text-muted-foreground" };
  const Icon = m.icon;
  return (
    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", m.cls, className)} aria-hidden>
      <Icon className="h-4 w-4" />
    </span>
  );
}

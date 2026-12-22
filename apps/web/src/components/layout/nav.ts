import {
  BarChart3,
  Bell,
  BookOpen,
  BookOpenCheck,
  Building2,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  CreditCard,
  FileText,
  GraduationCap,
  Activity,
  LayoutDashboard,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Gift,
  PenSquare,
  School,
  Send,
  Settings,
  ScrollText,
  ShieldCheck,
  Sigma,
  Trophy,
  UserCog,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "@/lib/api/types";
import type { TKey } from "@/lib/i18n/I18nProvider";
import type { SuperAdminPermission } from "@/lib/auth/roles";

export interface NavItem {
  href: string;
  label: TKey;
  icon: LucideIcon;
  /** Shown in the phone bottom bar. */
  mobile?: boolean;
  permission?: SuperAdminPermission;
  badge?: "notifications" | "messages";
}

export interface NavGroup {
  label: TKey;
  items: NavItem[];
}

const common = (base: string, opts: { offers?: boolean } = {}): NavGroup => ({
  label: "nav.groupCommunication",
  items: (
    [
      { href: "/messages", label: "nav.messages", icon: MessageCircle, badge: "messages", mobile: true },
      { href: "/notices", label: "nav.notices", icon: Megaphone },
      { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications" },
      ...(opts.offers === false ? [] : [{ href: "/offers", label: "nav.offers", icon: Gift }]),
    ] as NavItem[]
  ).map((i) => ({ ...i, href: i.href.startsWith("/") ? i.href : `${base}/${i.href}` })),
});

export const NAV: Record<Role, NavGroup[]> = {
  SUPER_ADMIN: [
    {
      label: "nav.groupMain",
      items: [
        { href: "/super-admin", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/super-admin/schools", label: "nav.schools", icon: Building2, mobile: true, permission: "SCHOOLS_MANAGE" },
        { href: "/super-admin/subscriptions", label: "nav.subscriptions", icon: CreditCard, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/analytics", label: "nav.analytics", icon: BarChart3, mobile: true, permission: "ANALYTICS_VIEW" },
      ],
    },
    {
      label: "nav.groupPlatform",
      items: [
        { href: "/super-admin/broadcast", label: "nav.broadcast", icon: Send, permission: "ANNOUNCEMENTS_SEND" },
        { href: "/super-admin/ads", label: "nav.ads", icon: Megaphone, permission: "ADS_MANAGE" },
        { href: "/super-admin/users", label: "nav.allUsers", icon: Users, permission: "USERS_DATA_VIEW" },
        { href: "/super-admin/team", label: "nav.superAdmins", icon: ShieldCheck, permission: "SUPER_ADMINS_MANAGE" },
        { href: "/super-admin/audit", label: "nav.audit", icon: ScrollText, permission: "AUDIT_VIEW" },
        { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications", mobile: true },
      ],
    },
  ],
  PRINCIPAL: [
    {
      label: "nav.groupMain",
      items: [
        { href: "/principal", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/principal/send", label: "nav.sendNotification", icon: Send, mobile: true },
        { href: "/principal/reports", label: "nav.reports", icon: BarChart3, mobile: true },
      ],
    },
    {
      label: "nav.groupPeople",
      items: [
        { href: "/principal/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/principal/students", label: "nav.students", icon: GraduationCap },
        { href: "/principal/parents", label: "nav.parents", icon: UsersRound },
      ],
    },
    {
      label: "nav.groupAcademics",
      items: [
        { href: "/principal/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/principal/exams", label: "nav.exams", icon: Trophy },
        { href: "/principal/grading", label: "nav.grading", icon: Sigma },
      ],
    },
    {
      label: "nav.groupFinance",
      items: [{ href: "/principal/fees", label: "nav.fees", icon: Wallet, mobile: true }],
    },
    common("/principal"),
  ],
  ADMIN: [
    {
      label: "nav.groupMain",
      items: [
        { href: "/admin", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/admin/send", label: "nav.sendNotification", icon: Send },
        { href: "/admin/analytics", label: "nav.analytics", icon: BarChart3 },
        { href: "/admin/teacher-activity", label: "nav.teacherActivity", icon: Activity },
      ],
    },
    {
      label: "nav.groupPeople",
      items: [
        { href: "/admin/students", label: "nav.students", icon: GraduationCap, mobile: true },
        { href: "/admin/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/admin/parents", label: "nav.parents", icon: UsersRound },
      ],
    },
    {
      label: "nav.groupAcademics",
      items: [
        { href: "/admin/classes", label: "nav.classes", icon: School },
        { href: "/admin/subjects", label: "nav.subjects", icon: BookOpen },
        { href: "/admin/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/admin/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/admin/exams", label: "nav.exams", icon: Trophy },
        { href: "/admin/grading", label: "nav.grading", icon: Sigma },
      ],
    },
    {
      label: "nav.groupFinance",
      items: [{ href: "/admin/fees", label: "nav.fees", icon: Wallet, mobile: true }],
    },
    common("/admin"),
    { label: "nav.groupAccount", items: [{ href: "/admin/settings", label: "nav.settings", icon: Settings }] },
  ],
  TEACHER: [
    {
      label: "nav.groupClassroom",
      items: [
        { href: "/teacher", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/teacher/attendance", label: "nav.attendance", icon: CalendarCheck, mobile: true },
        { href: "/teacher/homework", label: "nav.homework", icon: PenSquare, mobile: true },
        { href: "/teacher/marks", label: "nav.marks", icon: Trophy },
        { href: "/teacher/questions", label: "nav.qa", icon: MessagesSquare },
        { href: "/teacher/reports", label: "nav.reports", icon: FileText },
        { href: "/teacher/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/teacher/send", label: "nav.sendNotification", icon: Send },
      ],
    },
    common("/teacher"),
  ],
  STUDENT: [
    {
      label: "nav.groupLearning",
      items: [
        { href: "/student", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/student/homework", label: "nav.homework", icon: BookOpenCheck, mobile: true },
        { href: "/student/questions", label: "nav.qa", icon: MessagesSquare, mobile: true },
        { href: "/student/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/student/results", label: "nav.results", icon: Trophy },
        { href: "/student/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/student/fees", label: "nav.fees", icon: Wallet },
      ],
    },
    common("/student"),
  ],
  PARENT: [
    {
      label: "nav.groupMyChild",
      items: [
        { href: "/parent", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/parent/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/parent/homework", label: "nav.homework", icon: ClipboardList },
        { href: "/parent/results", label: "nav.results", icon: Trophy },
        { href: "/parent/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/parent/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/parent/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/parent/reports", label: "nav.reports", icon: FileText, mobile: true },
      ],
    },
    common("/parent"),
  ],
};

export function mobileNav(role: Role): NavItem[] {
  return NAV[role].flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 4);
}

import {
  BarChart3,
  Briefcase,
  Bus,
  HeartHandshake,
  UserRound,
  Bot,
  Receipt,
  Sparkles,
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
  Library,
  Activity,
  LayoutDashboard,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Gift,
  Handshake,
  Video,
  PenSquare,
  School,
  Send,
  Settings,
  ScrollText,
  ShieldCheck,
  Sigma,
  Trophy,
  UserCog,
  UtensilsCrossed,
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
  /** Shorter label for the phone bottom bar (five narrow cells; long Urdu labels get cut). */
  short?: TKey;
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

/** Phase 2 (P2-B): library + canteen (free for every school). */
const campus = (base: string): NavGroup => ({
  label: "library.groupCampus",
  items: [
    { href: `${base}/library`, label: "library.nav", icon: Library },
    { href: `${base}/canteen`, label: "canteen.nav", icon: UtensilsCrossed },
  ],
});

/** Phase 2 (P2-C): school van tracking + alumni network (free for every school). */
const community = (base: string, role: "STAFF" | "STUDENT" | "PARENT"): NavGroup => ({
  // Parents only get the school van here: "Transport & alumni" promised a link they don't have.
  label: role === "PARENT" ? "transport.nav" : "transport.group",
  items: [
    { href: `${base}/transport`, label: role === "STAFF" ? "transport.nav" : "transport.navFamily", icon: Bus },
    ...(role === "STAFF" ? [{ href: `${base}/alumni`, label: "alumni.nav" as const, icon: GraduationCap }] : []),
    ...(role === "STUDENT" ? [{ href: `${base}/alumni`, label: "alumni.navStudent" as const, icon: HeartHandshake }] : []),
  ],
});

export const NAV: Record<Role, NavGroup[]> = {
  SUPER_ADMIN: [
    {
      label: "nav.groupMain",
      items: [
        { href: "/super-admin", label: "nav.dashboard", icon: LayoutDashboard, mobile: true },
        { href: "/super-admin/schools", label: "nav.schools", icon: Building2, mobile: true, permission: "SCHOOLS_MANAGE" },
        { href: "/super-admin/subscriptions", label: "nav.subscriptions", icon: CreditCard, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/student-ai", label: "nav.studentAiPlans", icon: Sparkles, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/payments", label: "nav.payments", icon: Receipt, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/ai", label: "ai.nav.aiPricing", icon: Bot, permission: "SUBSCRIPTIONS_MANAGE" },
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
        { href: "/principal/classes", label: "nav.classes", icon: School },
        { href: "/principal/subjects", label: "nav.subjects", icon: BookOpen },
        { href: "/principal/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/principal/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/principal/exams", label: "nav.exams", icon: Trophy },
        { href: "/principal/grading", label: "nav.grading", icon: Sigma },
        { href: "/principal/live-classes", label: "live.nav", icon: Video },
        { href: "/principal/meetings", label: "ptm.nav", icon: Handshake },
      ],
    },
    {
      label: "nav.groupFinance",
      items: [
        { href: "/principal/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/principal/billing", label: "ai.nav.billing", icon: Sparkles },
      ],
    },
    campus("/principal"),
    community("/principal", "STAFF"),
    common("/principal"),
    { label: "nav.groupAccount", items: [{ href: "/principal/settings", label: "nav.settings", icon: Settings }] },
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
        { href: "/admin/live-classes", label: "live.nav", icon: Video },
        { href: "/admin/meetings", label: "ptm.nav", icon: Handshake },
      ],
    },
    {
      label: "nav.groupFinance",
      items: [
        { href: "/admin/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/admin/billing", label: "ai.nav.billing", icon: Sparkles },
      ],
    },
    campus("/admin"),
    community("/admin", "STAFF"),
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
        { href: "/teacher/live-classes", label: "live.nav", icon: Video },
        { href: "/teacher/meetings", label: "ptm.nav", icon: Handshake },
        { href: "/teacher/send", label: "nav.sendNotification", icon: Send },
      ],
    },
    campus("/teacher"),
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
        { href: "/student/live-classes", label: "live.nav", icon: Video },
        { href: "/student/fees", label: "nav.fees", icon: Wallet },
      ],
    },
    campus("/student"),
    community("/student", "STUDENT"),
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
        { href: "/parent/questions", label: "classroom.qa.parentTitle", icon: MessagesSquare },
        { href: "/parent/meetings", label: "ptm.nav", icon: Handshake },
        { href: "/parent/live-classes", label: "live.nav", icon: Video },
        { href: "/parent/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/parent/reports", label: "nav.reports", icon: FileText, mobile: true },
        { href: "/parent/ai", label: "ai.nav.aiHelper", icon: Sparkles },
      ],
    },
    campus("/parent"),
    community("/parent", "PARENT"),
    common("/parent"),
  ],
  // Narrow roles: their own area + notifications. No messages / notices / offers.
  DRIVER: [
    {
      label: "transport.driverHome.group",
      items: [
        { href: "/driver", label: "transport.driverHome.title", icon: Bus, mobile: true },
        { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications", mobile: true },
      ],
    },
  ],
  ALUMNI: [
    {
      label: "alumni.group",
      items: [
        { href: "/alumni", label: "alumni.navHome", short: "alumni.navHomeShort", icon: CalendarDays, mobile: true },
        { href: "/alumni/directory", label: "alumni.navDirectory", icon: UsersRound, mobile: true },
        { href: "/alumni/jobs", label: "alumni.navJobs", short: "alumni.navJobsShort", icon: Briefcase, mobile: true },
        { href: "/alumni/mentorship", label: "alumni.navMentorship", icon: HeartHandshake },
        { href: "/alumni/profile", label: "alumni.navProfile", short: "alumni.navProfileShort", icon: UserRound, mobile: true },
        { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications" },
      ],
    },
  ],
};

export function mobileNav(role: Role): NavItem[] {
  return NAV[role].flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 4);
}

/** Is this nav link the current page? Role homes ("/alumni") match only themselves, not their sub-pages. */
export function isActive(pathname: string, href: string) {
  const base = href.split("?")[0]!;
  const isRoot = base.split("/").filter(Boolean).length === 1 && ["/super-admin", "/principal", "/admin", "/teacher", "/student", "/parent", "/driver", "/alumni"].includes(base);
  return isRoot ? pathname === base : pathname === base || pathname.startsWith(`${base}/`);
}

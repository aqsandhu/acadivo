import {
  BarChart3,
  Briefcase,
  Bus,
  HeartHandshake,
  UserRound,
  Bot,
  Receipt,
  Sparkles,
  Banknote,
  Bell,
  HandCoins,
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
  UserRoundCog,
  UtensilsCrossed,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "@/lib/api/types";
import type { TKey } from "@/lib/i18n/I18nProvider";
import { hasPermission, type SuperAdminPermission } from "@/lib/auth/roles";
import { translate } from "@/lib/i18n/I18nProvider";

export interface NavItem {
  href: string;
  label: TKey;
  icon: LucideIcon;
  /** Shown in the phone bottom bar. */
  mobile?: boolean;
  /** Shorter label for the phone bottom bar (five narrow cells; long Urdu labels get cut). */
  short?: TKey;
  permission?: SuperAdminPermission;
  /** Shown only to a person with this extra duty (a teacher who runs the canteen); see lib/auth/staffDuties.ts. */
  duty?: string;
  badge?: "notifications" | "messages";
}

export interface NavGroup {
  label: TKey;
  items: NavItem[];
  /** Used every day: open by default in a long (collapsible) side menu. */
  daily?: boolean;
}

const common = (base: string, opts: { offers?: boolean; bar?: "messages" | "notices" } = {}): NavGroup => ({
  label: "nav.groupCommunication",
  daily: true,
  items: (
    [
      { href: "/messages", label: "nav.messages", icon: MessageCircle, badge: "messages", mobile: opts.bar === "messages" },
      { href: "/notices", label: "nav.notices", short: "nav.noticesShort", icon: Megaphone, mobile: opts.bar === "notices" },
      { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications" },
      ...(opts.offers === false ? [] : [{ href: "/offers", label: "nav.offers", icon: Gift }]),
    ] as NavItem[]
  ).map((i) => ({ ...i, href: i.href.startsWith("/") ? i.href : `${base}/${i.href}` })),
});

/** Phase 2 (P2-B): library + canteen (free for every school). */
const campus = (base: string, canteenDuty?: string): NavGroup => ({
  label: "library.groupCampus",
  items: [
    { href: `${base}/library`, label: "library.nav", icon: Library },
    { href: `${base}/canteen`, label: "canteen.nav", icon: UtensilsCrossed, ...(canteenDuty ? { duty: canteenDuty } : {}) },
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
      daily: true,
      items: [
        { href: "/super-admin", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/super-admin/schools", label: "nav.schools", icon: Building2, mobile: true, permission: "SCHOOLS_MANAGE" },
        { href: "/super-admin/subscriptions", label: "nav.subscriptions", icon: CreditCard, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/student-ai", label: "nav.studentAiPlans", icon: Sparkles, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/payments", label: "nav.payments", icon: Receipt, permission: "SUBSCRIPTIONS_MANAGE" },
        { href: "/super-admin/cash", label: "platformCash.nav.office", icon: Banknote, permission: "SUBSCRIPTIONS_MANAGE" },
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
      daily: true,
      items: [
        { href: "/principal", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/principal/send", label: "nav.sendNotification", short: "common.send", icon: Send, mobile: true },
        { href: "/principal/attendance", label: "nav.attendance", icon: CalendarCheck, mobile: true },
        { href: "/principal/reports", label: "nav.reports", icon: BarChart3 },
      ],
    },
    {
      label: "nav.groupPeople",
      daily: true,
      items: [
        { href: "/principal/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/principal/students", label: "nav.students", icon: GraduationCap },
        { href: "/principal/parents", label: "nav.parents", icon: UsersRound },
        { href: "/principal/staff", label: "setup.staffNav", icon: UserRoundCog },
      ],
    },
    {
      label: "nav.groupAcademics",
      items: [
        { href: "/principal/classes", label: "nav.classes", icon: School },
        { href: "/principal/subjects", label: "nav.subjects", icon: BookOpen },
        { href: "/principal/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/principal/exams", label: "nav.exams", icon: Trophy },
        { href: "/principal/grading", label: "nav.grading", icon: Sigma },
        { href: "/principal/live-classes", label: "live.nav", icon: Video },
        { href: "/principal/meetings", label: "ptm.nav", icon: Handshake },
      ],
    },
    {
      label: "nav.groupFinance",
      daily: true,
      items: [
        { href: "/principal/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/principal/cash", label: "cash.nav.office", icon: Banknote },
        { href: "/principal/billing", label: "ai.nav.billing", icon: Sparkles },
      ],
    },
    campus("/principal"),
    community("/principal", "STAFF"),
    common("/principal"),
    { label: "nav.groupAccount", items: [{ href: "/principal/settings", label: "school.settings.title", icon: Settings }] },
  ],
  ADMIN: [
    {
      label: "nav.groupMain",
      daily: true,
      items: [
        { href: "/admin", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/admin/send", label: "nav.sendNotification", icon: Send },
        { href: "/admin/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/admin/analytics", label: "nav.analytics", icon: BarChart3 },
        { href: "/admin/teacher-activity", label: "nav.teacherActivity", icon: Activity },
      ],
    },
    {
      label: "nav.groupPeople",
      daily: true,
      items: [
        { href: "/admin/students", label: "nav.students", icon: GraduationCap, mobile: true },
        { href: "/admin/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/admin/parents", label: "nav.parents", icon: UsersRound },
        { href: "/admin/staff", label: "setup.staffNav", icon: UserRoundCog },
      ],
    },
    {
      label: "nav.groupAcademics",
      items: [
        { href: "/admin/classes", label: "nav.classes", icon: School },
        { href: "/admin/subjects", label: "nav.subjects", icon: BookOpen },
        { href: "/admin/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/admin/exams", label: "nav.exams", icon: Trophy },
        { href: "/admin/grading", label: "nav.grading", icon: Sigma },
        { href: "/admin/live-classes", label: "live.nav", icon: Video },
        { href: "/admin/meetings", label: "ptm.nav", icon: Handshake },
      ],
    },
    {
      label: "nav.groupFinance",
      daily: true,
      items: [
        { href: "/admin/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/admin/cash", label: "cash.nav.office", icon: Banknote },
        { href: "/admin/billing", label: "ai.nav.billing", icon: Sparkles },
      ],
    },
    campus("/admin"),
    community("/admin", "STAFF"),
    common("/admin", { bar: "notices" }),
    { label: "nav.groupAccount", items: [{ href: "/admin/settings", label: "school.settings.title", icon: Settings }] },
  ],
  TEACHER: [
    {
      label: "nav.groupClassroom",
      items: [
        { href: "/teacher", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/teacher/attendance", label: "classroom.attendance.title", short: "nav.attendance", icon: CalendarCheck, mobile: true },
        { href: "/teacher/homework", label: "nav.homework", icon: PenSquare, mobile: true },
        { href: "/teacher/marks", label: "classroom.marks.title", icon: Trophy },
        { href: "/teacher/questions", label: "classroom.qa.title", icon: MessagesSquare },
        { href: "/teacher/reports", label: "classroom.reports.title", icon: FileText },
        { href: "/teacher/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/teacher/live-classes", label: "live.nav", icon: Video },
        { href: "/teacher/meetings", label: "ptm.nav", icon: Handshake },
        { href: "/teacher/send", label: "nav.sendNotification", icon: Send },
      ],
    },
    // Teachers do not order from the canteen: only the ones who run it get the link.
    campus("/teacher", "CANTEEN_MANAGER"),
    common("/teacher", { bar: "messages" }),
  ],
  STUDENT: [
    {
      label: "nav.groupLearning",
      items: [
        { href: "/student", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/student/homework", label: "nav.homework", icon: BookOpenCheck, mobile: true },
        { href: "/student/questions", label: "classroom.qa.studentTitle", short: "nav.qa", icon: MessagesSquare, mobile: true },
        { href: "/student/attendance", label: "nav.attendance", icon: CalendarCheck },
        { href: "/student/results", label: "nav.results", icon: Trophy, mobile: true },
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
        { href: "/parent", label: "nav.dashboard", short: "nav.home", icon: LayoutDashboard, mobile: true },
        { href: "/parent/attendance", label: "nav.attendance", icon: CalendarCheck, mobile: true },
        { href: "/parent/homework", label: "nav.homework", icon: ClipboardList, mobile: true },
        { href: "/parent/results", label: "nav.results", icon: Trophy },
        { href: "/parent/timetable", label: "nav.timetable", icon: CalendarDays },
        { href: "/parent/teachers", label: "nav.teachers", icon: UserCog },
        { href: "/parent/questions", label: "classroom.qa.parentTitle", icon: MessagesSquare },
        { href: "/parent/meetings", label: "ptm.nav", icon: Handshake },
        { href: "/parent/live-classes", label: "live.nav", icon: Video },
        { href: "/parent/fees", label: "nav.fees", icon: Wallet, mobile: true },
        { href: "/parent/reports", label: "nav.reports", icon: FileText },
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
  CASHIER: [
    {
      label: "cash.nav.group",
      items: [
        { href: "/cashier", label: "cash.nav.home", short: "cash.nav.homeShort", icon: LayoutDashboard, mobile: true },
        { href: "/cashier/collect", label: "cash.nav.collect", icon: HandCoins, mobile: true },
        { href: "/cashier/receipts", label: "cash.nav.receipts", icon: Receipt, mobile: true },
        { href: "/cashier/drawer", label: "cash.nav.drawer", short: "cash.nav.drawerShort", icon: Banknote, mobile: true },
        { href: "/cashier/dues", label: "cash.nav.dues", icon: ClipboardList },
        { href: "/cashier/other", label: "cash.nav.other", short: "cash.nav.otherShort", icon: UtensilsCrossed },
        { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications" },
      ],
    },
  ],
  SUPER_CASHIER: [
    {
      label: "platformCash.nav.group",
      items: [
        { href: "/super-cashier", label: "platformCash.nav.home", short: "platformCash.nav.homeShort", icon: LayoutDashboard, mobile: true },
        { href: "/super-cashier/receive", label: "platformCash.nav.receive", short: "platformCash.nav.receiveShort", icon: HandCoins, mobile: true },
        { href: "/super-cashier/payments", label: "platformCash.nav.payments", short: "platformCash.nav.paymentsShort", icon: Receipt, mobile: true },
        { href: "/super-cashier/schools", label: "platformCash.nav.schools", short: "platformCash.nav.schoolsShort", icon: Building2, mobile: true },
        { href: "/super-cashier/drawer", label: "platformCash.nav.drawer", icon: Banknote },
        { href: "/notifications", label: "nav.notifications", icon: Bell, badge: "notifications" },
      ],
    },
  ],
};

export function mobileNav(role: Role): NavItem[] {
  return NAV[role].flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 4);
}

const ROLE_ROOTS = ["/super-admin", "/principal", "/admin", "/teacher", "/student", "/parent", "/driver", "/alumni", "/cashier", "/super-cashier"];

/** Is this nav link the current page? Role homes ("/alumni") match only themselves, not their sub-pages. */
export function isActive(pathname: string, href: string) {
  const base = href.split("?")[0]!;
  const isRoot = base.split("/").filter(Boolean).length === 1 && ROLE_ROOTS.includes(base);
  return isRoot ? pathname === base : pathname === base || pathname.startsWith(`${base}/`);
}

/* ------------------------------------------------------------------------------------------ *
 * What this person may see
 * ------------------------------------------------------------------------------------------ */

/**
 * The menu of a role with the links this person may not open taken out. A super admin's
 * permission-gated links appear once the permission list has loaded (never before).
 */
export function visibleGroups(role: Role, permissions?: string[] | null): NavGroup[] {
  return NAV[role]
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) =>
          (!i.permission || role !== "SUPER_ADMIN" || (Array.isArray(permissions) && hasPermission(permissions, i.permission))) &&
          (!i.duty || (Array.isArray(permissions) && permissions.includes(i.duty)))
      ),
    }))
    .filter((g) => g.items.length > 0);
}

/** The (at most four) everyday links of the phone tab bar; the fifth cell is always "Menu". */
export function bottomBarItems(role: Role, permissions?: string[] | null): NavItem[] {
  return visibleGroups(role, permissions)
    .flatMap((g) => g.items)
    .filter((i) => i.mobile)
    .slice(0, 4);
}

/** The menu link the current address belongs to (the longest match wins). */
export function currentItem(groups: NavGroup[], pathname: string): { item: NavItem; group: NavGroup } | null {
  let best: { item: NavItem; group: NavGroup } | null = null;
  for (const group of groups)
    for (const item of group.items) if (isActive(pathname, item.href) && (!best || item.href.length > best.item.href.length)) best = { item, group };
  return best;
}

/* ------------------------------------------------------------------------------------------ *
 * Side menu: which groups are open
 * ------------------------------------------------------------------------------------------ */

/** A side menu with more links than this folds its rarely used groups (principal, admin). */
export const COLLAPSE_ABOVE = 20;

export function isCollapsible(groups: NavGroup[]): boolean {
  return groups.length > 1 && groups.reduce((n, g) => n + g.items.length, 0) > COLLAPSE_ABOVE;
}

/**
 * Open groups of the side menu. Short menus show everything. In a long one the everyday groups
 * are open and the rest closed until the person opens them (their choice is remembered in
 * `stored`); the group of the page they are on is always open.
 */
export function openGroupLabels(groups: NavGroup[], pathname: string, stored: Record<string, boolean> = {}): Set<string> {
  if (!isCollapsible(groups)) return new Set(groups.map((g) => g.label));
  const active = currentItem(groups, pathname)?.group.label;
  return new Set(groups.filter((g) => g.label === active || (typeof stored[g.label] === "boolean" ? stored[g.label] : !!g.daily)).map((g) => g.label));
}

/* ------------------------------------------------------------------------------------------ *
 * Find a page: plain words, English and Urdu
 * ------------------------------------------------------------------------------------------ */

/**
 * Everyday words people type for a page, by the last part of its address ("home" for a role's
 * first page). English, Roman Urdu and Urdu. Add words here, not in the search code.
 */
export const NAV_SYNONYMS: Record<string, string> = {
  home: "home main start first page dashboard overview today ghar shuru ہوم گھر شروع پہلا صفحہ آج",
  attendance: "attendance present absent leave late roll call register haazri hazri hazari ghair حاضری غیر حاضر چھٹی رجسٹر",
  homework: "homework home work assignment task diary kaam ہوم ورک گھر کا کام ڈائری اسائنمنٹ",
  fees: "fee fees paid unpaid pay payment dues due balance defaulters defaulter who has not paid challan voucher receipt money paisa paisay fees baqaya فیس بقایا ادائیگی پیسے نادہندہ نادہندگان چالان رسید",
  results: "result results marks grades report card position nateeja natija number rizlt نتیجہ نتائج نمبر رزلٹ گریڈ",
  marks: "marks enter marks numbers result results grades test scores nateeja number نمبر نتیجہ ٹیسٹ اندراج",
  exams: "exam exams test tests paper papers date sheet datesheet result results nateeja natija imtihan imtehan نتیجہ نتائج امتحان ٹیسٹ پرچہ پرچے ڈیٹ شیٹ",
  grading: "grading grade grades scheme gpa percentage pass marks گریڈ گریڈنگ فیصد پاس نمبر",
  reports: "report reports progress report card summary karkardagi رپورٹ کارکردگی پروگریس رپورٹ کارڈ",
  timetable: "timetable time table schedule periods classes today routine period waqt ٹائم ٹیبل شیڈول پیریڈ اوقات",
  messages: "message messages chat talk inbox sms contact teacher paigham baat پیغام بات چیت چیٹ رابطہ",
  notices: "notice notices noticeboard board announcement announcements news circular holiday elaan نوٹس اعلان اعلانات خبر چھٹی سرکلر",
  notifications: "notification notifications alert alerts bell updates ittila اطلاع اطلاعات الرٹ گھنٹی",
  offers: "offer offers discount ads deals sponsor آفر آفرز رعایت اشتہار",
  send: "send notification notify announce tell parents sms message everyone alert bhejo ittila اطلاع بھیجیں پیغام بھیجیں والدین کو بتائیں ایس ایم ایس",
  broadcast: "broadcast send everyone all schools announce message سب کو پیغام اعلان بھیجیں",
  students: "student students pupil child children admission admit new student enroll bachay bachchay talib طالب علم طلبہ بچے داخلہ نیا طالب علم",
  teachers: "teacher teachers staff faculty sir miss ustad usaatza استاد اساتذہ ٹیچر عملہ",
  staff: "staff office staff clerk accountant admin admins office worker employee amla daftar عملہ دفتر دفتری عملہ کلرک اکاؤنٹنٹ ایڈمن ملازم",
  parents: "parent parents guardian father mother family walid walidain والد والدہ والدین سرپرست",
  classes: "class classes section sections grade room jamaat کلاس کلاسیں سیکشن جماعت",
  subjects: "subject subjects course courses book mazmoon مضمون مضامین کورس",
  questions: "question questions ask answer doubt help q&a sawal jawab سوال سوالات جواب پوچھیں",
  "live-classes": "live class online class video lecture zoom meet online آن لائن کلاس ویڈیو لیکچر لائیو",
  meetings: "meeting meetings ptm parent teacher meeting appointment mulaqat ملاقات میٹنگ والدین استاد",
  library: "library book books borrow return issue kitab لائبریری کتاب کتابیں",
  canteen: "canteen food lunch tuck shop menu order khana کینٹین کھانا لنچ ٹک شاپ",
  transport: "transport van bus school van driver route pick drop track where is the van gaari گاڑی وین بس ڈرائیور روٹ",
  alumni: "alumni old students former graduates network سابق طلبہ پرانے طلبہ",
  billing: "billing plan subscription ai package upgrade invoice پلان پیکج سبسکرپشن بل اے آئی",
  ai: "ai helper assistant explain smart artificial intelligence اے آئی مددگار معاون",
  analytics: "analytics statistics stats charts numbers growth insight تجزیہ اعداد و شمار چارٹ",
  "teacher-activity": "teacher activity who marked attendance work log performance استاد سرگرمی کارکردگی",
  settings: "settings setup school profile logo session year configure options ترتیبات سیٹنگز لوگو سیشن",
  schools: "school schools institute college tenant add school اسکول ادارہ ادارے کالج",
  subscriptions: "subscription subscriptions plan plans package price pricing پلان پیکج قیمت",
  "student-ai": "student ai plans subscription limit اسٹوڈنٹ اے آئی پلان حد",
  payments: "payment payments received money income receipt ادائیگی ادائیگیاں رقم رسید",
  ads: "ad ads advertisement advertisements sponsor campaign اشتہار اشتہارات",
  users: "user users people accounts everyone search person صارف صارفین لوگ اکاؤنٹ",
  team: "team admins super admin staff permissions ٹیم ایڈمن اجازت",
  audit: "audit log history who did what activity record آڈٹ لاگ ریکارڈ تاریخ",
  directory: "directory alumni people classmates find batch ڈائریکٹری ہم جماعت تلاش",
  jobs: "job jobs work career vacancy hiring nokri نوکری ملازمت روزگار",
  mentorship: "mentor mentorship guide guidance help advice rehnumai رہنمائی مشورہ",
  profile: "profile my details password photo account پروفائل پاس ورڈ تصویر اکاؤنٹ",
  cash: "cash office cashier cashiers drawer daily cash count confirm money naqdi کیش آفس کیشیئر دراز نقدی روزانہ حساب",
  collect: "take collect fee receive payment pay student counter fees lo فیس لیں وصول ادائیگی",
  receive: "receive take payment plan school student ai money وصول ادائیگی پلان اسکول",
  receipts: "receipt receipts payment payments print رسید رسیدیں پرنٹ ادائیگی",
  drawer: "cash drawer open close count expense deposit bank kharcha دراز کھولیں بند گنتی خرچ بینک جمع",
  dues: "unpaid dues defaulters who has not paid baqaya remind بقایا نادہندہ یاد دہانی",
  other: "canteen top up library fine jurmana کینٹین لائبریری جرمانہ",
  driver: "trip van route start trip students board سفر وین روٹ",
};

/** Little words that carry no meaning in "who has not paid" / "meri fees kahan hai". */
const STOP = new Set(
  "a an the of to for in on at my me i is are was has have had not no who what where how do does did can see show want open page pages go and or with this that ka ki ke ko hai hain kahan kidhar mera meri mere dekho dikhao kya کا کی کے کو ہے ہیں میں میرا میری میرے کہاں کدھر کیا دیکھیں دکھائیں اور نہیں کس نے".split(" ")
);

/** Lower-case, no accents or Arabic vowel marks, one spelling for look-alike Urdu letters. */
export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[هۃة]/g, "ہ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const words = (s: string) => normalizeSearch(s).split(" ").filter(Boolean);

/** One wrong, missing or extra letter ("atendance"), or two neighbours swapped ("timetabel"). */
function nearlyEqual(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const d = [...a].findIndex((ch, k) => ch !== b[k]);
    if (d >= 0 && d < a.length - 1 && a[d] === b[d + 1] && a[d + 1] === b[d] && a.slice(d + 2) === b.slice(d + 2)) return true;
  }
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function tokenScore(token: string, list: string[], exact: number, prefix: number, inside: number, near: number): number {
  let best = 0;
  for (const w of list) {
    if (w === token) return exact;
    if (token.length >= 2 && w.startsWith(token)) best = Math.max(best, prefix);
    else if (token.length >= 3 && w.includes(token)) best = Math.max(best, inside);
    else if (token.length >= 5 && nearlyEqual(token, w)) best = Math.max(best, near);
  }
  return best;
}

/** The key of NAV_SYNONYMS for a link. */
export function synonymKey(href: string): string {
  const base = href.split("?")[0]!;
  if (ROLE_ROOTS.includes(base)) return "home";
  return base.split("/").filter(Boolean).pop() ?? "home";
}

export interface PageHit {
  item: NavItem;
  group: NavGroup;
  score: number;
}

/**
 * How well what was typed fits one thing (a page or a job): the points, and how many of the words fit.
 * `names` are its English and Urdu names, `syn` its everyday words, `group` the words of its menu group.
 */
function fit(tokens: string[], whole: string, names: string[], syn: string[], group: string[]): { score: number; matched: number } {
  const nameWords = names.flatMap((n) => n.split(" "));
  let score = 0;
  let matched = 0;
  for (const tk of tokens) {
    const s = Math.max(tokenScore(tk, nameWords, 10, 7, 4, 3), tokenScore(tk, syn, 6, 4, 2, 2), tokenScore(tk, group, 2, 1, 0, 0));
    if (s > 0) matched += 1;
    score += s;
  }
  if (matched > 0) {
    if (names.includes(whole)) score += 20;
    else if (names.some((n) => n.startsWith(whole))) score += 12;
  }
  return { score, matched };
}

/** The meaningful words of a search ("who has not paid" → paid). */
function searchTokens(query: string): { tokens: string[]; whole: string } {
  const all = words(query);
  const meaningful = all.filter((w) => !STOP.has(w));
  return { tokens: meaningful.length > 0 ? meaningful : all, whole: normalizeSearch(query) };
}

/** Keep the hits that fit the most words: all of them when something fits all, otherwise the nearest ("collect fee" still finds Fees). */
function bestFits<T extends { score: number; matched: number }>(hits: T[]): T[] {
  const most = Math.max(0, ...hits.map((h) => h.matched));
  return hits.filter((h) => h.matched === most).sort((a, b) => b.score - a.score);
}

/**
 * Pages matching what was typed, best first. Looks at the page's English and Urdu names, its
 * group and the everyday words in NAV_SYNONYMS. A page that fits every word typed wins; when no page
 * does, the pages that fit most of the words are offered (never "nothing found" for "give homework").
 * Pass only the groups this person may open (visibleGroups).
 */
export function searchPages(groups: NavGroup[], query: string): PageHit[] {
  const { tokens, whole } = searchTokens(query);
  if (tokens.length === 0) return [];
  const hits: Array<PageHit & { matched: number }> = [];
  for (const group of groups) {
    const groupWords = [...words(translate("en", group.label)), ...words(translate("ur", group.label))];
    for (const item of group.items) {
      const names = [translate("en", item.label), translate("ur", item.label), ...(item.short ? [translate("en", item.short), translate("ur", item.short)] : [])].map(normalizeSearch);
      const { score, matched } = fit(tokens, whole, names, words(NAV_SYNONYMS[synonymKey(item.href)] ?? ""), groupWords);
      if (matched > 0) hits.push({ item, group, score, matched });
    }
  }
  return bestFits(hits).map(({ item, group, score }) => ({ item, group, score }));
}

/**
 * A job people look for by the words on its button ("give homework", "collect fee", "ہوم ورک دیں").
 * It opens the form itself, not just the page. `page` is the menu page it belongs to: a person who
 * may not open that page is not offered the job.
 */
export interface NavJob {
  page: string;
  href: string;
  label: TKey;
  icon: LucideIcon;
  /** Everyday words, English, Roman Urdu and Urdu. */
  words: string;
}

export const NAV_JOBS: Partial<Record<Role, NavJob[]>> = {
  TEACHER: [
    { page: "/teacher/homework", href: "/teacher/homework?new=1", label: "classroom.tdash.giveHomework", icon: PenSquare, words: "give set assign new homework work kaam dena ہوم ورک دیں دینا نیا کام" },
    { page: "/teacher/attendance", href: "/teacher/attendance", label: "classroom.tdash.markAttendance", icon: CalendarCheck, words: "mark take attendance roll call present absent hazri lagana حاضری لگائیں لگانا" },
  ],
  ADMIN: [
    { page: "/admin/fees", href: "/admin/fees?tab=collect", label: "school.dash.tileCollect", icon: Wallet, words: "collect receive take fee fees cash payment record pay receipt fees lena فیس وصول کریں لینا ادائیگی درج رسید" },
    { page: "/admin/students", href: "/admin/students?add=1", label: "school.dash.addStudent", icon: GraduationCap, words: "add new student admission admit enrol enroll register dakhla طالب علم شامل کریں نیا داخلہ" },
    { page: "/admin/teachers", href: "/admin/teachers?add=1", label: "school.dash.addTeacher", icon: UserCog, words: "add new teacher staff hire ustad استاد شامل کریں نیا" },
    { page: "/notices", href: "/notices?new=1", label: "comms.notices.newNotice", icon: Megaphone, words: "post new notice announce announcement write نوٹس لگائیں نیا اعلان" },
  ],
  PRINCIPAL: [{ page: "/notices", href: "/notices?new=1", label: "comms.notices.newNotice", icon: Megaphone, words: "post new notice announce announcement write نوٹس لگائیں نیا اعلان" }],
  SUPER_ADMIN: [
    { page: "/super-admin/schools", href: "/super-admin/schools?onboard=1", label: "platform.dash.jobAddSchool", icon: Building2, words: "add new school onboard institute college register نیا ادارہ اسکول شامل کریں" },
    { page: "/super-admin/payments", href: "/super-admin/payments?record=1", label: "platform.dash.jobPayment", icon: Receipt, words: "record add payment received money cash ادائیگی درج کریں رقم" },
  ],
  PARENT: [
    { page: "/parent/fees", href: "/parent/fees?pay=1", label: "family.fees.payNow", icon: Wallet, words: "pay fee fees online payment jama فیس ادا کریں جمع" },
    { page: "/parent/reports", href: "/parent/reports?ask=1", label: "family.reports.request", icon: FileText, words: "ask request report progress رپورٹ مانگیں" },
  ],
};

export interface JobHit {
  job: NavJob;
  group: NavGroup;
  score: number;
}

/**
 * Jobs matching what was typed, best first. A job must fit every word typed (it is an exact thing to do);
 * `groups` are the person's own (visibleGroups), so nobody is offered a job on a page they cannot open.
 */
export function searchJobs(role: Role, groups: NavGroup[], query: string): JobHit[] {
  const { tokens, whole } = searchTokens(query);
  if (tokens.length === 0) return [];
  const hits: JobHit[] = [];
  for (const job of NAV_JOBS[role] ?? []) {
    const group = groups.find((g) => g.items.some((i) => i.href === job.page));
    if (!group) continue;
    const names = [translate("en", job.label), translate("ur", job.label)].map(normalizeSearch);
    const { score, matched } = fit(tokens, whole, names, words(job.words), []);
    if (matched === tokens.length) hits.push({ job, group, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

/** "My profile" is in the account menu, not in the side menu, so Find a page looks for it by these words. */
const PROFILE_WORDS =
  "profile my account password change language urdu english theme dark light photo picture sound two step verification security devices sessions log out logout signout پروفائل اکاؤنٹ پاس ورڈ زبان تصویر آواز حفاظت لاگ آؤٹ آلات";

/** How well what was typed means the person's own profile page (password, language, photo, log out); 0 = it does not. */
export function profileScore(query: string): number {
  const { tokens, whole } = searchTokens(query);
  if (tokens.length === 0) return 0;
  const names = [translate("en", "comms.profile.title"), translate("ur", "comms.profile.title")].map(normalizeSearch);
  const { score, matched } = fit(tokens, whole, names, words(PROFILE_WORDS), []);
  return matched === tokens.length ? score : 0;
}

export function matchesProfile(query: string): boolean {
  return profileScore(query) > 0;
}

/** Was exactly a page's own name typed ("marks", "fees")? Then that page goes first, before the quick jobs. */
export function isExactPageName(item: NavItem, query: string): boolean {
  const whole = normalizeSearch(query);
  if (!whole) return false;
  return [translate("en", item.label), translate("ur", item.label), ...(item.short ? [translate("en", item.short), translate("ur", item.short)] : [])].map(normalizeSearch).includes(whole);
}

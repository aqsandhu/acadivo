/**
 * Readable "Item" labels for the platform audit log. The API stores either a model name
 * ("SchoolSubscription") or the route that made the change ("communication/conversations/read");
 * neither should reach a super admin as raw text.
 */
import type { Locale } from "@/lib/i18n/core";

type Pair = [en: string, ur: string];

/** First path segment → area of the app. */
const AREAS: Record<string, Pair> = {
  advertisement: ["Ads", "اشتہارات"],
  ai: ["AI helper", "AI مددگار"],
  alumni: ["Alumni", "سابق طلبہ"],
  attendance: ["Attendance", "حاضری"],
  billing: ["Plans & billing", "پلان اور بلنگ"],
  canteen: ["Canteen", "کینٹین"],
  communication: ["Messages & notices", "پیغامات اور نوٹس"],
  exams: ["Exams", "امتحانات"],
  export: ["Export", "ایکسپورٹ"],
  fee: ["Fees", "فیس"],
  homework: ["Homework", "ہوم ورک"],
  import: ["Import", "امپورٹ"],
  library: ["Library", "لائبریری"],
  "live-classes": ["Online classes", "آن لائن کلاسز"],
  marks: ["Marks", "نمبر"],
  notifications: ["Notifications", "اطلاعات"],
  parent: ["Parent", "والدین"],
  principal: ["Principal", "پرنسپل"],
  ptm: ["Parent meetings", "والدین سے ملاقاتیں"],
  qa: ["Questions & answers", "سوال و جواب"],
  report: ["Progress reports", "پیش رفت رپورٹس"],
  result: ["Results", "نتائج"],
  "school-admin": ["School office", "اسکول دفتر"],
  "super-admin": ["Platform", "پلیٹ فارم"],
  teacher: ["Teacher", "استاد"],
  timetable: ["Timetable", "ٹائم ٹیبل"],
  transport: ["School van", "اسکول وین"],
  upload: ["File upload", "فائل اپ لوڈ"],
  users: ["Account", "اکاؤنٹ"],
  students: ["Students", "طلبہ"],
};

/** Model names stored by the services. */
const MODELS: Record<string, Pair> = {
  Advertisement: ["Ad", "اشتہار"],
  AiSettings: ["AI settings", "AI ترتیبات"],
  Announcement: ["Notice", "نوٹس"],
  Class: ["Class", "کلاس"],
  Driver: ["Van driver", "وین ڈرائیور"],
  Notification: ["Notification", "اطلاع"],
  PlatformAnnouncement: ["Platform announcement", "پلیٹ فارم اعلان"],
  PlatformPlan: ["Plan", "پلان"],
  SchoolSubscription: ["School plan", "ادارے کا پلان"],
  Section: ["Section", "سیکشن"],
  Setting: ["School settings", "ادارے کی ترتیبات"],
  SchoolHoliday: ["Holiday", "چھٹی"],
  Student: ["Student", "طالب علم"],
  StudentAiSubscription: ["Student AI plan", "طالب علم AI پلان"],
  SuperAdmin: ["Super admin", "سپر ایڈمن"],
  Teacher: ["Teacher", "استاد"],
  TeacherSubject: ["Teacher's subject", "استاد کا مضمون"],
  Tenant: ["School", "ادارہ"],
  User: ["User account", "صارف اکاؤنٹ"],
  UserData: ["A person's school record", "کسی شخص کا تعلیمی ریکارڈ"],
  UserSearch: ["People search", "افراد کی تلاش"],
};

/** Later path segments (what was done / to what). */
const WORDS: Record<string, Pair> = {
  activate: ["activate", "فعال کیا"],
  ai: ["AI", "AI"],
  answer: ["answer", "جواب"],
  announcements: ["notices", "نوٹس"],
  approve: ["approve", "منظوری"],
  archive: ["archive", "محفوظ شدہ"],
  bookings: ["bookings", "بکنگ"],
  cancel: ["cancel", "منسوخ"],
  checkout: ["checkout", "ادائیگی"],
  classes: ["classes", "کلاسز"],
  complete: ["complete", "مکمل"],
  confirm: ["confirm", "تصدیق"],
  conversations: ["conversations", "گفتگو"],
  deactivate: ["deactivate", "غیر فعال"],
  days: ["days", "دن"],
  discounts: ["discounts", "رعایت"],
  events: ["meeting days", "ملاقات کے دن"],
  holds: ["reservations", "ریزرویشن"],
  loans: ["loans", "جاری کتابیں"],
  orders: ["orders", "آرڈر"],
  posts: ["posts", "پوسٹس"],
  routes: ["routes", "روٹ"],
  slots: ["meeting times", "ملاقات کے اوقات"],
  vehicles: ["vehicles", "گاڑیاں"],
  wallets: ["wallets", "والٹ"],
  file: ["file", "فائل"],
  grade: ["grade", "گریڈ"],
  image: ["image", "تصویر"],
  impression: ["shown", "دکھایا گیا"],
  installments: ["instalments", "اقساط"],
  mark: ["mark", "لگائی"],
  me: ["own profile", "اپنا پروفائل"],
  messages: ["messages", "پیغامات"],
  notify: ["send notification", "اطلاع بھیجی"],
  payments: ["payments", "ادائیگیاں"],
  pin: ["pin", "پن"],
  plans: ["plans", "پلان"],
  preferences: ["preferences", "ترجیحات"],
  publish: ["publish", "شائع"],
  questions: ["questions", "سوالات"],
  read: ["read", "پڑھا"],
  records: ["bills", "بل"],
  reject: ["reject", "مسترد"],
  remind: ["reminder", "یاد دہانی"],
  reminders: ["reminders", "یاد دہانیاں"],
  "report-requests": ["report requests", "رپورٹ کی درخواستیں"],
  requests: ["requests", "درخواستیں"],
  "reset-password": ["reset password", "پاس ورڈ ری سیٹ"],
  schools: ["schools", "ادارے"],
  send: ["send", "بھیجا"],
  settings: ["settings", "ترتیبات"],
  share: ["share", "شیئر"],
  sibling: ["sibling", "بہن بھائی"],
  status: ["status", "حالت"],
  students: ["students", "طلبہ"],
  submissions: ["submissions", "جمع شدہ کام"],
  submit: ["submit", "جمع"],
  subscription: ["plan", "پلان"],
  teachers: ["teachers", "اساتذہ"],
  trips: ["trips", "سفر"],
  users: ["users", "صارفین"],
};

const humanise = (s: string) => {
  const words = s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : s;
};

const pick = (p: Pair | undefined, locale: Locale) => (p ? (locale === "ur" ? p[1] : p[0]) : undefined);

export function auditItemLabel(entityType: unknown, locale: Locale): string {
  const raw = String(entityType ?? "").trim();
  if (!raw) return "—";
  if (!raw.includes("/")) return pick(MODELS[raw], locale) ?? pick(AREAS[raw], locale) ?? humanise(raw);
  const [area, ...rest] = raw.split("/").filter(Boolean);
  const head = pick(AREAS[area!], locale) ?? humanise(area!);
  const tail = rest.map((w) => pick(WORDS[w], locale) ?? humanise(w).toLowerCase()).join(" · ");
  return tail ? `${head}: ${tail}` : head;
}

/**
 * Route rows end in what was done ("ptm/events/cancel"). Read with the method's verb they gave
 * half sentences such as "added Parent meetings: events · cancel". The last word is the deed:
 * the page says "{who} cancelled {item}" with the rest of the path as the item.
 */
const DEEDS = ["cancel", "publish", "deactivate", "send", "complete", "confirm", "archive", "approve", "reject", "activate"] as const;
export type AuditDeed = (typeof DEEDS)[number];

export function auditDeed(entityType: unknown): { deed: AuditDeed; item: string } | null {
  const parts = String(entityType ?? "").trim().split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1] as AuditDeed;
  return DEEDS.includes(last) ? { deed: last, item: parts.slice(0, -1).join("/") } : null;
}

type AuditRow = { entityType?: unknown; action?: unknown; userId?: unknown; createdAt?: unknown };
const isPath = (r: AuditRow) => String(r.entityType ?? "").includes("/");

/**
 * The API writes two rows for one deed: the request ("super-admin/schools") and the thing itself
 * ("Tenant"). It also logs "preview" requests, where nothing was added or changed. For a person
 * reading the timeline both are noise: keep the row that names the thing, drop the echo and the previews.
 */
export function tidyAuditRows<T extends AuditRow>(rows: readonly T[]): T[] {
  return rows.filter((r, i) => {
    if (!isPath(r)) return true;
    // Previews change nothing; an advertisement being seen is counted in that ad's statistics.
    if (/(^|[/-])preview$|\/impression$/.test(String(r.entityType))) return false;
    const at = new Date(String(r.createdAt)).getTime();
    for (const j of [i - 2, i - 1, i + 1, i + 2]) {
      const o = rows[j];
      if (!o || isPath(o) || o.userId !== r.userId || o.action !== r.action) continue;
      if (Math.abs(new Date(String(o.createdAt)).getTime() - at) <= 3000) return false;
    }
    return true;
  });
}

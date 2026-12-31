/**
 * Plan descriptions and feature lines live in the database (the super admin can edit them) and
 * are written in English. The built-in texts the platform ships with are translated here, so an
 * Urdu screen shows Urdu; anything the super admin wrote themselves is shown as written.
 */
import type { Locale } from "@/lib/i18n/core";

const BUILT_IN: Record<string, string> = {
  "Everything a school, college or university needs for daily work — free.": "اسکول، کالج یا یونیورسٹی کے روزمرہ کام کی ہر چیز، مفت۔",
  "Adds the AI teaching assistant (basic AI), SMS alerts and online classes.": "AI تدریسی معاون (بنیادی AI)، SMS الرٹس اور آن لائن کلاسز شامل۔",
  "A better AI model for the teaching assistant, plus more SMS and storage.": "تدریسی معاون کے لیے بہتر AI ماڈل، مزید SMS اور اسٹوریج۔",
  "The best AI model for the teaching assistant, most SMS and storage, priority support.": "تدریسی معاون کے لیے بہترین AI ماڈل، سب سے زیادہ SMS اور اسٹوریج، ترجیحی مدد۔",
  "All daily-work features": "روزمرہ کام کی تمام سہولیات",
  "Unlimited students and teachers": "لامحدود طلبہ اور اساتذہ",
  "Everything in Free": "مفت پلان کی ہر چیز",
  "Everything in Basic": "بنیادی پلان کی ہر چیز",
  "Everything in Standard": "اسٹینڈرڈ پلان کی ہر چیز",
  "AI teaching assistant (Basic AI)": "AI تدریسی معاون (بنیادی AI)",
  "AI teaching assistant (Standard AI)": "AI تدریسی معاون (اسٹینڈرڈ AI)",
  "AI teaching assistant (Premium AI)": "AI تدریسی معاون (پریمیم AI)",
  "SMS alerts": "SMS الرٹس",
  "Online classes": "آن لائن کلاسز",
  "More SMS and storage": "مزید SMS اور اسٹوریج",
  "Priority support": "ترجیحی مدد",
  "Fee management": "فیس کا انتظام",
  Results: "نتائج",
};

/** The built-in plans keep short code words for their features; a person reads these names instead. */
const CODE_WORDS: Record<string, [en: string, ur: string]> = {
  dashboards: ["Dashboards", "ڈیش بورڈ"],
  attendance: ["Attendance", "حاضری"],
  homework: ["Homework", "ہوم ورک"],
  noticeboard: ["Noticeboard", "نوٹس بورڈ"],
  messaging: ["Messages", "پیغامات"],
  fees: ["Fees", "فیس"],
  results: ["Results", "نتائج"],
  report_pdf: ["Report cards (PDF)", "رپورٹ کارڈ (پی ڈی ایف)"],
  qa: ["Questions to teachers", "اساتذہ سے سوالات"],
  timetable: ["Timetable", "ٹائم ٹیبل"],
  exams: ["Exams", "امتحانات"],
  ai_teacher_basic: ["AI teaching assistant (Basic AI)", "AI تدریسی معاون (بنیادی AI)"],
  ai_teacher_standard: ["AI teaching assistant (Standard AI)", "AI تدریسی معاون (اسٹینڈرڈ AI)"],
  ai_teacher_premium: ["AI teaching assistant (Premium AI)", "AI تدریسی معاون (پریمیم AI)"],
  sms_alerts: ["SMS alerts", "SMS الرٹس"],
  online_classes: ["Online classes", "آن لائن کلاسز"],
  analytics: ["Analytics", "تجزیات"],
  priority_support: ["Priority support", "ترجیحی مدد"],
  custom_branding: ["School's own branding", "اسکول کی اپنی برانڈنگ"],
};

const PLAN_NAMES: Record<string, string> = { Free: "مفت", Basic: "بنیادی", Standard: "اسٹینڈرڈ", Premium: "پریمیم" };

/**
 * A fresh database stores the built-in feature list as short keys ("report_pdf", "qa"). Nobody
 * should read those on a price card: each key has a plain name in both languages.
 */
const FEATURE_KEYS: Record<string, [string, string]> = {
  dashboards: ["A home screen for every role", "ہر کردار کے لیے اپنا ہوم"],
  attendance: ["Attendance", "حاضری"],
  homework: ["Homework", "ہوم ورک"],
  noticeboard: ["Notice board", "نوٹس بورڈ"],
  messaging: ["Messages", "پیغامات"],
  fees: ["Fees", "فیس"],
  results: ["Results", "نتائج"],
  report_pdf: ["Report cards (PDF)", "رپورٹ کارڈ (PDF)"],
  qa: ["Questions to teachers", "اساتذہ سے سوالات"],
  timetable: ["Timetable", "ٹائم ٹیبل"],
  exams: ["Exams", "امتحانات"],
  ai_teacher_basic: ["AI teaching assistant (Basic AI)", "AI تدریسی معاون (بنیادی AI)"],
  ai_teacher_standard: ["AI teaching assistant (Standard AI)", "AI تدریسی معاون (اسٹینڈرڈ AI)"],
  ai_teacher_premium: ["AI teaching assistant (Premium AI)", "AI تدریسی معاون (پریمیم AI)"],
  sms_alerts: ["SMS alerts", "SMS الرٹس"],
  online_classes: ["Online classes", "آن لائن کلاسز"],
  analytics: ["Detailed reports and charts", "تفصیلی رپورٹیں اور چارٹ"],
  priority_support: ["Priority support", "ترجیحی مدد"],
  custom_branding: ["Your own logo and colours", "اپنا لوگو اور رنگ"],
};
/** The daily-work features every plan has; shown as one line instead of eleven. */
const CORE_KEYS = ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "report_pdf", "qa", "timetable", "exams"];
const CORE_LINE: [string, string] = ["All daily work: attendance, homework, results, fees, messages, timetable and exams", "روزمرہ کا سارا کام: حاضری، ہوم ورک، نتائج، فیس، پیغامات، ٹائم ٹیبل اور امتحانات"];

export function planText(text: unknown, locale: Locale): string {
  const s = String(text ?? "");
  const key = FEATURE_KEYS[s.trim()];
  if (key) return key[locale === "ur" ? 1 : 0];
  const word = CODE_WORDS[s.trim()];
  if (word) return word[locale === "ur" ? 1 : 0];
  if (locale !== "ur") return s;
  return BUILT_IN[s.trim()] ?? s;
}

/**
 * The lines to show on a plan card. When a plan lists every daily-work key they become one line,
 * so the card shows what is different about the plan; everything else is named one by one.
 */
export function planFeatureLines(features: readonly unknown[], locale: Locale): string[] {
  const list = features.map((x) => String(x ?? "").trim()).filter(Boolean);
  const hasCore = CORE_KEYS.every((k) => list.includes(k));
  const rest = hasCore ? list.filter((k) => !CORE_KEYS.includes(k)) : list;
  const lines = rest.map((x) => planText(x, locale));
  return hasCore ? [CORE_LINE[locale === "ur" ? 1 : 0], ...lines] : lines;
}

const AI_NAMES: Record<string, string> = { "Basic AI": "بنیادی اے آئی", "Standard AI": "اسٹینڈرڈ اے آئی", "Premium AI": "پریمیم اے آئی" };

/** The neutral AI level a plan gives ("Standard AI"); a name the super admin typed stays as typed. */
export function aiLevelName(label: unknown, locale: Locale): string {
  const s = String(label ?? "");
  return locale === "ur" ? AI_NAMES[s.trim()] ?? s : s;
}

export function planName(name: unknown, locale: Locale): string {
  const s = String(name ?? "");
  return locale === "ur" ? PLAN_NAMES[s.trim()] ?? s : s;
}

/**
 * The API keeps a safety ceiling on every plan (100,000 students, 10,000 teachers) against abuse;
 * it is not a plan limit: normal use of Acadivo has no student or teacher limit. A card must not
 * print "100,000 students" beside "Unlimited students and teachers".
 */
export const SAFETY_CEILING = { students: 100_000, teachers: 10_000 } as const;
export const isNoLimit = (kind: keyof typeof SAFETY_CEILING, value: unknown): boolean => Number(value) >= SAFETY_CEILING[kind];

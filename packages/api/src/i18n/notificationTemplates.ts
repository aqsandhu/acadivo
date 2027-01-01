/**
 * @file src/i18n/notificationTemplates.ts
 * @description Every notification text the API writes itself, in English and Urdu.
 *
 * A call site names a template and its params instead of writing a sentence:
 *
 *   notify({ ..., template: tpl("homework.assigned", { subject, title, dueAt }) })
 *
 * notify() renders it for EACH recipient in their saved language (User.language), stores that
 * text in the Notification row, sends it as the push / SMS / email, and keeps
 * `data.templateKey` + `data.templateParams` so a client could render it again later.
 *
 * Rules for params: plain JSON values (Dates become ISO strings and are formatted here, in
 * Pakistan time). Names, titles, notes and other words people typed are passed
 * through unchanged — only the sentence around them is translated. Well-known subject and class
 * names are the exception in Urdu ("Mathematics" → "ریاضی", see names.ur.ts).
 *
 * Urdu style: plain Pakistani-school Urdu; people are referred to with gender-neutral
 * constructions (passive voice or nouns) because the API does not know a person's gender.
 */

import { formatterFor, Formatter } from "./format";
import type { Lang } from "./lang";
import { classUr, subjectUr } from "./names.ur";

export type TemplateParams = Record<string, unknown>;
export interface RenderedText {
  title: string;
  body: string;
}
type Render = (p: any, f: Formatter) => RenderedText;
export interface NotificationTemplate {
  en: Render;
  ur: Render;
}

// ── small helpers ────────────────────────────────

const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const has = (v: unknown): boolean => v !== null && v !== undefined && v !== "" && v !== false;
const plural = (n: unknown, one: string, many = `${one}s`) => (Number(n) === 1 ? one : many);
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const q = (v: unknown, _lang: Lang) => `"${s(v)}"`;
/** ": reason" / "" — a person's own words appended after a colon. */
const colon = (v: unknown) => (has(v) ? `: ${s(v)}` : "");

/** Fee period ("2027-01", "2027-Q1", "2027-H2", "2026-2027", "ONE_TIME") in words. */
export function periodLabel(period: unknown, f: Formatter): string {
  const p = s(period);
  if (/^\d{4}-\d{2}$/.test(p)) return f.month(p);
  const qm = p.match(/^(\d{4})-Q([1-4])$/);
  if (qm) {
    const urQ = ["پہلی", "دوسری", "تیسری", "چوتھی"][Number(qm[2]) - 1];
    return f.lang === "ur" ? `${qm[1]} کی ${urQ} سہ ماہی` : `Quarter ${qm[2]}, ${qm[1]}`;
  }
  const hm = p.match(/^(\d{4})-H([12])$/);
  if (hm) return f.lang === "ur" ? `${hm[1]} کی ${hm[2] === "1" ? "پہلی" : "دوسری"} ششماہی` : `${hm[2] === "1" ? "First" : "Second"} half ${hm[1]}`;
  if (p === "ONE_TIME") return f.lang === "ur" ? "یک مشت" : "one-time";
  return p;
}

const TERM: Record<string, [string, string]> = {
  FIRST: ["First term", "پہلی ٹرم"],
  SECOND: ["Second term", "دوسری ٹرم"],
  THIRD: ["Third term", "تیسری ٹرم"],
  FINAL: ["Final term", "فائنل ٹرم"],
};
const RESULT_STATUS: Record<string, [string, string]> = {
  PASS: ["Passed", "کامیاب"],
  FAIL: ["Not passed", "پاس نہیں ہوئے"],
  INCOMPLETE: ["Incomplete (some marks are missing)", "نامکمل (کچھ نمبر ابھی درج نہیں)"],
  ABSENT: ["Absent", "غیر حاضر"],
  PROMOTED: ["Promoted", "اگلی جماعت میں ترقی"],
};
const REPORT_TYPE: Record<string, [string, string]> = {
  PROGRESS: ["progress", "پراگریس"],
  ATTENDANCE: ["attendance", "حاضری"],
  BEHAVIOR: ["behaviour", "رویّے کی"],
  COMPREHENSIVE: ["comprehensive", "جامع"],
};
const pick = (map: Record<string, [string, string]>, key: unknown, lang: Lang) => {
  const row = map[s(key)];
  return row ? row[lang === "ur" ? 1 : 0] : s(key).toLowerCase();
};
const childOr = (name: unknown, lang: Lang) => (has(name) ? s(name) : lang === "ur" ? "آپ کا بچہ" : "Your child");

/** "Van 1 (LHR-4521)" / "وین LHR-4521" — never "Van Van 1". */
function van(label: unknown, lang: Lang, capital = false): string {
  const l = s(label);
  if (/^van\b/i.test(l)) return l;
  return lang === "ur" ? `وین ${l}` : `${capital ? "Van" : "van"} ${l}`;
}

function t(en: Render, ur: Render): NotificationTemplate {
  return { en, ur };
}

// ── the catalogue ────────────────────────────────

export const NOTIFICATION_TEMPLATES = {
  // ═══ Attendance ═══
  "attendance.monthlySummary": t(
    (p, f) => ({ title: "Monthly attendance summary", body: `${f.month(p.month)}: present ${p.present}/${p.total} days, absent ${p.absent}, leave ${p.leave}. Attendance ${p.percentage}%.` }),
    (p, f) => ({ title: "ماہانہ حاضری کا خلاصہ", body: `${f.month(p.month)}: ${p.total} میں سے ${p.present} دن حاضر، ${p.absent} دن غیر حاضر، ${p.leave} دن چھٹی۔ حاضری ${p.percentage}%۔` })
  ),
  "attendance.absentToday": t(
    (p, f) => ({ title: "Absent today", body: `${childOr(p.name, "en")}${has(p.className) ? ` (${p.className})` : ""} was marked absent today, ${f.date(p.date)}. If this is a mistake, please contact the school.` }),
    (p, f) => ({ title: "آج غیر حاضر", body: `${childOr(p.name, "ur")}${has(p.className) ? ` (${p.className})` : ""} کی آج ${f.date(p.date)} کو غیر حاضری لگی ہے۔ اگر یہ غلطی ہے تو براہِ کرم اسکول سے رابطہ کریں۔` })
  ),
  "attendance.absenceAlertParent": t(
    (p, f) => ({ title: "Attendance alert", body: `${childOr(p.name, "en")}${has(p.className) ? ` (${p.className})` : ""} has been absent for ${p.days} consecutive school days since ${f.date(p.since)}. Please contact the school.` }),
    (p, f) => ({ title: "حاضری الرٹ", body: `${childOr(p.name, "ur")}${has(p.className) ? ` (${p.className})` : ""} ${f.date(p.since)} سے مسلسل ${p.days} اسکول دنوں سے غیر حاضر ہیں۔ براہِ کرم اسکول سے رابطہ کریں۔` })
  ),
  "attendance.absenceAlertTeacher": t(
    (p) => ({ title: "Student absent 3+ days", body: `${s(p.name)}${has(p.className) ? ` (${p.className})` : ""} has been absent for ${p.days} consecutive school days. Parents have been alerted.` }),
    (p) => ({ title: "طالب علم 3 یا زیادہ دن سے غیر حاضر", body: `${s(p.name)}${has(p.className) ? ` (${p.className})` : ""} مسلسل ${p.days} اسکول دنوں سے غیر حاضر ہیں۔ والدین کو اطلاع دے دی گئی ہے۔` })
  ),

  // ═══ Homework ═══
  "homework.assigned": t(
    (p, f) => ({ title: `New homework: ${s(p.subject)}`, body: `${s(p.title)} — due ${f.dateTime(p.dueAt)}` }),
    (p, f) => ({ title: `نیا ہوم ورک: ${s(p.subject)}`, body: `${s(p.title)} — جمع کرانے کی آخری تاریخ ${f.dateTime(p.dueAt)}` })
  ),
  "homework.dueChanged": t(
    (p, f) => ({ title: `Homework deadline changed: ${s(p.subject)}`, body: `${s(p.title)} — now due ${f.dateTime(p.dueAt)}` }),
    (p, f) => ({ title: `ہوم ورک کی آخری تاریخ تبدیل: ${s(p.subject)}`, body: `${s(p.title)} — اب آخری تاریخ ${f.dateTime(p.dueAt)}` })
  ),
  "homework.graded": t(
    (p) => ({
      title: `Homework checked: ${s(p.subject)}`,
      body: `${s(p.title)}${has(p.marks) || p.marks === 0 ? ` — ${p.marks}${has(p.maxMarks) ? `/${p.maxMarks}` : ""}` : ""}${has(p.feedback) ? `. Feedback: ${s(p.feedback)}` : ""}`,
    }),
    (p) => ({
      title: `ہوم ورک چیک ہو گیا: ${s(p.subject)}`,
      body: `${s(p.title)}${has(p.marks) || p.marks === 0 ? ` — نمبر ${p.marks}${has(p.maxMarks) ? `/${p.maxMarks}` : ""}` : ""}${has(p.feedback) ? `۔ استاد کی رائے: ${s(p.feedback)}` : ""}`,
    })
  ),

  // ═══ Timetable ═══
  "timetable.periodAdded": t(
    (p, f) => ({ title: "Timetable updated", body: `${s(p.sections)}: ${s(p.subject)} added on ${f.weekday(p.day)} period ${p.period} (${p.start}-${p.end})` }),
    (p, f) => ({ title: "ٹائم ٹیبل میں تبدیلی", body: `${s(p.sections)}: ${s(p.subject)} ${f.weekday(p.day)} کو پیریڈ ${p.period} (${p.start}-${p.end}) میں شامل کر دیا گیا` })
  ),
  "timetable.periodChanged": t(
    (p, f) => ({
      title: "Timetable updated",
      body: `${s(p.sections)}: ${s(p.subject)} now on ${f.weekday(p.day)} period ${p.period} (${p.start}-${p.end})${has(p.room) ? `, room ${p.room}` : ""} with ${s(p.teacher)}`,
    }),
    (p, f) => ({
      title: "ٹائم ٹیبل میں تبدیلی",
      body: `${s(p.sections)}: ${s(p.subject)} اب ${f.weekday(p.day)} کو پیریڈ ${p.period} (${p.start}-${p.end}) میں${has(p.room) ? `، کمرہ ${p.room}` : ""}، استاد: ${s(p.teacher)}`,
    })
  ),
  "timetable.periodRemoved": t(
    (p, f) => ({ title: "Timetable updated", body: `${s(p.sections)}: ${s(p.subject)} on ${f.weekday(p.day)} period ${p.period} removed` }),
    (p, f) => ({ title: "ٹائم ٹیبل میں تبدیلی", body: `${s(p.sections)}: ${f.weekday(p.day)} کے پیریڈ ${p.period} سے ${s(p.subject)} ہٹا دیا گیا` })
  ),
  "timetable.published": t(
    (p) => ({ title: "Timetable updated", body: `${s(p.sections)}: new timetable published` }),
    (p) => ({ title: "ٹائم ٹیبل میں تبدیلی", body: `${s(p.sections)}: نیا ٹائم ٹیبل جاری کر دیا گیا` })
  ),
  // Several changes for the same class within half an hour: one notice that is refreshed, not one per period.
  "timetable.changedSeveral": t(
    (p) => ({ title: "Timetable updated", body: `${s(p.sections)}: the timetable was changed (${p.count} changes). Open the timetable to see it as it is now.` }),
    (p) => ({ title: "ٹائم ٹیبل میں تبدیلی", body: `${s(p.sections)}: ٹائم ٹیبل میں ${p.count} تبدیلیاں ہوئی ہیں۔ نیا ٹائم ٹیبل دیکھنے کے لیے اسے کھولیں۔` })
  ),
  "timetable.periodsAdded": t(
    (p) => ({ title: "Timetable updated", body: `${s(p.sections)}: ${p.count} period(s) added` }),
    (p) => ({ title: "ٹائم ٹیبل میں تبدیلی", body: `${s(p.sections)}: ${p.count} پیریڈ شامل کیے گئے` })
  ),

  // ═══ Results ═══
  "result.published": t(
    (p) => ({
      title: `Result published: ${pick(TERM, p.term, "en")} ${s(p.academicYear)}`,
      body: `${has(p.name) ? s(p.name) : "Result"}: ${p.percentage}% (${s(p.grade)}) — ${pick(RESULT_STATUS, p.status, "en")}${has(p.rank) ? `, position ${p.rank}` : ""}.`,
    }),
    (p) => ({
      title: `نتیجہ جاری: ${pick(TERM, p.term, "ur")} ${s(p.academicYear)}`,
      body: `${has(p.name) ? s(p.name) : "نتیجہ"}: ${p.percentage}% (${s(p.grade)}) — ${pick(RESULT_STATUS, p.status, "ur")}${has(p.rank) ? `، پوزیشن ${p.rank}` : ""}۔`,
    })
  ),

  // ═══ Fees ═══
  "fee.issued": t(
    (p, f) => ({
      title: `Fee issued: ${s(p.fee)}`,
      body: `${s(p.fee)} (${periodLabel(p.period, f)}): ${f.amount(p.amount)}${Number(p.discount) > 0 ? ` after discount of ${f.amount(p.discount)}` : ""}, due ${f.date(p.dueDate)}.`,
    }),
    (p, f) => ({
      title: `فیس جاری: ${s(p.fee)}`,
      body: `${s(p.fee)} (${periodLabel(p.period, f)}): ${f.amount(p.amount)}${Number(p.discount) > 0 ? ` (${f.amount(p.discount)} رعایت کے بعد)` : ""}، آخری تاریخ ${f.date(p.dueDate)}۔`,
    })
  ),
  "fee.waived": t(
    (p, f) => ({ title: "Fee waived", body: `${f.amount(p.amount)} has been waived. Reason: ${s(p.reason)}` }),
    (p, f) => ({ title: "فیس معاف", body: `${f.amount(p.amount)} معاف کر دیے گئے ہیں۔ وجہ: ${s(p.reason)}` })
  ),
  "fee.corrected": t(
    (p, f) => ({ title: "Fee bill corrected", body: `${s(p.fee)}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: the total is now ${f.amount(p.amount)}${Number(p.balance) > 0 ? `, ${f.amount(p.balance)} to pay by ${f.date(p.dueDate)}` : ", nothing left to pay"}.${has(p.reason) ? ` Reason: ${s(p.reason)}` : ""}` }),
    (p, f) => ({ title: "فیس کا بل درست کیا گیا", body: `${s(p.fee)}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: اب کل رقم ${f.amount(p.amount)} ہے${Number(p.balance) > 0 ? `، ${f.amount(p.balance)} ${f.date(p.dueDate)} تک دینے ہیں` : "، کچھ باقی نہیں"}۔${has(p.reason) ? ` وجہ: ${s(p.reason)}` : ""}` })
  ),
  "fee.installmentPlan": t(
    (p, f) => {
      const list: Array<{ amount: any; dueDate: any }> = Array.isArray(p.installments) ? p.installments : [];
      return { title: "Fee instalment plan", body: `${f.amount(p.balance)} split into ${list.length} instalments: ${list.map((i) => `${f.amount(i.amount)} by ${f.date(i.dueDate)}`).join(", ")}.` };
    },
    (p, f) => {
      const list: Array<{ amount: any; dueDate: any }> = Array.isArray(p.installments) ? p.installments : [];
      return { title: "فیس کی قسطیں", body: `${f.amount(p.balance)} کو ${list.length} قسطوں میں تقسیم کیا گیا: ${list.map((i) => `${f.date(i.dueDate)} تک ${f.amount(i.amount)}`).join("، ")}۔` };
    }
  ),
  "fee.paymentReceived": t(
    (p, f) => ({
      title: "Fee payment received",
      body: `${f.amount(p.amount)} received for ${s(p.fee)}. Receipt ${s(p.receipt)}. ${Number(p.balance) > 0 ? `Remaining balance ${f.amount(p.balance)}.` : "Fully paid — thank you!"}`,
    }),
    (p, f) => ({
      title: "فیس کی ادائیگی موصول",
      body: `${s(p.fee)} کے لیے ${f.amount(p.amount)} موصول ہو گئے۔ رسید نمبر ${s(p.receipt)}۔ ${Number(p.balance) > 0 ? `باقی رقم ${f.amount(p.balance)}۔` : "مکمل ادائیگی ہو گئی — شکریہ!"}`,
    })
  ),
  "fee.paymentReversed": t(
    (p, f) => ({ title: "Fee receipt corrected", body: `Receipt ${s(p.receipt)} for ${f.amount(p.amount)} no longer counts.${Number(p.balance) > 0 ? ` ${f.amount(p.balance)} is due on this fee.` : ""} Please contact the school office if you have a question.` }),
    (p, f) => ({ title: "فیس کی رسید درست کی گئی", body: `${f.amount(p.amount)} کی رسید نمبر ${s(p.receipt)} اب شمار نہیں ہوگی۔${Number(p.balance) > 0 ? ` اس فیس کے ${f.amount(p.balance)} واجب الادا ہیں۔` : ""} کوئی سوال ہو تو براہِ کرم اسکول کے دفتر سے رابطہ کریں۔` })
  ),
  // ═══ Cash office ═══
  "cash.drawerClosed": t(
    (p, f) => ({ title: Number(p.difference) ? "Cash drawer closed with a difference" : "Cash drawer closed", body: `${s(p.cashier)} counted ${f.amount(p.counted)} (${s(p.number)}).${Number(p.difference) ? ` ${f.amount(Math.abs(Number(p.difference)))} ${Number(p.difference) < 0 ? "short" : "over"}.` : ""} Please confirm the cash you receive.` }),
    (p, f) => ({ title: Number(p.difference) ? "کیش دراز فرق کے ساتھ بند ہوئی" : "کیش دراز بند ہو گئی", body: `${s(p.cashier)} کی گنتی ${f.amount(p.counted)} ہے (${s(p.number)})۔${Number(p.difference) ? ` ${f.amount(Math.abs(Number(p.difference)))} ${Number(p.difference) < 0 ? "کم" : "زیادہ"} ہیں۔` : ""} رقم وصول کر کے تصدیق کریں۔` })
  ),
  "cash.drawerConfirmed": t(
    (p, f) => ({ title: "Your cash is confirmed", body: `${f.amount(p.received)} received for drawer ${s(p.number)}.${Number(p.difference) ? ` This is ${f.amount(Math.abs(Number(p.difference)))} ${Number(p.difference) < 0 ? "less" : "more"} than your count.` : ""}` }),
    (p, f) => ({ title: "آپ کے کیش کی تصدیق ہو گئی", body: `دراز ${s(p.number)} کے ${f.amount(p.received)} وصول ہو گئے۔${Number(p.difference) ? ` یہ آپ کی گنتی سے ${f.amount(Math.abs(Number(p.difference)))} ${Number(p.difference) < 0 ? "کم" : "زیادہ"} ہیں۔` : ""}` })
  ),
  "cash.reversalAsked": t(
    (p, f) => ({ title: "Request to take back a receipt", body: `${s(p.cashier)}: ${has(p.receipt) ? `receipt ${s(p.receipt)}` : "canteen top-up"}, ${f.amount(p.amount)}${colon(p.reason)}` }),
    (p, f) => ({ title: "رسید واپس لینے کی درخواست", body: `${s(p.cashier)}: ${has(p.receipt) ? `رسید نمبر ${s(p.receipt)}` : "کینٹین ٹاپ اپ"}، ${f.amount(p.amount)}${colon(p.reason)}` })
  ),
  "cash.reversalDecided": t(
    (p) => ({ title: p.approved ? "Receipt taken back" : "Receipt stays", body: `${has(p.receipt) ? `Receipt ${s(p.receipt)}` : "Canteen top-up"}: your request was ${p.approved ? "approved" : "not approved"}${colon(p.note)}` }),
    (p) => ({ title: p.approved ? "رسید واپس لے لی گئی" : "رسید برقرار ہے", body: `${has(p.receipt) ? `رسید نمبر ${s(p.receipt)}` : "کینٹین ٹاپ اپ"}: آپ کی درخواست ${p.approved ? "منظور ہو گئی" : "منظور نہیں ہوئی"}${colon(p.note)}` })
  ),
  "fee.onlinePaymentStaff": t(
    (p, f) => ({ title: "Online fee payment received", body: `${f.amount(p.amount)} from ${s(p.name)} (${s(p.uniqueId)}). Receipt ${s(p.receipt)}.` }),
    (p, f) => ({ title: "آن لائن فیس موصول ہوئی", body: `${s(p.name)} (${s(p.uniqueId)}) کی جانب سے ${f.amount(p.amount)}۔ رسید نمبر ${s(p.receipt)}۔` })
  ),
  "fee.reminder": t(
    (p, f) => {
      const days = Number(p.daysLeft);
      const when = p.overdue ? `was due on ${f.date(p.dueDate)} (${-days} days overdue)` : days === 0 ? "is due today" : `is due on ${f.date(p.dueDate)} (in ${days} ${plural(days, "day")})`;
      return { title: p.overdue ? "Fee overdue" : "Fee reminder", body: `${s(p.fee)}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: ${f.amount(p.amount)} ${when}.` };
    },
    (p, f) => {
      const days = Number(p.daysLeft);
      const when = p.overdue
        ? `کی ادائیگی ${f.date(p.dueDate)} تک تھی (${-days} دن کی تاخیر)`
        : days === 0
          ? "آج واجب الادا ہیں"
          : `${f.date(p.dueDate)} تک واجب الادا ہیں (${days} دن باقی)`;
      return { title: p.overdue ? "فیس کی ادائیگی میں تاخیر" : "فیس کی یاد دہانی", body: `${s(p.fee)}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: ${f.amount(p.amount)} ${when}۔` };
    }
  ),
  "fee.manualReminder": t(
    (p, f) => ({
      title: "Fee reminder from school",
      body: has(p.message) ? s(p.message) : `${has(p.fee) ? s(p.fee) : "Fee"}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: ${f.amount(p.amount)} due ${f.date(p.dueDate)}. Please clear your dues.`,
    }),
    (p, f) => ({
      title: "اسکول کی جانب سے فیس کی یاد دہانی",
      body: has(p.message) ? s(p.message) : `${has(p.fee) ? s(p.fee) : "فیس"}${has(p.period) ? ` (${periodLabel(p.period, f)})` : ""}: ${f.amount(p.amount)}، آخری تاریخ ${f.date(p.dueDate)}۔ براہِ کرم واجبات ادا کریں۔`,
    })
  ),
  "fee.duesNotice": t(
    (p, f) => ({
      title: has(p.title) ? s(p.title) : "Fee / dues reminder",
      body: has(p.message)
        ? s(p.message)
        : `Dues of ${has(p.amount) ? f.amount(p.amount) : "an outstanding amount"} are pending for ${s(p.name)} (${s(p.uniqueId)})${has(p.dueDate) ? `, due ${f.date(p.dueDate)}` : ""}. Please clear them at the earliest.`,
    }),
    (p, f) => ({
      title: has(p.title) ? s(p.title) : "فیس / واجبات کی یاد دہانی",
      body: has(p.message)
        ? s(p.message)
        : `${s(p.name)} (${s(p.uniqueId)}) کے ${has(p.amount) ? `${f.amount(p.amount)} کے ` : ""}واجبات باقی ہیں${has(p.dueDate) ? `، آخری تاریخ ${f.date(p.dueDate)}` : ""}۔ براہِ کرم جلد از جلد ادا کریں۔`,
    })
  ),
  "fee.overdueNotice": t(
    (p, f) => ({ title: "Fee reminder", body: has(p.message) ? s(p.message) : `Fee of ${f.amount(p.amount)} is overdue${has(p.child) ? ` for ${s(p.child)}` : ""}. Please clear the dues at the earliest.` }),
    (p, f) => ({
      title: "فیس کی یاد دہانی",
      body: has(p.message) ? s(p.message) : `${has(p.child) ? `${s(p.child)} کی ` : ""}${f.amount(p.amount)} فیس کی ادائیگی میں تاخیر ہو چکی ہے۔ براہِ کرم جلد از جلد واجبات ادا کریں۔`,
    })
  ),

  // ═══ Online (live) classes ═══
  "liveClass.scheduled": t(
    (p, f) => ({
      title: `Live class: ${s(p.subject)}`,
      body: Number(p.weeks) > 1 ? `${q(p.title, "en")} every week (${p.weeks} classes), first on ${f.dateTime(p.startAt)}` : `${q(p.title, "en")} on ${f.dateTime(p.startAt)}`,
    }),
    (p, f) => ({
      title: `آن لائن کلاس: ${s(p.subject)}`,
      body: Number(p.weeks) > 1 ? `${q(p.title, "ur")} ہر ہفتے (${p.weeks} کلاسیں)، پہلی کلاس ${f.dateTime(p.startAt)}` : `${q(p.title, "ur")} — ${f.dateTime(p.startAt)}`,
    })
  ),
  "liveClass.timeChanged": t(
    (p, f) => ({ title: `Live class time changed: ${s(p.subject)}`.trim(), body: `${q(p.title, "en")} now starts ${f.dateTime(p.startAt)}${Number(p.more) > 0 ? ` (and ${p.more} later classes)` : ""}` }),
    (p, f) => ({ title: `آن لائن کلاس کا وقت تبدیل: ${s(p.subject)}`.trim(), body: `${q(p.title, "ur")} اب ${f.dateTime(p.startAt)} کو شروع ہوگی${Number(p.more) > 0 ? ` (بعد کی ${p.more} کلاسیں بھی)` : ""}` })
  ),
  "liveClass.recording": t(
    (p) => ({ title: `Recording available: ${s(p.subject)}`.trim(), body: `The recording of ${q(p.title, "en")} is now available` }),
    (p) => ({ title: `ریکارڈنگ دستیاب: ${s(p.subject)}`.trim(), body: `${q(p.title, "ur")} کی ریکارڈنگ اب دستیاب ہے` })
  ),
  "liveClass.cancelled": t(
    (p, f) => ({
      title: `Live class cancelled: ${s(p.subject)}`.trim(),
      body: `${q(p.title, "en")} on ${f.dateTime(p.startAt)} is cancelled${Number(p.more) > 0 ? ` (with ${p.more} later classes)` : ""}${colon(p.reason)}`,
    }),
    (p, f) => ({
      title: `آن لائن کلاس منسوخ: ${s(p.subject)}`.trim(),
      body: `${f.dateTime(p.startAt)} کی کلاس ${q(p.title, "ur")} منسوخ کر دی گئی ہے${Number(p.more) > 0 ? ` (بعد کی ${p.more} کلاسوں سمیت)` : ""}${colon(p.reason)}`,
    })
  ),
  "liveClass.reminder": t(
    (p, f) => ({ title: `Live class in ${p.minutes} min: ${s(p.subject)}`, body: `${q(p.title, "en")} starts at ${f.dateTime(p.startAt)}. Tap to join.` }),
    (p, f) => ({ title: `${p.minutes} منٹ میں آن لائن کلاس: ${s(p.subject)}`, body: `${q(p.title, "ur")} ${f.dateTime(p.startAt)} پر شروع ہوگی۔ شامل ہونے کے لیے ٹیپ کریں۔` })
  ),

  // ═══ Parent-teacher meetings ═══
  "ptm.eventCreated": t(
    (p, f) => ({ title: `Parent-teacher meeting: ${s(p.title)}`, body: `On ${f.dateTime(p.firstAt)} – ${f.time(p.lastAt)}. Parents can now book a time with each teacher.` }),
    (p, f) => ({ title: `والدین و اساتذہ کی میٹنگ: ${s(p.title)}`, body: `${f.dateTime(p.firstAt)} سے ${f.time(p.lastAt)} تک۔ والدین اب ہر استاد سے ملاقات کا وقت بک کر سکتے ہیں۔` })
  ),
  "ptm.eventCancelled": t(
    (p, f) => ({ title: `PTM cancelled: ${s(p.title)}`, body: `The parent-teacher meeting on ${f.date(p.date)} is cancelled${colon(p.reason)}.${p.booked === false ? "" : " Your booking is cancelled."}` }),
    (p, f) => ({ title: `والدین و اساتذہ کی میٹنگ منسوخ: ${s(p.title)}`, body: `${f.date(p.date)} کی والدین و اساتذہ کی میٹنگ منسوخ کر دی گئی ہے${colon(p.reason)}۔${p.booked === false ? "" : " آپ کی بکنگ بھی منسوخ ہو گئی ہے۔"}` })
  ),
  "ptm.slotCancelled": t(
    (p, f) => ({ title: "Meeting cancelled", body: `Your meeting with ${s(p.teacher)} on ${f.dateTime(p.startAt)} was cancelled${colon(p.reason)}. Please book another time.` }),
    (p, f) => ({ title: "ملاقات منسوخ", body: `${s(p.teacher)} کے ساتھ ${f.dateTime(p.startAt)} کی آپ کی ملاقات منسوخ کر دی گئی ہے${colon(p.reason)}۔ براہِ کرم کوئی اور وقت بک کریں۔` })
  ),
  "ptm.booked": t(
    (p, f) => ({ title: "New parent meeting booked", body: `${s(p.parent)} (parent of ${s(p.student)}) booked ${f.dateTime(p.startAt)}${colon(p.agenda)}` }),
    (p, f) => ({ title: "والدین سے نئی ملاقات بک ہوئی", body: `${s(p.parent)} (${s(p.student)} کے سرپرست) نے ${f.dateTime(p.startAt)} کا وقت بک کیا${colon(p.agenda)}` })
  ),
  "ptm.bookingCancelled": t(
    (p, f) => ({ title: "Parent meeting cancelled", body: `The meeting about ${s(p.student)} on ${f.dateTime(p.startAt)} was cancelled${colon(p.reason)}` }),
    (p, f) => ({ title: "والدین سے ملاقات منسوخ", body: `${s(p.student)} کے بارے میں ${f.dateTime(p.startAt)} کی ملاقات منسوخ کر دی گئی ہے${colon(p.reason)}` })
  ),
  "ptm.bookingMoved": t(
    (p, f) => ({ title: "Parent meeting moved", body: `${s(p.parent)} moved the meeting about ${s(p.student)} from ${f.dateTime(p.fromAt)} to ${f.dateTime(p.toAt)}` }),
    (p, f) => ({ title: "والدین سے ملاقات کا وقت تبدیل", body: `${s(p.parent)} نے ${s(p.student)} کے بارے میں ملاقات ${f.dateTime(p.fromAt)} سے ${f.dateTime(p.toAt)} پر منتقل کر دی` })
  ),
  "ptm.notesShared": t(
    (p) => ({ title: "Meeting notes from the teacher", body: `${s(p.teacher)} shared notes from your meeting about ${s(p.student)}` }),
    (p) => ({ title: "استاد کی جانب سے ملاقات کے نوٹس", body: `${s(p.teacher)} نے ${s(p.student)} کے بارے میں آپ کی ملاقات کے نوٹس بھیجے ہیں` })
  ),
  "ptm.reminderParent": t(
    (p, f) => {
      const where = p.mode === "ONLINE" ? "online (join from the app)" : has(p.location) ? `at ${s(p.location)}` : "at school";
      return { title: p.when === "hour" ? "Parent-teacher meeting in 1 hour" : "Reminder: parent-teacher meeting", body: `Meeting with ${s(p.teacher)} about ${s(p.student)} at ${f.dateTime(p.startAt)}, ${where}` };
    },
    (p, f) => {
      const where = p.mode === "ONLINE" ? "آن لائن (ایپ سے شامل ہوں)" : has(p.location) ? `مقام: ${s(p.location)}` : "اسکول میں";
      return { title: p.when === "hour" ? "ایک گھنٹے میں والدین و اساتذہ کی میٹنگ" : "یاد دہانی: والدین و اساتذہ کی میٹنگ", body: `${s(p.student)} کے بارے میں ${s(p.teacher)} سے ملاقات ${f.dateTime(p.startAt)}، ${where}` };
    }
  ),
  "ptm.reminderTeacher": t(
    (p, f) => ({ title: p.when === "hour" ? "Parent-teacher meeting in 1 hour" : "Reminder: parent-teacher meeting", body: `Meeting with ${s(p.parent)} (parent of ${s(p.student)}) at ${f.dateTime(p.startAt)}` }),
    (p, f) => ({ title: p.when === "hour" ? "ایک گھنٹے میں والدین و اساتذہ کی میٹنگ" : "یاد دہانی: والدین و اساتذہ کی میٹنگ", body: `${s(p.parent)} (${s(p.student)} کے سرپرست) سے ملاقات ${f.dateTime(p.startAt)}` })
  ),

  // ═══ Library ═══
  "library.issued": t(
    (p, f) => ({ title: "Library book issued", body: `${q(p.book, "en")} issued to ${s(p.borrower)}. Please return it by ${f.date(p.dueDate)}.` }),
    (p, f) => ({ title: "لائبریری کی کتاب جاری", body: `${q(p.book, "ur")} ${s(p.borrower)} کو جاری کر دی گئی ہے۔ براہِ کرم ${f.date(p.dueDate)} تک واپس کریں۔` })
  ),
  "library.fine": t(
    (p, f) => ({ title: "Library fine", body: `${q(p.book, "en")} was returned ${p.lateDays} day(s) late. Fine: ${f.amount(p.fine)}${p.charged ? " (added to the fee record)" : ""}.` }),
    (p, f) => ({ title: "لائبریری جرمانہ", body: `${q(p.book, "ur")} ${p.lateDays} دن تاخیر سے واپس کی گئی۔ جرمانہ: ${f.amount(p.fine)}${p.charged ? " (فیس ریکارڈ میں شامل کر دیا گیا)" : ""}۔` })
  ),
  "library.lost": t(
    (p, f) => ({ title: "Library book marked lost", body: `${q(p.book, "en")} was marked lost. Charge: ${f.amount(p.amount)}.` }),
    (p, f) => ({ title: "لائبریری کی کتاب گم شدہ قرار", body: `${q(p.book, "ur")} کو گم شدہ قرار دیا گیا ہے۔ واجب رقم: ${f.amount(p.amount)}۔` })
  ),
  "library.holdReady": t(
    (p, f) => ({ title: "Reserved book ready", body: `${q(p.book, "en")} is ready for you at the library (copy ${s(p.copy)}). Collect it by ${f.date(p.collectBy)}.` }),
    (p, f) => ({ title: "محفوظ کی گئی کتاب تیار ہے", body: `${q(p.book, "ur")} لائبریری میں آپ کے لیے تیار ہے (کاپی ${s(p.copy)})۔ ${f.date(p.collectBy)} تک وصول کر لیں۔` })
  ),
  "library.holdCancelled": t(
    (p) => ({ title: "Reservation cancelled", body: `The library cancelled your reservation for ${q(p.book, "en")}. Ask at the library desk if you still need the book.` }),
    (p) => ({ title: "ریزرویشن منسوخ", body: `لائبریری نے ${q(p.book, "ur")} کے لیے آپ کی ریزرویشن منسوخ کر دی ہے۔ اگر کتاب اب بھی چاہیے تو لائبریری سے رابطہ کریں۔` })
  ),
  "library.dueReminder": t(
    (p, f) => {
      const late = Number(p.lateDays);
      return late > 0
        ? { title: "Library book overdue", body: `${q(p.book, "en")} is ${late} day(s) overdue. Please return it to the library${Number(p.fine) > 0 ? ` (fine so far ${f.amount(p.fine)})` : ""}.` }
        : { title: "Library book due", body: `${q(p.book, "en")} is due ${late === 0 ? "today" : `on ${f.date(p.dueDate)}`}. Return or renew it in time.` };
    },
    (p, f) => {
      const late = Number(p.lateDays);
      return late > 0
        ? { title: "لائبریری کی کتاب کی واپسی میں تاخیر", body: `${q(p.book, "ur")} کی واپسی میں ${late} دن کی تاخیر ہو چکی ہے۔ براہِ کرم لائبریری میں واپس کریں${Number(p.fine) > 0 ? ` (اب تک جرمانہ ${f.amount(p.fine)})` : ""}۔` }
        : { title: "لائبریری کی کتاب واپس کرنے کی تاریخ", body: `${q(p.book, "ur")} ${late === 0 ? "آج" : `${f.date(p.dueDate)} تک`} واپس کرنی ہے۔ وقت پر واپس کریں یا مدت بڑھوائیں۔` };
    }
  ),

  // ═══ Canteen ═══
  "canteen.lowBalance": t(
    (p, f) => ({ title: "Canteen balance low", body: `Canteen wallet balance is ${f.amount(p.balance)}. Please top up to keep ordering lunch.` }),
    (p, f) => ({ title: "کینٹین بیلنس کم ہے", body: `کینٹین والٹ میں ${f.amount(p.balance)} باقی ہیں۔ لنچ آرڈر جاری رکھنے کے لیے براہِ کرم رقم جمع کروائیں۔` })
  ),
  "canteen.topUp": t(
    (p, f) => ({ title: "Canteen wallet topped up", body: p.online ? `${f.amount(p.amount)} added online. New balance: ${f.amount(p.balance)}.` : `${f.amount(p.amount)} added to the canteen wallet. New balance: ${f.amount(p.balance)}.` }),
    (p, f) => ({ title: "کینٹین والٹ میں رقم جمع", body: p.online ? `آن لائن ${f.amount(p.amount)} جمع ہو گئے۔ نیا بیلنس: ${f.amount(p.balance)}۔` : `کینٹین والٹ میں ${f.amount(p.amount)} جمع ہو گئے۔ نیا بیلنس: ${f.amount(p.balance)}۔` })
  ),
  "canteen.topUpReversed": t(
    (p, f) => ({ title: "Canteen top-up corrected", body: `A top-up of ${f.amount(p.amount)} no longer counts. New balance: ${f.amount(p.balance)}. Please contact the school office if you have a question.` }),
    (p, f) => ({ title: "کینٹین کی رقم درست کی گئی", body: `${f.amount(p.amount)} کا ٹاپ اپ اب شمار نہیں ہوگا۔ نیا بیلنس: ${f.amount(p.balance)}۔ کوئی سوال ہو تو براہِ کرم اسکول کے دفتر سے رابطہ کریں۔` })
  ),
  "canteen.orderCancelled": t(
    (p, f) => ({ title: "Lunch order cancelled", body: `Order ${s(p.order)} for ${f.date(p.forDate)} was cancelled by the canteen${has(p.reason) ? ` (${s(p.reason)})` : ""}. ${f.amount(p.refund)} refunded to the wallet.` }),
    (p, f) => ({ title: "لنچ آرڈر منسوخ", body: `${f.date(p.forDate)} کا آرڈر ${s(p.order)} کینٹین نے منسوخ کر دیا${has(p.reason) ? ` (${s(p.reason)})` : ""}۔ ${f.amount(p.refund)} والٹ میں واپس کر دیے گئے۔` })
  ),
  "canteen.orderReady": t(
    (p) => ({ title: "Lunch is ready", body: `Order ${s(p.order)} is ready for collection at the canteen.` }),
    (p) => ({ title: "لنچ تیار ہے", body: `آرڈر ${s(p.order)} کینٹین سے وصول کرنے کے لیے تیار ہے۔` })
  ),

  // ═══ School van ═══
  "transport.tripStarted": t(
    (p) =>
      p.tripType === "PICKUP"
        ? { title: "School van is on the way", body: `${van(p.van, "en", true)} has started the morning pickup for ${childOr(p.name, "en")}. Track it live in Acadivo.` }
        : { title: "School van is leaving school", body: `${van(p.van, "en", true)} has started the afternoon drop for ${childOr(p.name, "en")}. Track it live in Acadivo.` },
    (p) =>
      p.tripType === "PICKUP"
        ? { title: "اسکول وین روانہ ہو گئی", body: `${van(p.van, "ur")} نے ${childOr(p.name, "ur")} کو صبح لینے کے لیے سفر شروع کر دیا ہے۔ Acadivo میں وین کو براہِ راست دیکھیں۔` }
        : { title: "اسکول وین اسکول سے روانہ", body: `${van(p.van, "ur")} نے ${childOr(p.name, "ur")} کو دوپہر گھر چھوڑنے کے لیے سفر شروع کر دیا ہے۔ Acadivo میں وین کو براہِ راست دیکھیں۔` }
  ),
  "transport.reachedSchool": t(
    (p) => ({ title: "Reached school", body: `${childOr(p.name, "en")} has reached school safely.` }),
    (p) => ({ title: "بخیریت اسکول آمد", body: `${childOr(p.name, "ur")} کی بخیریت اسکول آمد ہو گئی ہے۔` })
  ),
  "transport.boarded": t(
    (p) => ({ title: "Boarded the van", body: p.tripType === "PICKUP" ? `${childOr(p.name, "en")} boarded ${van(p.van, "en")} at ${has(p.stop) ? s(p.stop) : "the stop"}.` : `${childOr(p.name, "en")} boarded ${van(p.van, "en")} at school.` }),
    (p) => ({ title: "وین میں سوار", body: `${childOr(p.name, "ur")} کے ${p.tripType === "PICKUP" ? (has(p.stop) ? s(p.stop) : "اسٹاپ") : "اسکول"} پر ${van(p.van, "ur")} میں سوار ہونے کی تصدیق ہو گئی ہے۔` })
  ),
  "transport.dropped": t(
    (p) => ({ title: "Dropped off", body: `${childOr(p.name, "en")} was dropped at ${has(p.stop) ? s(p.stop) : "the stop"}.` }),
    (p) => ({ title: "اسٹاپ پر اتار دیا گیا", body: `${childOr(p.name, "ur")} کو ${has(p.stop) ? s(p.stop) : "اسٹاپ"} پر اتار دیا گیا ہے۔` })
  ),
  "transport.absent": t(
    (p) => ({ title: "Not on the van", body: `${childOr(p.name, "en")} was marked absent for today's ${p.tripType === "PICKUP" ? "morning pickup" : "afternoon drop"}.` }),
    (p) => ({ title: "وین میں نہیں", body: `${childOr(p.name, "ur")} کو آج ${p.tripType === "PICKUP" ? "صبح لینے" : "دوپہر چھوڑنے"} والی وین کے لیے غیر حاضر درج کیا گیا ہے۔` })
  ),
  "transport.approaching": t(
    (p) => ({
      title: "School van is almost there",
      body: p.tripType === "PICKUP" ? `The van is about ${p.minutes} min from ${s(p.stop)}. Please have ${childOr(p.name, "en")} ready.` : `The van is about ${p.minutes} min from ${s(p.stop)}. Please be there to receive ${childOr(p.name, "en")}.`,
    }),
    (p) => ({
      title: "اسکول وین قریب پہنچ گئی",
      body: p.tripType === "PICKUP" ? `وین ${s(p.stop)} سے تقریباً ${p.minutes} منٹ کے فاصلے پر ہے۔ براہِ کرم ${childOr(p.name, "ur")} کو تیار رکھیں۔` : `وین ${s(p.stop)} سے تقریباً ${p.minutes} منٹ کے فاصلے پر ہے۔ براہِ کرم ${childOr(p.name, "ur")} کو لینے کے لیے وہاں موجود رہیں۔`,
    })
  ),
  // The office ended the trip while the child was still marked "on board": nobody confirmed the drop.
  "transport.endedByOffice": t(
    (p) => ({ title: "Van trip ended by the school office", body: `The school office ended the trip of ${van(p.van, "en")} while ${childOr(p.name, "en")} was still marked as on board. Please contact the school to confirm where ${childOr(p.name, "en")} is.` }),
    (p) => ({ title: "وین کا سفر اسکول کے دفتر نے ختم کر دیا", body: `اسکول کے دفتر نے ${van(p.van, "ur")} کا سفر اس وقت ختم کیا جب ${childOr(p.name, "ur")} ابھی وین میں سوار درج تھا۔ براہِ کرم اسکول سے رابطہ کر کے تصدیق کر لیں۔` })
  ),
  "transport.delay": t(
    (p) => ({ title: "School van is delayed", body: `${van(p.van, "en", true)} is running about ${p.minutes} min late${has(p.note) ? `: ${s(p.note)}` : "."}` }),
    (p) => ({ title: "اسکول وین میں تاخیر", body: `${van(p.van, "ur")} تقریباً ${p.minutes} منٹ تاخیر سے چل رہی ہے${has(p.note) ? `: ${s(p.note)}` : "۔"}` })
  ),

  // ═══ Alumni and mentorship ═══
  "alumni.welcome": t(
    (p) => ({ title: "Welcome to the alumni network", body: `You are now part of the ${s(p.school)} alumni network. Complete your profile and choose what other alumni can see.` }),
    (p) => ({ title: "سابق طلبہ کے نیٹ ورک میں خوش آمدید", body: `اب آپ ${s(p.school)} کے سابق طلبہ کے نیٹ ورک کا حصہ ہیں۔ اپنی پروفائل مکمل کریں اور طے کریں کہ دوسرے سابق طلبہ کیا دیکھ سکتے ہیں۔` })
  ),
  "alumni.postPending": t(
    (p) => ({ title: "Alumni post waiting for review", body: `${q(p.title, "en")} was shared on the alumni job board and needs your approval.` }),
    (p) => ({ title: "سابق طلبہ کی پوسٹ منظوری کی منتظر", body: `${q(p.title, "ur")} سابق طلبہ کے جاب بورڈ پر شیئر کی گئی ہے اور آپ کی منظوری درکار ہے۔` })
  ),
  "alumni.newPost": t(
    (p) => ({ title: p.kind === "EVENT" ? "New alumni event" : "News for alumni", body: s(p.title) }),
    (p) => ({ title: p.kind === "EVENT" ? "سابق طلبہ کی نئی تقریب" : "سابق طلبہ کے لیے خبر", body: s(p.title) })
  ),
  "alumni.postApproved": t(
    (p) => ({ title: "Your post is live", body: `${q(p.title, "en")} is now on the alumni job board.` }),
    (p) => ({ title: "آپ کی پوسٹ شائع ہو گئی", body: `${q(p.title, "ur")} اب سابق طلبہ کے جاب بورڈ پر موجود ہے۔` })
  ),
  "alumni.postRejected": t(
    (p) => ({ title: "Your post was not approved", body: `${q(p.title, "en")} was not approved${has(p.note) ? `: ${s(p.note)}` : "."}` }),
    (p) => ({ title: "آپ کی پوسٹ منظور نہیں ہوئی", body: `${q(p.title, "ur")} منظور نہیں کی گئی${has(p.note) ? `: ${s(p.note)}` : "۔"}` })
  ),
  "mentorship.pendingReview": t(
    (p) => ({ title: "Mentorship request to review", body: `A student asked an alumnus for guidance on ${q(p.topic, "en")}.` }),
    (p) => ({ title: "رہنمائی کی درخواست — جائزہ درکار", body: `ایک طالب علم نے ${q(p.topic, "ur")} پر ایک سابق طالب علم سے رہنمائی کی درخواست کی ہے۔` })
  ),
  "mentorship.request": t(
    (p) => ({ title: "A student asked for your guidance", body: `Topic: ${s(p.topic)}. Open Acadivo to accept or decline.` }),
    (p) => ({ title: "ایک طالب علم نے آپ سے رہنمائی کی درخواست کی ہے", body: `موضوع: ${s(p.topic)}۔ قبول یا رد کرنے کے لیے Acadivo کھولیں۔` })
  ),
  "mentorship.rejected": t(
    (p) => ({ title: "Mentorship request not approved", body: `Your request on ${q(p.topic, "en")} was not approved by the school${has(p.note) ? `: ${s(p.note)}` : "."}` }),
    (p) => ({ title: "رہنمائی کی درخواست منظور نہیں ہوئی", body: `${q(p.topic, "ur")} سے متعلق آپ کی درخواست اسکول نے منظور نہیں کی${has(p.note) ? `: ${s(p.note)}` : "۔"}` })
  ),
  "mentorship.accepted": t(
    (p) => ({ title: "Your mentor said yes", body: `Your request on ${q(p.topic, "en")} was accepted. Open Acadivo to read the reply.` }),
    (p) => ({ title: "رہنمائی کی درخواست قبول ہو گئی", body: `${q(p.topic, "ur")} سے متعلق آپ کی درخواست قبول کر لی گئی ہے۔ جواب پڑھنے کے لیے Acadivo کھولیں۔` })
  ),
  "mentorship.declined": t(
    (p) => ({ title: "Mentorship request declined", body: `Your request on ${q(p.topic, "en")} was declined. You can ask another mentor.` }),
    (p) => ({ title: "رہنمائی کی درخواست رد", body: `${q(p.topic, "ur")} سے متعلق آپ کی درخواست رد کر دی گئی۔ آپ کسی اور رہنما سے درخواست کر سکتے ہیں۔` })
  ),
  "mentorship.startedParent": t(
    (p) => ({ title: "Alumni mentorship started", body: `An alumnus of the school accepted your child's request for guidance on ${q(p.topic, "en")} (approved by the school).` }),
    (p) => ({ title: "سابق طالب علم کی رہنمائی شروع", body: `اسکول کے ایک سابق طالب علم نے ${q(p.topic, "ur")} پر رہنمائی کے لیے آپ کے بچے کی درخواست قبول کر لی ہے (اسکول کی منظوری سے)۔` })
  ),

  // ═══ Questions & answers ═══
  "qa.newQuestion": t(
    (p) => ({ title: `New question from ${s(p.student)}`.trim(), body: s(p.excerpt) }),
    (p) => ({ title: `${s(p.student)} کا نیا سوال`.trim(), body: s(p.excerpt) })
  ),
  "qa.sharedWithClass": t(
    (p) => ({ title: has(p.subject) ? `New ${s(p.subject)} Q&A shared with your class` : "New Q&A shared with your class", body: s(p.excerpt) }),
    (p) => ({ title: has(p.subject) ? `${s(p.subject)} کا نیا سوال و جواب آپ کی کلاس کے ساتھ شیئر کیا گیا` : "نیا سوال و جواب آپ کی کلاس کے ساتھ شیئر کیا گیا", body: s(p.excerpt) })
  ),
  "qa.answered": t(
    (p) => ({ title: p.first ? "Your question was answered" : "Your teacher updated an answer", body: s(p.excerpt) }),
    (p) => ({ title: p.first ? "آپ کے سوال کا جواب آ گیا" : "استاد نے جواب میں تبدیلی کی ہے", body: s(p.excerpt) })
  ),

  // ═══ Reports ═══
  "report.requested": t(
    (p) => ({ title: "Report requested", body: `${s(p.parent)} requested a ${pick(REPORT_TYPE, p.reportType, "en")} report for ${s(p.child)}${has(p.className) ? ` (${p.className})` : ""}.` }),
    (p) => ({ title: "رپورٹ کی درخواست", body: `${s(p.parent)} نے ${s(p.child)}${has(p.className) ? ` (${p.className})` : ""} کی ${pick(REPORT_TYPE, p.reportType, "ur")} رپورٹ کی درخواست کی ہے۔` })
  ),
  "report.readyParent": t(
    (p) => ({ title: "Report ready", body: `${s(p.child)}'s ${pick(REPORT_TYPE, p.reportType, "en")} report from ${s(p.teacher)} is ready to download.` }),
    (p) => ({ title: "رپورٹ تیار ہے", body: `${s(p.teacher)} کی تیار کردہ ${s(p.child)} کی ${pick(REPORT_TYPE, p.reportType, "ur")} رپورٹ ڈاؤن لوڈ کے لیے تیار ہے۔` })
  ),
  "report.readyStudent": t(
    (p) => ({ title: "New progress report", body: `${s(p.teacher)} has published your ${pick(REPORT_TYPE, p.reportType, "en")} report.` }),
    (p) => ({ title: "نئی رپورٹ", body: `${s(p.teacher)} نے آپ کی ${pick(REPORT_TYPE, p.reportType, "ur")} رپورٹ جاری کر دی ہے۔` })
  ),
  "report.declined": t(
    (p) => ({ title: "Report request declined", body: s(p.reason) }),
    (p) => ({ title: "رپورٹ کی درخواست مسترد", body: s(p.reason) })
  ),

  // ═══ Messages inbox ═══
  "message.new": t(
    (p) => ({ title: `New message from ${s(p.sender)}`.trim(), body: s(p.preview) }),
    (p) => ({ title: `${s(p.sender)} کا نیا پیغام`.trim(), body: s(p.preview) })
  ),
  "message.deleted": t(
    (p) => ({ title: `Message from ${s(p.sender)}`.trim(), body: "This message was deleted" }),
    (p) => ({ title: `${s(p.sender)} کا پیغام`.trim(), body: "یہ پیغام حذف کر دیا گیا" })
  ),

  // ═══ AI review and safeguarding ═══
  "ai.safeguarding": t(
    () => ({ title: "A student may need support", body: "A question sent by a student may point to a wellbeing concern. Please open it and check on the student." }),
    () => ({ title: "ایک طالب علم کو مدد کی ضرورت ہو سکتی ہے", body: "ایک طالب علم کے بھیجے گئے سوال سے کسی ذہنی یا جذباتی پریشانی کا اشارہ ملتا ہے۔ براہِ کرم اسے کھولیں اور طالب علم کی خیریت معلوم کریں۔" })
  ),
  "ai.reviewSuggested": t(
    () => ({ title: "A student would like you to look at an answer again", body: "The study assistant suggested that one of your answers could use a second look. Please review it when you can." }),
    () => ({ title: "ایک جواب پر دوبارہ نظر ڈالنے کی درخواست", body: "اسٹڈی اسسٹنٹ کے مطابق آپ کے ایک جواب پر دوبارہ نظر ڈالنا مفید ہوگا۔ براہِ کرم فرصت ملنے پر اس کا جائزہ لیں۔" })
  ),

  // ═══ Plans and billing ═══
  "billing.subscriptionUpdated": t(
    (p, f) => ({ title: "Subscription updated", body: `Your Acadivo plan is now ${s(p.plan)} until ${f.date(p.endDate)}.` }),
    (p, f) => ({ title: "سبسکرپشن اپ ڈیٹ ہو گئی", body: `آپ کا Acadivo پلان اب ${f.date(p.endDate)} تک ${s(p.plan)} ہے۔` })
  ),
  "billing.studentAiActive": t(
    (p, f) => ({
      title: "Student AI is active",
      body: `You can now ask AI to check and explain your teachers' answers until ${f.date(p.endDate)}${has(p.dailyLimit) ? ` (${p.dailyLimit} checks a day, then a simpler AI model)` : ""}.`,
    }),
    (p, f) => ({
      title: "اسٹوڈنٹ اے آئی فعال ہو گیا",
      body: `اب آپ ${f.date(p.endDate)} تک اپنے اساتذہ کے جوابات اے آئی سے چیک کروا کر سمجھ سکتے ہیں${has(p.dailyLimit) ? ` (روزانہ ${p.dailyLimit} بار، اس کے بعد ایک سادہ اے آئی ماڈل)` : ""}۔`,
    })
  ),
  "billing.studentAiActiveParent": t(
    (p, f) => ({ title: "Student AI is active", body: `${s(p.student)}'s Student AI plan is active until ${f.date(p.endDate)} (${p.dailyLimit} checks a day, then a simpler AI model).` }),
    (p, f) => ({ title: "اسٹوڈنٹ اے آئی فعال ہو گیا", body: `${s(p.student)} کا اسٹوڈنٹ اے آئی پلان ${f.date(p.endDate)} تک فعال ہے (روزانہ ${p.dailyLimit} بار، اس کے بعد ایک سادہ اے آئی ماڈل)۔` })
  ),
  "billing.studentAiEnded": t(
    () => ({ title: "Student AI plan ended", body: "Your Student AI plan has been ended by Acadivo. Contact your school or Acadivo support if you think this is a mistake." }),
    () => ({ title: "اسٹوڈنٹ اے آئی پلان ختم", body: "Acadivo نے آپ کا اسٹوڈنٹ اے آئی پلان ختم کر دیا ہے۔ اگر آپ کے خیال میں یہ غلطی ہے تو اپنے اسکول یا Acadivo سپورٹ سے رابطہ کریں۔" })
  ),
  "billing.subscriptionExpiring": t(
    (p, f) => ({
      title: "Subscription expiring soon",
      body: `${s(p.school)}'s Acadivo subscription expires in ${p.daysLeft} ${plural(p.daysLeft, "day")} (${f.date(p.expiresAt)}). Please renew to avoid interruption.`,
    }),
    (p, f) => ({ title: "سبسکرپشن جلد ختم ہونے والی ہے", body: `${s(p.school)} کی Acadivo سبسکرپشن ${p.daysLeft} دن میں (${f.date(p.expiresAt)}) ختم ہو جائے گی۔ کام بلا تعطل جاری رکھنے کے لیے براہِ کرم تجدید کریں۔` })
  ),

  // ═══ School account (platform) ═══
  "school.statusChanged": t(
    (p) => {
      const text: Record<string, string> = { ACTIVE: "has been activated", INACTIVE: "has been deactivated", SUSPENDED: "has been suspended" };
      if (p.status === "ACTIVE") return { title: "School account activated", body: `${s(p.school)} ${text.ACTIVE} on Acadivo.` };
      return { title: `School account ${s(p.status).toLowerCase()}`, body: `${s(p.school)} ${text[s(p.status)] ?? s(p.status).toLowerCase()} on Acadivo.${has(p.reason) ? ` Reason: ${s(p.reason)}` : ""} Please contact Acadivo support.` };
    },
    (p) => {
      const title: Record<string, string> = { ACTIVE: "اسکول اکاؤنٹ فعال ہو گیا", INACTIVE: "اسکول اکاؤنٹ غیر فعال", SUSPENDED: "اسکول اکاؤنٹ معطل" };
      const text: Record<string, string> = { ACTIVE: "فعال کر دیا گیا ہے", INACTIVE: "غیر فعال کر دیا گیا ہے", SUSPENDED: "معطل کر دیا گیا ہے" };
      if (p.status === "ACTIVE") return { title: title.ACTIVE, body: `Acadivo پر ${s(p.school)} کا اکاؤنٹ ${text.ACTIVE}۔` };
      return {
        title: title[s(p.status)] ?? `اسکول اکاؤنٹ: ${s(p.status)}`,
        body: `Acadivo پر ${s(p.school)} کا اکاؤنٹ ${text[s(p.status)] ?? s(p.status)}۔${has(p.reason) ? ` وجہ: ${s(p.reason)}` : ""} براہِ کرم Acadivo سپورٹ سے رابطہ کریں۔`,
      };
    }
  ),

  // ═══ People and account ═══
  "people.childLinked": t(
    (p) => ({ title: "Child added to your account", body: `${s(p.child)} (${s(p.uniqueId)}) is now linked to your account.` }),
    (p) => ({ title: "آپ کے اکاؤنٹ میں بچے کا اضافہ", body: `${s(p.child)} (${s(p.uniqueId)}) اب آپ کے اکاؤنٹ سے منسلک ہیں۔` })
  ),
  "security.failedLogins": t(
    (p) => ({
      title: "Failed sign-in attempts",
      body:
        p.reason === "bad_2fa_code"
          ? "Someone entered your password but could not pass the second step. If this was not you, change your password now."
          : `There were ${p.failures} failed attempts to sign in to your account. If this was not you, you do not need to do anything — your account is still safe. Never share your password or codes.`,
    }),
    (p) => ({
      title: "لاگ اِن کی ناکام کوششیں",
      body:
        p.reason === "bad_2fa_code"
          ? "کسی نے آپ کا پاس ورڈ درج کیا لیکن تصدیق کا دوسرا مرحلہ مکمل نہ ہو سکا۔ اگر یہ آپ نہیں تھے تو فوراً اپنا پاس ورڈ تبدیل کریں۔"
          : `آپ کے اکاؤنٹ میں لاگ اِن کی ${p.failures} ناکام کوششیں ہوئیں۔ اگر یہ آپ نہیں تھے تو کچھ کرنے کی ضرورت نہیں — آپ کا اکاؤنٹ محفوظ ہے۔ اپنا پاس ورڈ یا کوڈ کبھی کسی کو نہ بتائیں۔`,
    })
  ),
} satisfies Record<string, NotificationTemplate>;

export type NotificationTemplateKey = keyof typeof NOTIFICATION_TEMPLATES;

/** What a call site hands to notify(): a template key and its params. */
export interface TemplateRef {
  key: NotificationTemplateKey;
  params?: TemplateParams;
}

/** Builds a TemplateRef (params keep their JSON form — Dates become ISO strings). */
export function tpl(key: NotificationTemplateKey, params: TemplateParams = {}): TemplateRef {
  return { key, params: toJsonParams(params) };
}

export function toJsonParams(params: TemplateParams | undefined): TemplateParams {
  if (!params) return {};
  return JSON.parse(JSON.stringify(params, (_k, v) => (v === undefined ? null : typeof v === "bigint" ? Number(v) : v))) as TemplateParams;
}

export function isTemplateKey(key: unknown): key is NotificationTemplateKey {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(NOTIFICATION_TEMPLATES, key);
}

/** The text of a template in one language. Unknown keys throw (a programming error). */
export function renderTemplate(ref: TemplateRef, lang: Lang): RenderedText {
  if (!isTemplateKey(ref.key)) throw new Error(`Unknown notification template: ${String(ref.key)}`);
  const tmpl: NotificationTemplate = NOTIFICATION_TEMPLATES[ref.key];
  const params = toJsonParams(ref.params);
  if (lang === "ur") {
    // "Mathematics" and "Class 5" read as "ریاضی" and "کلاس 5" on every Urdu screen, so also here.
    if (typeof params.subject === "string") params.subject = subjectUr(params.subject);
    for (const k of ["className", "sections"]) if (typeof params[k] === "string") params[k] = classUr(params[k]);
  }
  const out = (lang === "ur" ? tmpl.ur : tmpl.en)(params, formatterFor(lang));
  return { title: out.title.trim(), body: out.body.trim() };
}

// ── Reading a stored notification in the reader's language ───────────────

const ANY = "\u0000";
let fixedTitles: { en: Map<string, string>; ur: Map<string, string> } | null = null;

/**
 * Titles that are the same for every notification of a template ("Your question was answered"),
 * English ↔ Urdu. Built once by rendering each template with empty params and with a stand-in
 * for every param; a title that contains a param is not fixed and is left out.
 */
function fixedTitleMaps() {
  if (fixedTitles) return fixedTitles;
  const en = new Map<string, string>();
  const ur = new Map<string, string>();
  const anyParams = () => new Proxy({}, { get: (_t, k) => (typeof k === "string" ? ANY : undefined) });
  for (const tmpl of Object.values(NOTIFICATION_TEMPLATES) as NotificationTemplate[]) {
    for (const params of [{}, anyParams()]) {
      try {
        const e = tmpl.en(params, formatterFor("en")).title.trim();
        const u = tmpl.ur(params, formatterFor("ur")).title.trim();
        if (!e || !u || e.includes(ANY) || u.includes(ANY)) continue;
        if (!en.has(e)) en.set(e, u);
        if (!ur.has(u)) ur.set(u, e);
      } catch {
        /* this template needs real params: its title is not a fixed one */
      }
    }
  }
  fixedTitles = { en, ur };
  return fixedTitles;
}

/**
 * A stored notification's title and body in `lang`. The row was written in the language the
 * person had at that moment; someone who reads in Urdu today must not see English titles.
 *  1. Rows that kept their template (`data.templateKey` + `data.templateParams`) are rendered again.
 *  2. Older rows: a known fixed title is swapped for the same title in the other language.
 *  3. Anything else (text a person typed) stays exactly as stored.
 */
export function localizeStoredNotification<T extends { title: string; body: string; data?: unknown }>(row: T, lang: Lang): T {
  const data = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : null;
  if (data && isTemplateKey(data.templateKey)) {
    try {
      const params = data.templateParams && typeof data.templateParams === "object" ? (data.templateParams as TemplateParams) : {};
      const out = renderTemplate({ key: data.templateKey, params }, lang);
      if (out.title) return { ...row, title: out.title, body: out.body || row.body };
    } catch {
      /* fall through to the stored text */
    }
  }
  const maps = fixedTitleMaps();
  const title = row.title.trim();
  const other = lang === "ur" ? maps.en.get(title) : maps.ur.get(title);
  return other ? { ...row, title: other } : row;
}

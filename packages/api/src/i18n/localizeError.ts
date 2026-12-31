/**
 * @file src/i18n/localizeError.ts
 * @description Error messages in the caller's language.
 *
 * Every error leaves the API as `{ success:false, message, error:{ code, details? } }`.
 * `error.code` never changes (clients branch on it). When the request is in Urdu
 * (`Accept-Language: ur`, or the signed-in user's saved language), `message` — and the
 * per-field validation messages in `details` — are replaced by Urdu text:
 *
 *   1. the exact English message (errorMessages.ur.ts),
 *   2. a pattern for messages with numbers / names in them (below),
 *   3. the Urdu text of the error code,
 *   4. a plain sentence for the HTTP status.
 *
 * English requests are left exactly as they were.
 */

import { URDU_ERROR_MESSAGES } from "./errorMessages.ur";
import { formatAmount, formatDate, formatDateTime, formatWeekday } from "./format";
import type { Lang } from "./lang";

type Details = unknown;
type CodeText = string | ((details: any) => string | undefined);

const num = (v: string) => v.replace(/^Rs\.?\s*/i, "");
/** "Rs. 4,500" inside an English message → "4,500 روپے". */
const rs = (v: string) => formatAmount(Number(num(v).replace(/,/g, "")), "ur");

function waitText(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} سیکنڈ`;
  return `${Math.ceil(seconds / 60)} منٹ`;
}
const retryOf = (d: any): number | undefined => {
  const n = Number(d?.retryAfterSeconds);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const ORDER_STATUS: Record<string, string> = { placed: "موصول", preparing: "تیار ہو رہا", ready: "تیار", collected: "وصول", cancelled: "منسوخ" };
const COPY_STATUS: Record<string, string> = { "on loan": "جاری شدہ", lost: "گم شدہ", damaged: "خراب", "on hold": "محفوظ", withdrawn: "واپس لی گئی", available: "دستیاب", reserved: "محفوظ" };
const TERM_UR: Record<string, string> = { First: "پہلی ٹرم", Second: "دوسری ٹرم", Third: "تیسری ٹرم", Final: "فائنل ٹرم" };

/** A Latin name or time kept in reading order inside the Urdu sentence (LRI … PDI, invisible). */
const ltr = (v: string) => `\u2066${v}\u2069`;
const dayUr = (name: string) => formatWeekday(name, "ur");
/** "Class 5-A Mathematics (Ayesha Khan)" stays as the school wrote it; "entry #2" of the same request is said in Urdu. */
const clashLabel = (label: string) => {
  const m = label.match(/^entry #(\d+)$/);
  return m ? `اسی فہرست کے اندراج ${m[1]}` : ltr(label);
};

/** Messages that carry numbers, names or dates. Checked in order; the first match wins. */
const PATTERNS: Array<[RegExp, (m: RegExpMatchArray, details: Details) => string]> = [
  [
    /^These dates overlap the holiday "(.+)" \(/,
    (m, d: any) => {
      const h = d?.holiday;
      const when = h?.startDate ? (h.startDate === h.endDate ? formatDate(h.startDate, "ur") : `${formatDate(h.startDate, "ur")} سے ${formatDate(h.endDate, "ur")}`) : "";
      return `یہ تاریخیں چھٹی ”${h?.name ?? m[1]}“${when ? ` (${when})` : ""} سے ٹکرا رہی ہیں۔ دوسری تاریخیں چنیں یا اُس چھٹی کو بدل دیں۔`;
    },
  ],
  [/^A holiday can be at most (\d+) days long/, (m) => `ایک چھٹی زیادہ سے زیادہ ${m[1]} دن کی ہو سکتی ہے۔`],
  [/^A school can keep at most (\d+) holidays/, (m) => `ایک اسکول زیادہ سے زیادہ ${m[1]} چھٹیاں رکھ سکتا ہے؛ پہلے پرانی چھٹیاں حذف کریں۔`],
  [/^Access denied for role:/, () => "آپ کو یہ کام کرنے کی اجازت نہیں۔"],
  [/^Permission denied: requires/, () => "آپ کو یہ کام کرنے کی اجازت نہیں۔"],
  [/^Upload error:/, () => "فائل اپ لوڈ نہیں ہو سکی۔ براہِ کرم دوبارہ کوشش کریں۔"],
  [/^Invalid date\b/, () => "تاریخ درست نہیں۔"],
  [/^Invalid month\b/, () => "مہینہ درست نہیں۔"],
  [/^Invalid time\b/, () => "وقت درست نہیں۔"],
  [/^Endpoint not found:/, () => "یہ سہولت موجود نہیں۔"],
  [/^A record with this .+ already exists$/, () => "یہ ریکارڈ پہلے سے موجود ہے۔"],
  [/^You can have at most (\d+) open requests/, (m) => `آپ کی زیادہ سے زیادہ ${m[1]} درخواستیں زیرِ التوا رہ سکتی ہیں۔`],
  [/^Too many failed attempts\. Please try again in (\d+) minute/, (m, d) => `بہت زیادہ غلط کوششیں۔ براہِ کرم ${retryOf(d) ? waitText(retryOf(d)!) : `${m[1]} منٹ`} بعد دوبارہ کوشش کریں، یا ”پاس ورڈ بھول گئے“ استعمال کریں۔`],
  [/^Please wait (\d+) seconds before requesting a new code/, (m) => `نیا کوڈ ${waitText(Number(m[1]))} بعد منگوائیں۔`],
  [/^Your account has been deactivated/, () => "آپ کا اکاؤنٹ بند کر دیا گیا ہے۔ براہِ کرم اپنے ادارے یا منتظم سے رابطہ کریں۔"],
  [/^Orders open (\d+) days ahead/, (m) => `آرڈر زیادہ سے زیادہ ${m[1]} دن پہلے دیے جا سکتے ہیں۔`],
  [/^Today's orders closed at (\S+)/, (m) => `آج کے آرڈر ${m[1]} پر بند ہو گئے۔`],
  [/^(.+) is sold out$/, (m) => `${m[1]} ختم ہو چکا ہے۔`],
  [/^Only (\d+) (.+) left$/, (m) => `صرف ${m[1]} ${m[2]} باقی ہیں۔`],
  [/^Daily limit (Rs\.? ?[\d,.]+) reached \((Rs\.? ?[\d,.]+) already ordered/, (m) => `روزانہ کی حد ${rs(m[1])} پوری ہو گئی (اس دن کے لیے ${rs(m[2])} کا آرڈر پہلے ہی ہو چکا ہے)۔`],
  [/^Not enough balance \((Rs\.? ?[\d,.]+)\) for this order \((Rs\.? ?[\d,.]+)\)/, (m) => `اس آرڈر (${rs(m[2])}) کے لیے بیلنس (${rs(m[1])}) کافی نہیں۔ براہِ کرم رقم جمع کروائیں۔`],
  [/^Order (\S+) is cancelled$/, (m) => `آرڈر ${m[1]} منسوخ ہو چکا ہے۔`],
  [/^Order (\S+) is already (\w+)$/, (m) => `آرڈر ${m[1]} پہلے ہی ${ORDER_STATUS[m[2]] ?? m[2]} ہے۔`],
  [/^This student already has a (.+) record for (.+)$/, (m) => `اس طالب علم کا ${m[2]} کا ${m[1]} ریکارڈ پہلے سے موجود ہے۔`],
  [/^Payable amount cannot drop below what is already paid \((Rs\.? ?[\d,.]+)\)/, (m) => `قابلِ ادائیگی رقم ادا شدہ رقم (${rs(m[1])}) سے کم نہیں ہو سکتی۔`],
  [/^Instalments must add up to the balance (Rs\.? ?[\d,.]+) \(got (Rs\.? ?[\d,.]+)\)/, (m) => `قسطوں کا مجموعہ باقی رقم ${rs(m[1])} کے برابر ہونا چاہیے (موجودہ مجموعہ ${rs(m[2])})۔`],
  [/^Amount exceeds the balance \((Rs\.? ?[\d,.]+)\)/, (m) => `رقم باقی واجبات (${rs(m[1])}) سے زیادہ ہے۔`],
  [/^Write the period like (\S+)$/, (m) => `مدت اس طرح لکھیں: ${m[1]}`],
  [/^This fee head already has (\d+) fee bills$/, (m) => `اس فیس کے ${m[1]} بل پہلے سے بنے ہوئے ہیں۔`],
  [/^Marks cannot exceed ([\d.]+)/, (m) => `نمبر ${m[1]} سے زیادہ نہیں ہو سکتے۔`],
  [/^Could not read the CSV file/, () => "CSV فائل پڑھی نہیں جا سکی۔ فائل چیک کر کے دوبارہ کوشش کریں۔"],
  [/^Too many rows \((\d+)\)\. Import at most ([\d,]+) rows/, (m) => `قطاریں بہت زیادہ ہیں (${m[1]})۔ ایک وقت میں زیادہ سے زیادہ ${m[2]} قطاریں امپورٹ کریں۔`],
  [/^Accession number or barcode already used \((.+)\)$/, (m) => `ایکسیشن نمبر یا بارکوڈ پہلے سے استعمال ہو چکا ہے (${m[1]})۔`],
  [/^This copy is not available \((.+)\)$/, (m) => `یہ کاپی دستیاب نہیں (${COPY_STATUS[m[1]] ?? m[1]})۔`],
  [/^Loan limit reached \((\d+)\/(\d+) books\)/, (m) => `کتابوں کی حد پوری ہو گئی (${m[2]} میں سے ${m[1]})۔`],
  [/^Renewal limit reached \((\d+)\)/, (m) => `مدت بڑھانے کی حد پوری ہو گئی (${m[1]})۔`],
  [/^A live class can last at most (\d+) minutes/, (m) => `آن لائن کلاس زیادہ سے زیادہ ${m[1]} منٹ کی ہو سکتی ہے۔`],
  [/^You already have a live class at that time \("(.*)",/, (m) => `اس وقت آپ کی ایک آن لائن کلاس پہلے سے ہے ("${m[1]}")۔`],
  [/^This section already has a live class at that time \("(.*)",/, (m) => `اس وقت اس سیکشن کی ایک آن لائن کلاس پہلے سے ہے ("${m[1]}")۔`],
  [/^You can join from /, (_m, d: any) => (d?.opensAt ? `آپ ${formatDateTime(d.opensAt, "ur")} سے شامل ہو سکیں گے۔` : "ابھی شامل ہونے کا وقت نہیں ہوا۔")],
  [/^Overlaps an existing slot/, () => "یہ وقت پہلے سے موجود ایک وقت سے ٹکراتا ہے۔"],
  // Timetable clashes (the lines under a 409 TIMETABLE_CLASH, and the dry-run check).
  [/^(\w+day) period (\d+) is already taken for this section by (.+)$/, (m) => `${dayUr(m[1])} کا پیریڈ ${m[2]} اس سیکشن میں پہلے سے ${clashLabel(m[3])} کے پاس ہے۔`],
  [/^Teacher already has (.+) on (\w+day) (\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/, (m) => `استاد ${dayUr(m[2])} کو ${ltr(`${m[3]}–${m[4]}`)} پر پہلے سے ${clashLabel(m[1])} پڑھا رہے ہیں۔`],
  [/^Room (.+) is booked for (.+) on (\w+day) (\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/, (m) => `کمرہ ${ltr(m[1])} ${dayUr(m[3])} کو ${ltr(`${m[4]}–${m[5]}`)} پر ${clashLabel(m[2])} کے لیے مصروف ہے۔`],
  [/^(.+) double-booked on (\w+day) (\d{1,2}:\d{2})$/, (m) => `${m[1].startsWith("Room ") ? `کمرہ ${ltr(m[1].slice(5))}` : ltr(m[1])} ${dayUr(m[2])} کو ${ltr(m[3])} پر دو جگہ درج ہے۔`],
  [/^(.+) has overlapping periods on (\w+day)$/, (m) => `${ltr(m[1])} کے ${dayUr(m[2])} کے پیریڈ ایک دوسرے سے ٹکرا رہے ہیں۔`],
  [/^Grade bands '(.+)' and '(.+)' leave a gap$/, (m) => `گریڈ ${ltr(m[1])} اور ${ltr(m[2])} کے درمیان خلا ہے: ان نمبروں کو کوئی گریڈ نہیں ملے گا۔ حدیں ملا دیں۔`],
  [/^Duplicate grade '(.+)'$/, (m) => `گریڈ ${ltr(m[1])} دو بار لکھا ہے۔`],
  [/^Grade bands '(.+)' and '(.+)' overlap$/, (m) => `گریڈ ${ltr(m[1])} اور ${ltr(m[2])} کی حدیں ایک دوسرے پر چڑھ رہی ہیں۔`],
  [/^Teacher is not active$/, () => "یہ استاد فعال نہیں۔"],
  [/^Teacher is not assigned to this subject for this section/, () => "یہ استاد اس سیکشن میں اس مضمون کے لیے مقرر نہیں (مضمون مقرر کریں تاکہ استاد ہوم ورک اور نمبر درج کر سکے)۔"],
  [/^A message can go to at most (\d+) people at once \((\d+) selected\)/, (m) => `ایک پیغام ایک وقت میں زیادہ سے زیادہ ${m[1]} افراد کو بھیجا جا سکتا ہے (${m[2]} منتخب)۔ بڑے گروپ کے لیے اطلاع استعمال کریں۔`],
  [/^Meetings can be cancelled until (\d+) hours before/, (m) => `ملاقات ${m[1]} گھنٹے پہلے تک منسوخ کی جا سکتی ہے۔ براہِ کرم اسکول سے رابطہ کریں۔`],
  [/^Meetings can be changed until (\d+) hours before/, (m) => `ملاقات کا وقت ${m[1]} گھنٹے پہلے تک تبدیل کیا جا سکتا ہے۔`],
  [/^No exams found for (.+), (First|Second|Third|Final) term (\S+)\./, (m) => `${m[1]} کے لیے ${TERM_UR[m[2]]} ${m[3]} کا کوئی امتحان نہیں ملا۔ پہلے امتحانات پر ٹرم مقرر کریں۔`],
  [/^Your plan allows (\d+) active teachers/, (m) => `آپ کے پلان میں زیادہ سے زیادہ ${m[1]} فعال اساتذہ کی گنجائش ہے۔ براہِ کرم سبسکرپشن اپ گریڈ کریں۔`],
  [/^Your plan allows (\d+) active students/, (m) => `آپ کے پلان میں زیادہ سے زیادہ ${m[1]} فعال طلبہ کی گنجائش ہے۔ براہِ کرم سبسکرپشن اپ گریڈ کریں۔`],
  [/^(?:Plan )?[Ll]imit reached: .* (\d+) (.+) \(currently (\d+)\)/, (m) => `حد پوری ہو گئی: زیادہ سے زیادہ ${m[1]} کی اجازت ہے (اس وقت ${m[3]})۔ مزید کے لیے سبسکرپشن اپ گریڈ کریں۔`],
  [/^A parent account with this phone\/CNIC already exists \((.+)\)/, (m) => `اس فون / شناختی کارڈ کے ساتھ سرپرست کا اکاؤنٹ پہلے سے موجود ہے (${m[1]})۔ اس کی بجائے اسے طالب علم سے منسلک کریں۔`],
  [/^This .+ reference was already recorded/, () => "یہ ادائیگی کا حوالہ نمبر پہلے ہی درج ہو چکا ہے۔"],
  [/^You cannot grant permissions you do not have: (.+)$/, (m) => `آپ وہ اجازتیں نہیں دے سکتے جو آپ کے پاس نہیں: ${m[1]}`],
  [/^School code (.+) is already taken$/, (m) => `اسکول کوڈ ${m[1]} پہلے سے استعمال ہو رہا ہے۔`],
  [/^No active .+ plan$/, () => "کوئی فعال پلان موجود نہیں۔"],
  [/^The school is above the limits of (.+?):/, (m) => `اسکول ${m[1]} پلان کی حدود سے زیادہ ہے۔`],
  [/^This vehicle is full \((\d+) seats\)/, (m) => `یہ گاڑی بھر چکی ہے (${m[1]} نشستیں)۔`],
  [/^No .+ provided \(multipart field/, () => "کوئی فائل منتخب نہیں کی گئی۔"],
  [/^Invalid \w+$/, () => "درج کی گئی معلومات درست نہیں۔"],
];

/** Urdu text per error code (used when the exact message is not listed). */
const CODE_UR: Record<string, CodeText> = {
  // generic
  BAD_REQUEST: "درخواست درست نہیں۔",
  UNAUTHORIZED: "براہِ کرم لاگ اِن کریں۔",
  FORBIDDEN: "آپ کو یہ کام کرنے کی اجازت نہیں۔",
  NOT_FOUND: "مطلوبہ ریکارڈ موجود نہیں۔",
  CONFLICT: "یہ کام اس وقت نہیں ہو سکتا۔ براہِ کرم صفحہ تازہ کر کے دوبارہ کوشش کریں۔",
  UNPROCESSABLE: "یہ درخواست مکمل نہیں ہو سکی۔",
  INTERNAL_ERROR: "کچھ غلط ہو گیا۔ براہِ کرم دوبارہ کوشش کریں۔",
  ERROR: "درخواست مکمل نہیں ہو سکی۔",
  ENDPOINT_NOT_FOUND: "یہ سہولت موجود نہیں۔",
  VALIDATION_ERROR: "براہِ کرم نشان زدہ خانے درست کریں۔",
  INVALID_QUERY: "براہِ کرم نشان زدہ خانے درست کریں۔",
  INVALID_PARAMS: "براہِ کرم نشان زدہ خانے درست کریں۔",
  INVALID_DATA: "درج کی گئی معلومات درست نہیں۔",
  INVALID_JSON: "درخواست درست نہیں۔ براہِ کرم دوبارہ کوشش کریں۔",
  INVALID_ID: "آئی ڈی کی شکل درست نہیں۔",
  VALUE_TOO_LONG: "ایک خانے میں درج متن بہت لمبا ہے۔",
  DUPLICATE: "یہ ریکارڈ پہلے سے موجود ہے۔",
  RELATION_CONFLICT: "یہ کام متعلقہ ریکارڈ سے متصادم ہے۔",
  DATABASE_ERROR: "سسٹم میں خرابی پیش آئی۔ براہِ کرم دوبارہ کوشش کریں۔",
  DATABASE_UNAVAILABLE: "سسٹم اس وقت دستیاب نہیں۔ براہِ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔",
  PAYLOAD_TOO_LARGE: "بھیجی گئی فائل یا معلومات بہت زیادہ ہیں۔",
  UPLOAD_ERROR: "فائل اپ لوڈ نہیں ہو سکی۔ براہِ کرم دوبارہ کوشش کریں۔",
  UPLOAD_MALFORMED: "فائل اپ لوڈ نہیں ہو سکی۔ براہِ کرم دوبارہ کوشش کریں۔",
  INVALID_FILE_TYPE: "اس قسم کی فائل کی اجازت نہیں۔",
  // rate limits
  RATE_LIMITED: "اس وقت بہت زیادہ درخواستیں ہیں۔ براہِ کرم تھوڑا انتظار کر کے دوبارہ کوشش کریں۔",
  TOO_MANY_REQUESTS: "اس وقت بہت زیادہ درخواستیں ہیں۔ براہِ کرم تھوڑا انتظار کر کے دوبارہ کوشش کریں۔",
  LOGIN_RATE_LIMITED: "لاگ اِن کی بہت زیادہ کوششیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  AUTH_RATE_LIMITED: "لاگ اِن کی بہت زیادہ کوششیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  OTP_RATE_LIMITED: "کوڈ کی بہت زیادہ درخواستیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  UPLOAD_RATE_LIMITED: "تھوڑے وقت میں بہت زیادہ فائلیں اپ لوڈ ہوئیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  WRITE_RATE_LIMITED: "آپ نے تھوڑے وقت میں بہت زیادہ تبدیلیاں کی ہیں۔ براہِ کرم چند منٹ انتظار کر کے دوبارہ کوشش کریں۔",
  TOO_MANY_ATTEMPTS: (d) => (retryOf(d) ? `بہت زیادہ غلط کوششیں۔ براہِ کرم ${waitText(retryOf(d)!)} بعد دوبارہ کوشش کریں، یا ”پاس ورڈ بھول گئے“ استعمال کریں۔` : "بہت زیادہ غلط کوششیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔"),
  OTP_COOLDOWN: (d) => `نیا کوڈ ${waitText(retryOf(d) ?? 60)} بعد منگوائیں۔`,
  // sign-in, 2FA, codes
  INVALID_CREDENTIALS: "آئی ڈی یا پاس ورڈ درست نہیں۔ پہلی بار آئے ہیں؟ ”پہلی بار لاگ اِن / پاس ورڈ بنائیں“ استعمال کریں۔",
  ACCOUNT_DISABLED: "آپ کا اکاؤنٹ بند کر دیا گیا ہے۔ براہِ کرم اپنے ادارے یا منتظم سے رابطہ کریں۔",
  ACCOUNT_INACTIVE: "اکاؤنٹ فعال نہیں ہے۔",
  AUTH_NO_TOKEN: "براہِ کرم لاگ اِن کریں۔",
  AUTH_REQUIRED: "براہِ کرم لاگ اِن کریں۔",
  AUTH_INVALID_TOKEN: "آپ کا سیشن ختم ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  AUTH_TOKEN_REVOKED: "آپ کا سیشن ختم ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  AUTH_USER_INVALID: "صارف موجود نہیں یا غیر فعال ہے۔",
  AUTH_PASSWORD_CHANGED: "پاس ورڈ تبدیل ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  TOKEN_EXPIRED: "آپ کا سیشن ختم ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  INVALID_TOKEN: "سیشن درست نہیں۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  INVALID_REFRESH_TOKEN: "آپ کا سیشن ختم ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  REFRESH_TOKEN_REUSED: "آپ کا سیشن ختم ہو چکا ہے۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  INVALID_2FA_TOKEN: "تصدیق کا وقت ختم ہو گیا۔ براہِ کرم دوبارہ لاگ اِن کریں۔",
  "2FA_INVALID_CODE": "تصدیقی کوڈ درست نہیں۔",
  OTP_INVALID: "کوڈ غلط ہے یا اس کی مدت ختم ہو گئی ہے۔",
  OTP_ATTEMPTS_EXCEEDED: "بہت زیادہ غلط کوششیں۔ براہِ کرم نیا کوڈ منگوائیں۔",
  RESET_TOKEN_INVALID: "یہ ری سیٹ لنک درست نہیں یا اس کی مدت ختم ہو گئی ہے۔",
  WRONG_PASSWORD: "موجودہ پاس ورڈ درست نہیں۔",
  PASSWORD_REUSED: "نیا پاس ورڈ پچھلے پاس ورڈ سے مختلف ہونا چاہیے۔",
  PASSWORD_SETUP_REQUIRED: "یہ عارضی پاس ورڈ ہے۔ جاری رکھنے کے لیے براہِ کرم اپنا پاس ورڈ بنائیں۔",
  WEAK_PASSWORD: "پاس ورڈ کمزور ہے۔ کم از کم 8 حروف استعمال کریں۔",
  CSRF_CHECK_FAILED: "درخواست درست نہیں۔ براہِ کرم صفحہ دوبارہ لوڈ کریں۔",
  // school account
  TENANT_NOT_FOUND: "آپ کے ادارے کا اکاؤنٹ نہیں ملا۔",
  TENANT_DELETED: "آپ کے ادارے کا اکاؤنٹ Acadivo سے ہٹا دیا گیا ہے۔",
  TENANT_SUSPENDED: "آپ کے ادارے کا اکاؤنٹ معطل ہے۔ براہِ کرم Acadivo سپورٹ سے رابطہ کریں۔",
  TENANT_INACTIVE: "آپ کے ادارے کا اکاؤنٹ غیر فعال ہے۔ براہِ کرم Acadivo سپورٹ سے رابطہ کریں۔",
  TENANT_PENDING: "آپ کے ادارے کا اکاؤنٹ ابھی فعال ہونے کا منتظر ہے۔",
  // permissions and plan
  RBAC_FORBIDDEN: "آپ کو یہ کام کرنے کی اجازت نہیں۔",
  SA_PERMISSION_DENIED: "آپ کو یہ کام کرنے کی اجازت نہیں۔",
  NOT_OWNER: "آپ کو یہ دیکھنے یا تبدیل کرنے کی اجازت نہیں۔",
  NOT_ASSIGNED: "یہ آپ کی تفویض شدہ کلاس نہیں۔",
  DUTY_REQUIRED: "اس کام کے لیے متعلقہ ذمہ داری درکار ہے۔",
  FEATURE_NOT_IN_PLAN: "اس سہولت کے لیے Acadivo کا بامعاوضہ پلان درکار ہے۔",
  PLAN_LIMIT_REACHED: "آپ کے پلان کی حد پوری ہو گئی ہے۔ براہِ کرم سبسکرپشن اپ گریڈ کریں۔",
  AI_QUOTA_EXCEEDED: "اے آئی کی حد پوری ہو گئی ہے۔",
  AI_PROVIDER_UNAVAILABLE: "اے آئی اسسٹنٹ عارضی طور پر دستیاب نہیں۔ براہِ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔",
  AI_CONTENT_BLOCKED: "اے آئی اسسٹنٹ اس میں مدد نہیں کر سکتا۔",
  STUDENT_AI_NOT_SUBSCRIBED: "اس کے لیے اسٹوڈنٹ اے آئی پلان درکار ہے۔",
  // payments, fees
  PAYMENT_EXPIRED: "اس ادائیگی کا وقت ختم ہو گیا ہے۔ براہِ کرم ادائیگی دوبارہ شروع کریں۔",
  PAYMENT_NOT_PENDING: "اس ادائیگی کی اب تصدیق نہیں ہو سکتی۔ براہِ کرم ادائیگی دوبارہ شروع کریں۔",
  GATEWAY_NOT_CONFIGURED: "آن لائن ادائیگی ابھی فعال نہیں۔",
  OVERPAYMENT: "رقم باقی واجبات سے زیادہ ہے۔",
  NOTHING_DUE: "کوئی رقم واجب الادا نہیں۔",
  FEE_RECORD_EXISTS: "اس طالب علم کا یہ فیس ریکارڈ پہلے سے موجود ہے۔",
  CASHIER_PHONE_EXISTS: "یہ موبائل نمبر پہلے ہی کسی دوسرے کیشیئر کا ہے۔ سائن اِن کوڈ کے لیے ہر کیشیئر کا اپنا نمبر چاہیے۔",
  TOPUP_SPENT: "یہ رقم واپس نہیں لی جا سکتی: بچہ اس میں سے خرچ کر چکا ہے۔",
  DUPLICATE_PAYMENT_REFERENCE: "یہ ادائیگی کا حوالہ نمبر پہلے ہی درج ہو چکا ہے۔",
  // live classes and meetings
  LIVE_CLASS_NOT_OPEN: (d) => (d?.opensAt ? `آپ ${formatDateTime(d.opensAt, "ur")} سے شامل ہو سکیں گے۔` : "یہ آن لائن کلاس ابھی شروع نہیں ہوئی۔"),
  PTM_NOT_OPEN: (d) => (d?.opensAt ? `آپ ${formatDateTime(d.opensAt, "ur")} سے شامل ہو سکیں گے۔` : "ملاقات ابھی شروع نہیں ہوئی۔"),
  LIVE_CLASS_CONFLICT: "اس وقت ایک آن لائن کلاس پہلے سے موجود ہے۔",
  PTM_SLOT_CONFLICT: "یہ وقت پہلے سے موجود ایک وقت سے ٹکراتا ہے۔",
  PTM_CUTOFF_PASSED: "اب اس ملاقات کو تبدیل یا منسوخ کرنے کا وقت گزر چکا ہے۔ براہِ کرم اسکول سے رابطہ کریں۔",
  TIMETABLE_CLASH: "ٹائم ٹیبل میں ٹکراؤ ملا۔",
  // canteen, library, transport
  ORDERING_CLOSED: "اس وقت آرڈر نہیں دیا جا سکتا۔",
  OUT_OF_STOCK: "یہ آئٹم ختم ہو چکا ہے۔",
  DAILY_LIMIT_EXCEEDED: "روزانہ کی حد پوری ہو گئی ہے۔",
  INSUFFICIENT_BALANCE: "بیلنس کافی نہیں۔ براہِ کرم رقم جمع کروائیں۔",
  INVALID_TRANSITION: "آرڈر کی حیثیت پہلے ہی تبدیل ہو چکی ہے۔",
  LOAN_LIMIT_REACHED: "کتابوں کی حد پوری ہو گئی ہے۔",
  RENEW_LIMIT_REACHED: "مدت بڑھانے کی حد پوری ہو گئی ہے۔",
  COPY_NOT_AVAILABLE: "یہ کاپی دستیاب نہیں۔",
  VEHICLE_FULL: "یہ گاڑی بھر چکی ہے۔",
  NO_ROUTE: "آپ کی گاڑی کا کوئی روٹ مقرر نہیں۔ اسکول آفس سے رابطہ کریں۔",
  // import
  IMPORT_BAD_FILE: "فائل پڑھی نہیں جا سکی۔ اسے ‎.xlsx یا ‎.csv کے طور پر محفوظ کر کے دوبارہ کوشش کریں۔",
  IMPORT_TOO_LARGE: "فائل بہت بڑی ہے۔ ایک وقت میں زیادہ سے زیادہ 1,000 قطاریں امپورٹ کریں، یا فائل کو دوبارہ ‎.xlsx یا ‎.csv کے طور پر محفوظ کریں۔",
};

/** Plain Urdu sentence for an HTTP status (last resort). */
function byStatus(status: number): string {
  if (status === 400 || status === 422) return "درخواست درست نہیں۔ براہِ کرم درج کی گئی معلومات چیک کریں۔";
  if (status === 401) return "براہِ کرم لاگ اِن کریں۔";
  if (status === 402) return "اس سہولت کے لیے Acadivo کا بامعاوضہ پلان درکار ہے۔";
  if (status === 403) return "آپ کو یہ کام کرنے کی اجازت نہیں۔";
  if (status === 404) return "مطلوبہ ریکارڈ موجود نہیں۔";
  if (status === 409) return "یہ کام اس وقت نہیں ہو سکتا۔ براہِ کرم صفحہ تازہ کر کے دوبارہ کوشش کریں۔";
  if (status === 413) return "فائل یا معلومات بہت زیادہ ہیں۔";
  if (status === 429) return "اس وقت بہت زیادہ درخواستیں ہیں۔ براہِ کرم تھوڑا انتظار کر کے دوبارہ کوشش کریں۔";
  if (status >= 500) return "کچھ غلط ہو گیا۔ براہِ کرم دوبارہ کوشش کریں۔";
  return "درخواست مکمل نہیں ہو سکی۔";
}

/** The Urdu text of one English API message, or undefined when nothing specific is known. */
export function urduForMessage(message: string, details?: Details): string | undefined {
  const exact = URDU_ERROR_MESSAGES[message] ?? URDU_ERROR_MESSAGES[message.replace(/\.$/, "")];
  if (exact) return exact;
  for (const [re, fn] of PATTERNS) {
    const m = message.match(re);
    if (m) return fn(m, details);
  }
  return undefined;
}

function urduForCode(code: string, details: Details): string | undefined {
  const entry = CODE_UR[code];
  if (!entry) return undefined;
  return typeof entry === "function" ? entry(details) : entry;
}

/** The message to send for an error, in the caller's language. */
export function localizeErrorMessage(input: { message: string; code: string; status: number; details?: Details }, lang: Lang): string {
  if (lang !== "ur") return input.message;
  const message = typeof input.message === "string" ? input.message : "";
  // A message that is already Urdu (a few modules write their own) stays as it is. A quoted name
  // inside an English sentence ('overlap the holiday "عید الفطر"') does not make it Urdu.
  if (/[\u0600-\u06FF]/.test(message.replace(/"[^"]*"/g, ""))) return message;
  return urduForMessage(message, input.details) ?? urduForCode(input.code, input.details) ?? byStatus(input.status);
}

// ── Field-level validation messages (Zod / Joi / express-validator) ──

const FIELD_RULES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Required$/i, () => "یہ خانہ ضروری ہے۔"],
  [/^String must contain at least 1 character/i, () => "یہ خانہ ضروری ہے۔"],
  [/^String must contain at least (\d+) character/i, (m) => `کم از کم ${m[1]} حروف درج کریں۔`],
  [/^String must contain over (\d+) character/i, (m) => `${m[1]} سے زیادہ حروف درج کریں۔`],
  [/^String must contain at most (\d+) character/i, (m) => `زیادہ سے زیادہ ${m[1]} حروف استعمال کریں۔`],
  [/^String must contain under (\d+) character/i, (m) => `${m[1]} سے کم حروف استعمال کریں۔`],
  [/^String must contain exactly (\d+) character/i, (m) => `ٹھیک ${m[1]} حروف درج کریں۔`],
  [/^Array must contain at least 1 element/i, () => "کم از کم ایک انتخاب کریں۔"],
  [/^Array must contain at least (\d+) element/i, (m) => `کم از کم ${m[1]} انتخاب کریں۔`],
  [/^Array must contain at most (\d+) element/i, (m) => `زیادہ سے زیادہ ${m[1]} انتخاب کریں۔`],
  [/^Invalid email/i, () => "درست ای میل ایڈریس درج کریں۔"],
  [/^(Invalid (mobile |phone )(number)?|Enter a valid (Pakistani )?(mobile|phone))/i, () => "درست فون نمبر درج کریں، مثلاً 0300-1234567۔"],
  [/^Invalid (date|datetime)/i, () => "درست تاریخ منتخب کریں۔"],
  [/^Invalid time/i, () => "درست وقت درج کریں۔"],
  [/^Invalid uuid/i, () => "براہِ کرم ایک انتخاب کریں۔"],
  [/^Invalid url/i, () => "https:// سے شروع ہونے والا مکمل لنک درج کریں۔"],
  [/^Expected number, received nan/i, () => "عدد درج کریں۔"],
  [/^Expected (number|integer), received/i, () => "عدد درج کریں۔"],
  [/^Expected boolean, received/i, () => "ہاں یا نہیں منتخب کریں۔"],
  [/^Expected (string|date), received/i, () => "درست معلومات درج کریں۔"],
  [/^Expected array, received/i, () => "فہرست درکار ہے۔"],
  [/^Number must be greater than or equal to (-?[\d.]+)/i, (m) => `${m[1]} یا اس سے زیادہ درج کریں۔`],
  [/^Number must be greater than (-?[\d.]+)/i, (m) => `${m[1]} سے زیادہ درج کریں۔`],
  [/^Number must be less than or equal to (-?[\d.]+)/i, (m) => `${m[1]} یا اس سے کم درج کریں۔`],
  [/^Number must be less than (-?[\d.]+)/i, (m) => `${m[1]} سے کم درج کریں۔`],
  [/^Number must be a multiple of/i, () => "درست عدد درج کریں۔"],
  [/^Only letters, spaces/i, () => "صرف حروف اور خالی جگہ استعمال کریں۔"],
  [/^A driver with this phone number already exists \((.+)\)/, (m) => `اس فون نمبر کا ڈرائیور پہلے سے موجود ہے (${m[1]})۔`],
  [/^Invalid CNIC/i, () => "شناختی کارڈ نمبر 12345-1234567-1 کی طرح درج کریں۔"],
  [/^Invalid enum value/i, () => "براہِ کرم دیے گئے انتخاب میں سے ایک چنیں۔"],
  [/^Invalid literal value/i, () => "براہِ کرم دیے گئے انتخاب میں سے ایک چنیں۔"],
  [/^Unrecognized key/i, () => "غیر متعلقہ معلومات بھیجی گئی ہیں۔"],
  [/^Password must/i, () => "پاس ورڈ کم از کم 8 حروف کا ہو اور اس میں حروف اور ہندسے دونوں شامل ہوں۔"],
  [/^Invalid input/i, () => "درج کی گئی معلومات درست نہیں۔"],
  [/^Invalid$/i, () => "درج کی گئی معلومات درست نہیں۔"],
  [/^Invalid value$/i, () => "درج کی گئی معلومات درست نہیں۔"],
];

/** One field message in Urdu (unknown text is kept as sent). */
export function localizeFieldMessage(message: string): string {
  if (typeof message !== "string" || /[\u0600-\u06FF]/.test(message)) return message;
  const exact = URDU_ERROR_MESSAGES[message];
  if (exact) return exact;
  for (const [re, fn] of FIELD_RULES) {
    const m = message.match(re);
    if (m) return fn(m);
  }
  return urduForMessage(message) ?? message;
}

/** "TEACHER_BUSY: Teacher already has …" (or the bare sentence) with the sentence in Urdu. */
export function localizeClashLine(line: string, lang: Lang = "ur"): string {
  if (lang !== "ur" || typeof line !== "string") return line;
  const m = line.match(/^([A-Z_]+): (.*)$/s);
  const text = m ? m[2] : line;
  const ur = urduForMessage(text);
  return ur ? (m ? `${m[1]}: ${ur}` : ur) : line;
}

const FIELD_DETAIL_CODES = new Set(["VALIDATION_ERROR", "INVALID_QUERY", "INVALID_PARAMS"]);

/** Validation `details` ({ field: [messages] } or [{ path, msg }]) with Urdu messages. */
export function localizeDetails(code: string, details: unknown, lang: Lang): unknown {
  if (lang === "ur" && code === "TIMETABLE_CLASH" && details && typeof details === "object" && !Array.isArray(details)) {
    // { "entries.0": ["TEACHER_BUSY: Teacher already has …"] }: the type stays (clients branch on it), the sentence is Urdu.
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(details as Record<string, unknown>)) out[k] = Array.isArray(v) ? v.map((x) => (typeof x === "string" ? localizeClashLine(x) : x)) : v;
    return out;
  }
  if (lang !== "ur" || !details || !FIELD_DETAIL_CODES.has(code)) return details;
  if (Array.isArray(details)) {
    return details.map((d) => {
      if (!d || typeof d !== "object") return d;
      const o = { ...(d as Record<string, unknown>) };
      if (typeof o.msg === "string") o.msg = localizeFieldMessage(o.msg);
      if (typeof o.message === "string") o.message = localizeFieldMessage(o.message);
      return o;
    });
  }
  if (typeof details === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(details as Record<string, unknown>)) {
      out[k] = Array.isArray(v) ? v.map((x) => (typeof x === "string" ? localizeFieldMessage(x) : x)) : typeof v === "string" ? localizeFieldMessage(v) : v;
    }
    return out;
  }
  return details;
}

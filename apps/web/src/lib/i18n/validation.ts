/**
 * The API sends validation messages in plain (Zod / express) English. Turn the common ones
 * into short, friendly text in the reader's language; anything unknown is shown as sent.
 */
import type { Locale } from "./core";

type Rule = [RegExp, (m: RegExpMatchArray) => [en: string, ur: string]];

const RULES: Rule[] = [
  [/^(Validation failed|Invalid input)\.?$/i, () => ["Please correct the highlighted fields.", "براہِ کرم نشان زدہ خانے درست کریں۔"]],
  [/^Required$/i, () => ["This field is required.", "یہ خانہ ضروری ہے۔"]],
  [/^String must contain at least 1 character/i, () => ["This field is required.", "یہ خانہ ضروری ہے۔"]],
  [/^String must contain at least (\d+) character/i, (m) => [`Enter at least ${m[1]} characters.`, `کم از کم ${m[1]} حروف درج کریں۔`]],
  [/^String must contain at most (\d+) character/i, (m) => [`Use at most ${m[1]} characters.`, `زیادہ سے زیادہ ${m[1]} حروف استعمال کریں۔`]],
  [/^Invalid email/i, () => ["Enter a valid email address.", "درست ای میل ایڈریس درج کریں۔"]],
  [/^(Invalid (mobile |phone )(number)?|Enter a valid (Pakistani )?(mobile|phone))/i, () => ["Enter a valid phone number, e.g. 0300-1234567.", "درست فون نمبر درج کریں، مثلاً 0300-1234567۔"]],
  [/^Invalid date/i, () => ["Choose a valid date.", "درست تاریخ منتخب کریں۔"]],
  [/^Invalid uuid/i, () => ["Please choose an option.", "براہِ کرم ایک انتخاب کریں۔"]],
  [/^Invalid url/i, () => ["Enter a full link starting with https://", "https:// سے شروع ہونے والا مکمل لنک درج کریں۔"]],
  [/^Use whole rupees/i, () => ["Use whole rupees, without paisa.", "پورے روپے لکھیں، پیسے (اعشاریہ) کے بغیر۔"]],
  [/^Expected integer, received float/i, () => ["Enter a whole number.", "پورا عدد درج کریں۔"]],
  [/^Expected number, received nan/i, () => ["Enter a number.", "عدد درج کریں۔"]],
  [/^Number must be greater than or equal to (-?[\d.]+)/i, (m) => [`Enter ${m[1]} or more.`, `${m[1]} یا اس سے زیادہ درج کریں۔`]],
  [/^Number must be greater than (-?[\d.]+)/i, (m) => [`Enter more than ${m[1]}.`, `${m[1]} سے زیادہ درج کریں۔`]],
  [/^Number must be less than or equal to (-?[\d.]+)/i, (m) => [`Enter ${m[1]} or less.`, `${m[1]} یا اس سے کم درج کریں۔`]],
  [/^Only letters, spaces/i, () => ["Use letters and spaces only.", "صرف حروف اور خالی جگہ استعمال کریں۔"]],
  [/^Invalid CNIC/i, () => ["Enter the CNIC as 12345-1234567-1.", "شناختی کارڈ نمبر 12345-1234567-1 کی طرح درج کریں۔"]],
  [/^endDate must be after (the start date|startDate)/i, () => ["The end date must be after the start date.", "اختتامی تاریخ آغاز کی تاریخ کے بعد ہونی چاہیے۔"]],
  [/^videoUrl is required/i, () => ["Add the video link for a video advertisement.", "ویڈیو اشتہار کے لیے ویڈیو کا لنک لکھیں۔"]],
  [/^You cannot grant permissions you do not have/i, () => ["You can only give or take away permissions that you have yourself.", "آپ صرف وہی اجازتیں دے یا واپس لے سکتے ہیں جو آپ کے اپنے پاس ہیں۔"]],
  [/^No users match these filters/i, () => ["Nobody matches this choice. Change who should get it.", "اس انتخاب میں کوئی نہیں آتا۔ وصول کنندگان بدلیں۔"]],
  [/^Invalid enum value/i, () => ["Please choose one of the options.", "براہِ کرم دیے گئے انتخاب میں سے ایک چنیں۔"]],
  // Sign-in and account messages (shown as sent in English, translated for Urdu readers).
  [/^Your institution account is suspended/i, (m) => [m.input ?? "", "آپ کے ادارے کا اکاؤنٹ معطل ہے۔ براہِ کرم Acadivo سپورٹ سے رابطہ کریں۔"]],
  [/^Your institution account is inactive/i, (m) => [m.input ?? "", "آپ کے ادارے کا اکاؤنٹ غیر فعال ہے۔ براہِ کرم Acadivo سپورٹ سے رابطہ کریں۔"]],
  [/^Your institution account has been removed/i, (m) => [m.input ?? "", "آپ کے ادارے کا اکاؤنٹ Acadivo سے ہٹا دیا گیا ہے۔"]],
  [/^Your institution account is awaiting activation/i, (m) => [m.input ?? "", "آپ کے ادارے کا اکاؤنٹ ابھی فعال ہونے کا منتظر ہے۔"]],
  [/^Your institution account was not found/i, (m) => [m.input ?? "", "آپ کے ادارے کا اکاؤنٹ نہیں ملا۔"]],
  [/^Your account has been deactivated/i, (m) => [m.input ?? "", "آپ کا اکاؤنٹ بند کر دیا گیا ہے۔ براہِ کرم اپنے ادارے یا منتظم سے رابطہ کریں۔"]],
  [/^Invalid or expired code/i, (m) => [m.input ?? "", "کوڈ غلط ہے یا اس کی مدت ختم ہو گئی ہے۔"]],
  [/^Invalid authentication code/i, (m) => [m.input ?? "", "تصدیقی کوڈ درست نہیں۔"]],
  [/^Too many wrong attempts\. Please request a new code/i, (m) => [m.input ?? "", "بہت زیادہ غلط کوششیں۔ براہِ کرم نیا کوڈ منگوائیں۔"]],
  [/^Current password is incorrect/i, (m) => [m.input ?? "", "موجودہ پاس ورڈ درست نہیں۔"]],
  [/^New password must be different/i, (m) => [m.input ?? "", "نیا پاس ورڈ پچھلے پاس ورڈ سے مختلف ہونا چاہیے۔"]],
  [/^This reset link is invalid or has expired/i, (m) => [m.input ?? "", "یہ ری سیٹ لنک درست نہیں یا اس کی مدت ختم ہو گئی ہے۔"]],
  [/^Two-factor session expired/i, (m) => [m.input ?? "", "تصدیق کا وقت ختم ہو گیا۔ براہِ کرم دوبارہ لاگ اِن کریں۔"]],
];

export function friendlyError(message: string | null | undefined, locale: Locale): string | null | undefined {
  if (!message) return message;
  for (const [re, fn] of RULES) {
    const m = message.match(re);
    if (m) {
      const [en, ur] = fn(m);
      return locale === "ur" ? ur : en;
    }
  }
  return message;
}

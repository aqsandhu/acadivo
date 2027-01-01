/**
 * Friendly, bilingual text for API error codes the apps must explain themselves
 * (security review section 8, wave 4). The API writes its messages in English; for these
 * codes the reader gets a short sentence in their own language instead. Unknown codes keep
 * the API's message.
 */
import type { Locale } from "@/lib/i18n/core";

type Text = readonly [en: string | null, ur: string];

/** `null` English text = keep the API's own English message (it carries specifics, e.g. row counts). */
const BY_CODE: Record<string, Text> = {
  PAYMENT_EXPIRED: [
    "This checkout has expired. Please start the payment again.",
    "اس ادائیگی کا وقت ختم ہو گیا ہے۔ براہِ کرم ادائیگی دوبارہ شروع کریں۔",
  ],
  PAYMENT_NOT_PENDING: [
    "This payment can no longer be confirmed. Please start the payment again.",
    "اس ادائیگی کی اب تصدیق نہیں ہو سکتی۔ براہِ کرم ادائیگی دوبارہ شروع کریں۔",
  ],
  STUDENT_NOT_ACTIVE: [
    "The Student AI plan is only for current students.",
    "اسٹوڈنٹ اے آئی پلان صرف موجودہ طلبہ کے لیے ہے۔",
  ],
  CONFIRM_NOT_ALLOWED: [
    "This payment is confirmed by the payment provider, not here.",
    "اس ادائیگی کی تصدیق پیمنٹ کمپنی کرتی ہے، یہاں سے نہیں ہو سکتی۔",
  ],
  IMPORT_TOO_LARGE: [
    null,
    "فائل بہت بڑی ہے۔ ایک وقت میں زیادہ سے زیادہ 1,000 قطاریں امپورٹ کریں، یا فائل کو دوبارہ .xlsx یا .csv کے طور پر محفوظ کریں۔",
  ],
  TIMETABLE_CLASH: [null, "ٹائم ٹیبل میں ٹکراؤ ملا۔"],
  WRITE_RATE_LIMITED: [
    "You have made a lot of changes in a short time. Please wait a few minutes and try again.",
    "آپ نے تھوڑے وقت میں بہت زیادہ تبدیلیاں کی ہیں۔ براہِ کرم چند منٹ انتظار کر کے دوبارہ کوشش کریں۔",
  ],
  UPLOAD_RATE_LIMITED: [
    "Too many uploads in a short time. Please wait a few minutes and try again.",
    "تھوڑے وقت میں بہت زیادہ فائلیں اپ لوڈ ہوئیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  ],
  RATE_LIMITED: [
    "Too many requests right now. Please wait a moment and try again.",
    "اس وقت بہت زیادہ درخواستیں ہیں۔ براہِ کرم تھوڑا انتظار کر کے دوبارہ کوشش کریں۔",
  ],
  LOGIN_RATE_LIMITED: [
    "Too many failed attempts for this account. Please try again in 15 minutes.",
    "اس اکاؤنٹ کے لیے بہت زیادہ ناکام کوششیں ہوئیں۔ براہِ کرم 15 منٹ بعد دوبارہ کوشش کریں۔",
  ],
  AUTH_RATE_LIMITED: [
    "Too many sign-in attempts. Please wait a few minutes and try again.",
    "لاگ ان کی بہت زیادہ کوششیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  ],
  OTP_RATE_LIMITED: [
    "Too many code requests. Please wait a few minutes and try again.",
    "کوڈ کی بہت زیادہ درخواستیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔",
  ],
  // Made by this app when the request never reached the server (no code from the API).
  NETWORK_ERROR: [
    "Could not reach Acadivo. Check your internet connection and try again.",
    "اکاڈیوو تک رسائی نہیں ہو سکی۔ اپنا انٹرنیٹ دیکھیں اور دوبارہ کوشش کریں۔",
  ],
  REQUEST_TIMEOUT: [
    "This is taking too long. Check your internet connection and try again.",
    "اس میں بہت دیر لگ رہی ہے۔ اپنا انٹرنیٹ دیکھیں اور دوبارہ کوشش کریں۔",
  ],
  INVALID_CREDENTIALS: [
    "The ID or password is not correct. First time here? Use “First login / Set password”.",
    "آئی ڈی یا پاس ورڈ درست نہیں۔ پہلی بار آئے ہیں؟ ”پہلی بار لاگ ان / پاس ورڈ بنائیں“ استعمال کریں۔",
  ],
};

/** Seconds the API asks us to wait (details.retryAfterSeconds), if any. */
export function retryAfterSeconds(details: unknown): number | null {
  const n = Number((details as { retryAfterSeconds?: unknown } | null | undefined)?.retryAfterSeconds);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}

/** "45 seconds" / "3 minutes" in the reader's language. */
export function waitText(seconds: number, locale: Locale): string {
  if (seconds < 60) return locale === "ur" ? `${seconds} سیکنڈ` : `${seconds} second${seconds === 1 ? "" : "s"}`;
  const m = Math.ceil(seconds / 60);
  return locale === "ur" ? `${m} منٹ` : `${m} minute${m === 1 ? "" : "s"}`;
}

/** Friendly text for a known error code, or undefined to keep the API's message. */
export function knownErrorMessage(code: string | undefined, details: unknown, locale: Locale): string | undefined {
  if (!code) return undefined;
  if (code === "TOO_MANY_ATTEMPTS" || code === "OTP_COOLDOWN") {
    const s = retryAfterSeconds(details);
    if (code === "OTP_COOLDOWN") {
      return locale === "ur"
        ? `نیا کوڈ ${waitText(s ?? 60, locale)} بعد منگوائیں۔`
        : `Please wait ${waitText(s ?? 60, locale)} before asking for a new code.`;
    }
    return s
      ? locale === "ur"
        ? `بہت زیادہ غلط کوششیں۔ براہِ کرم ${waitText(s, locale)} بعد دوبارہ کوشش کریں، یا ”پاس ورڈ بھول گئے“ استعمال کریں۔`
        : `Too many failed attempts. Please try again in ${waitText(s, locale)}, or use “Forgot password”.`
      : locale === "ur"
        ? "بہت زیادہ غلط کوششیں۔ براہِ کرم چند منٹ بعد دوبارہ کوشش کریں۔"
        : "Too many failed attempts. Please wait a few minutes and try again.";
  }
  const text = BY_CODE[code];
  if (!text) return undefined;
  const s = locale === "ur" ? text[1] : text[0];
  return s ?? undefined;
}

/** The reader's language outside React (the I18nProvider keeps <html lang> in step). */
export function documentLocale(): Locale {
  if (typeof document === "undefined") return "en";
  return document.documentElement.lang === "ur" ? "ur" : "en";
}

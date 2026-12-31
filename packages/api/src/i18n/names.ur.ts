/**
 * @file src/i18n/names.ur.ts
 * @description Everyday Urdu for the names a school types in English and that stand inside an Urdu
 * notification: subjects ("Mathematics" → "ریاضی") and classes ("Class 5-A" → "کلاس 5-A").
 * A name that is not known stays exactly as typed. The screens do the same with
 * apps/web/src/lib/i18n/names.ts; use the same words in both.
 */

const SUBJECTS: Record<string, string> = {
  english: "انگریزی", urdu: "اردو", mathematics: "ریاضی", maths: "ریاضی", math: "ریاضی",
  science: "سائنس", "general science": "جنرل سائنس",
  islamiat: "اسلامیات", islamiyat: "اسلامیات", "islamic studies": "اسلامیات", ethics: "اخلاقیات",
  "pakistan studies": "مطالعہ پاکستان", "pak studies": "مطالعہ پاکستان",
  "social studies": "معاشرتی علوم", history: "تاریخ", geography: "جغرافیہ", civics: "شہریت",
  computer: "کمپیوٹر", "computer science": "کمپیوٹر سائنس", "computer studies": "کمپیوٹر",
  physics: "فزکس", chemistry: "کیمسٹری", biology: "بیالوجی",
  economics: "معاشیات", accounting: "اکاؤنٹنگ", commerce: "کامرس", statistics: "شماریات",
  "general knowledge": "معلوماتِ عامہ", art: "آرٹ", arts: "آرٹ", drawing: "ڈرائنگ",
  "physical education": "جسمانی تعلیم", nazra: "ناظرہ", quran: "قرآن مجید", "holy quran": "قرآن مجید",
  arabic: "عربی", persian: "فارسی", punjabi: "پنجابی", sindhi: "سندھی", pashto: "پشتو",
};

export function subjectUr(name: unknown): string {
  const raw = name == null ? "" : String(name);
  return SUBJECTS[raw.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim()] ?? raw;
}

/** "Class 5", "Class 5-A", "Grade 10 – B", and lists of them; "5-A" and unknown names stay as typed. */
export function classUr(name: unknown): string {
  const raw = name == null ? "" : String(name);
  return raw.replace(/(^|,\s*)(?:class|grade)\s+(?=\d)/gi, "$1کلاس ");
}

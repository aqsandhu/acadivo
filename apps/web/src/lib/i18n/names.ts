/**
 * Display names for things a school types in English: classes ("Class 5"), sections,
 * subjects ("Mathematics"), fee titles ("Monthly tuition — Class 5"), exam names
 * ("First term 2026-2027") and months. In Urdu mode they are shown in Urdu by known
 * patterns; anything not recognised stays exactly as typed.
 *
 * DISPLAY ONLY. Never pass a result to the API, a form value, a search box or a key:
 * the stored name stays what the school typed.
 */
import type { Locale } from "./core";

type Dict = Readonly<Record<string, string>>;

/** Lower case, single spaces, no dots or brackets, "&" as "and": the key used in every dictionary. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[.'’`]/g, "")
    .replace(/[_/]+/g, " ")
    .replace(/\s*[-–—]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Keeps "2026-2027" in reading order inside right-to-left text (see ltrIsolate in format.ts). */
const ltr = (s: string) => `\u2066${s}\u2069`;

/* ------------------------------------------------------------------ months */

const MONTHS: readonly (readonly [string, string, string])[] = [
  ["january", "jan", "جنوری"],
  ["february", "feb", "فروری"],
  ["march", "mar", "مارچ"],
  ["april", "apr", "اپریل"],
  ["may", "may", "مئی"],
  ["june", "jun", "جون"],
  ["july", "jul", "جولائی"],
  ["august", "aug", "اگست"],
  ["september", "sep", "ستمبر"],
  ["october", "oct", "اکتوبر"],
  ["november", "nov", "نومبر"],
  ["december", "dec", "دسمبر"],
];
const MONTH: Dict = Object.fromEntries(MONTHS.flatMap(([long, short, ur]) => [[long, ur], [short, ur], [`${short}t`, ur]]));
const MONTH_RE = "(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)";
// After norm() the hyphen of "2026-2027" is a space.
const YEAR_RE = "((?:19|20)\\d{2}(?:\\s?[-–/ ]\\s?(?:(?:19|20)\\d{2}|\\d{2}))?)";

function year(s: string): string {
  const y = s.trim().replace(/\s*[-–/ ]\s*/, "-");
  return y.includes("-") ? ltr(y) : y;
}

/** "December", "Dec 2026", "December, 2026", "2026-2027" → Urdu; otherwise null. */
function monthOrYear(key: string): string | null {
  let m = new RegExp(`^${MONTH_RE}(?:,? ${YEAR_RE})?$`).exec(key);
  if (m) return [MONTH[m[1]!], m[2] ? year(m[2]) : ""].filter(Boolean).join(" ");
  m = new RegExp(`^${YEAR_RE}$`).exec(key);
  if (m) return year(m[1]!);
  m = new RegExp(`^${MONTH_RE} (?:to|and) ${MONTH_RE}(?: ${YEAR_RE})?$`).exec(key);
  if (m) return [`${MONTH[m[1]!]} تا ${MONTH[m[2]!]}`, m[3] ? year(m[3]) : ""].filter(Boolean).join(" ");
  return null;
}

/* ----------------------------------------------------------------- classes */

const NUMBER_WORDS: Dict = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10", eleventh: "11", twelfth: "12",
};
const ROMAN = "(?:xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)";
const NUM = `(\\d{1,2}|${ROMAN}|${Object.keys(NUMBER_WORDS).join("|")})`;

const CLASS_WORDS: Dict = {
  nursery: "نرسری",
  "pre nursery": "پری نرسری",
  prenursery: "پری نرسری",
  "play group": "پلے گروپ",
  playgroup: "پلے گروپ",
  montessori: "مونٹیسوری",
  kindergarten: "کے جی",
  kg: "کے جی",
  prep: "پریپ",
  "pre school": "پری اسکول",
  preschool: "پری اسکول",
  katchi: "کچی",
  kachi: "کچی",
  pakki: "پکی",
  matric: "میٹرک",
  intermediate: "انٹرمیڈیٹ",
  inter: "انٹر",
  "first year": "فرسٹ ایئر",
  "1st year": "فرسٹ ایئر",
  "second year": "سیکنڈ ایئر",
  "2nd year": "سیکنڈ ایئر",
  "third year": "تھرڈ ایئر",
  "3rd year": "تھرڈ ایئر",
  "fourth year": "فورتھ ایئر",
  "4th year": "فورتھ ایئر",
  "o level": "او لیول",
  "o levels": "او لیول",
  "a level": "اے لیول",
  "a levels": "اے لیول",
  hifz: "حفظ",
  nazra: "ناظرہ",
};

const SECTION_WORDS: Dict = {
  "pre medical": "پری میڈیکل",
  "pre engineering": "پری انجینئرنگ",
  medical: "میڈیکل",
  engineering: "انجینئرنگ",
  science: "سائنس",
  arts: "آرٹس",
  humanities: "آرٹس",
  commerce: "کامرس",
  computer: "کمپیوٹر",
  "computer science": "کمپیوٹر سائنس",
  ics: "آئی سی ایس",
  fsc: "ایف ایس سی",
  fa: "ایف اے",
  icom: "آئی کام",
  boys: "طلبہ",
  girls: "طالبات",
  morning: "صبح",
  evening: "شام",
  red: "سرخ",
  blue: "نیلا",
  green: "سبز",
  yellow: "پیلا",
  rose: "گلاب",
  jasmine: "چنبیلی",
  tulip: "ٹیولپ",
  lily: "للی",
};

function numeral(raw: string): string {
  const k = raw.toLowerCase();
  if (/^\d+$/.test(k)) return String(Number(k));
  return NUMBER_WORDS[k] ?? raw.toUpperCase();
}

/** The class part alone, no section: "Class 5", "Grade Ten", "5th Class", "KG 1", "Nursery". */
function classCore(key: string): string | null {
  let m = new RegExp(`^(class|grade|std|standard|year|level|jamaat|jamat) ?${NUM}(?:st|nd|rd|th)?$`).exec(key);
  // "Grade 10" is said "کلاس 10" in everyday Urdu, the same as "Class 10".
  if (m) return `${m[1] === "year" ? "سال" : m[1] === "level" ? "لیول" : "کلاس"} ${numeral(m[2]!)}`;
  m = new RegExp(`^${NUM}(?:st|nd|rd|th)? (class|grade|standard)$`).exec(key);
  if (m) return `کلاس ${numeral(m[1]!)}`;
  m = new RegExp(`^(kg|kindergarten|prep|nursery|montessori) ?${NUM}$`).exec(key);
  if (m) return `${CLASS_WORDS[m[1]!]} ${numeral(m[2]!)}`;
  return CLASS_WORDS[key] ?? null;
}

const SEP = /\s+[–—-]\s+|\s*[–—]\s*/;

/**
 * A section name: a letter or house name stays as typed ("A", "Iqbal"), "Section A" →
 * "سیکشن A", common streams and colours are translated ("Pre-Medical" → "پری میڈیکل").
 */
export function sectionName(name: unknown, locale: Locale): string {
  const raw = name == null ? "" : String(name);
  if (locale !== "ur" || !raw.trim()) return raw;
  const key = norm(raw);
  const m = /^(?:section|sec) (.+)$/.exec(key);
  if (m) {
    const rest = raw.trim().replace(/^\S+\s+/, "");
    return `سیکشن ${SECTION_WORDS[m[1]!] ?? rest}`;
  }
  return SECTION_WORDS[key] ?? raw;
}

/**
 * A class name, with or without its section: "Class 5" → "کلاس 5", "Class 10 – B" →
 * "کلاس 10 – B", "Nursery" → "نرسری", "KG" → "کے جی". Section letters stay. "5-A" and any
 * name we do not know stay as typed.
 */
export function className(name: unknown, locale: Locale): string {
  const raw = name == null ? "" : String(name);
  if (locale !== "ur" || !raw.trim()) return raw;
  const whole = classCore(norm(raw));
  if (whole) return whole;
  // "Class 10 – B", "Class 5 (A)", "Class 5-A", "Class 5 A", "Nursery – Blue"
  const m = /^(.*\S)(?:\s+[–—-]\s+|\s*[–—]\s*|\s*\(\s*|-|\s+)([^\s()–—-][^()]*?)\s*\)?$/.exec(raw.trim());
  if (m) {
    const head = classCore(norm(m[1]!));
    // Only a short section may be glued on with a hyphen or a space ("Class 5-A", "Class 5 A").
    const loose = !SEP.test(raw) && !raw.includes("(");
    if (head && (!loose || m[2]!.length <= 2 || norm(m[2]!) in SECTION_WORDS)) return `${head} – ${sectionName(m[2]!, locale)}`;
  }
  // Try the longer split too: "First Year – Pre-Medical" (the match above takes the last hyphen, inside "Pre-Medical").
  const parts = raw.trim().split(SEP);
  if (parts.length === 2) {
    const head = classCore(norm(parts[0]!));
    if (head) return `${head} – ${sectionName(parts[1]!, locale)}`;
  }
  return raw;
}

/** Class and section from two fields, joined the way the whole product does ("کلاس 5 – A"). */
export function classSection(cls: unknown, section: unknown, locale: Locale): string {
  return [className(cls, locale), sectionName(section, locale)].filter(Boolean).join(" – ");
}

/* ---------------------------------------------------------------- subjects */

const SUBJECTS: Dict = {
  english: "انگریزی",
  "english language": "انگریزی زبان",
  "english literature": "انگریزی ادب",
  "english grammar": "انگریزی گرامر",
  urdu: "اردو",
  "urdu literature": "اردو ادب",
  "urdu grammar": "اردو قواعد",
  mathematics: "ریاضی",
  maths: "ریاضی",
  math: "ریاضی",
  "general mathematics": "جنرل ریاضی",
  "general maths": "جنرل ریاضی",
  "general math": "جنرل ریاضی",
  "additional mathematics": "ایڈیشنل ریاضی",
  science: "سائنس",
  "general science": "جنرل سائنس",
  islamiat: "اسلامیات",
  islamiyat: "اسلامیات",
  "islamic studies": "اسلامیات",
  islamic: "اسلامیات",
  ethics: "اخلاقیات",
  "pakistan studies": "مطالعہ پاکستان",
  "pak studies": "مطالعہ پاکستان",
  "pak study": "مطالعہ پاکستان",
  "pakistan study": "مطالعہ پاکستان",
  computer: "کمپیوٹر",
  computers: "کمپیوٹر",
  "computer science": "کمپیوٹر سائنس",
  "computer studies": "کمپیوٹر",
  "information technology": "انفارمیشن ٹیکنالوجی",
  it: "آئی ٹی",
  ict: "آئی سی ٹی",
  physics: "فزکس",
  chemistry: "کیمسٹری",
  biology: "بیالوجی",
  "social studies": "معاشرتی علوم",
  "social study": "معاشرتی علوم",
  sst: "معاشرتی علوم",
  history: "تاریخ",
  geography: "جغرافیہ",
  "history and geography": "تاریخ و جغرافیہ",
  civics: "شہریت",
  economics: "معاشیات",
  accounting: "اکاؤنٹنگ",
  "principles of accounting": "اصولِ اکاؤنٹنگ",
  commerce: "کامرس",
  "business studies": "بزنس اسٹڈیز",
  "business mathematics": "بزنس ریاضی",
  statistics: "شماریات",
  education: "تعلیم",
  psychology: "نفسیات",
  sociology: "عمرانیات",
  "home economics": "ہوم اکنامکس",
  "general knowledge": "معلوماتِ عامہ",
  gk: "معلوماتِ عامہ",
  art: "آرٹ",
  arts: "آرٹ",
  drawing: "ڈرائنگ",
  "art and craft": "آرٹ اینڈ کرافٹ",
  "arts and crafts": "آرٹ اینڈ کرافٹ",
  "art and drawing": "آرٹ اور ڈرائنگ",
  "physical education": "جسمانی تعلیم",
  pe: "جسمانی تعلیم",
  pt: "پی ٹی",
  sports: "کھیل",
  games: "کھیل",
  music: "موسیقی",
  library: "لائبریری",
  nazra: "ناظرہ",
  "nazra quran": "ناظرہ قرآن",
  nazira: "ناظرہ",
  quran: "قرآن مجید",
  "holy quran": "قرآن مجید",
  "quran translation": "ترجمہ قرآن",
  "tarjuma tul quran": "ترجمۃ القرآن",
  "tarjamatul quran": "ترجمۃ القرآن",
  tajweed: "تجوید",
  hifz: "حفظ",
  "hifz e quran": "حفظِ قرآن",
  seerat: "سیرت",
  arabic: "عربی",
  persian: "فارسی",
  punjabi: "پنجابی",
  sindhi: "سندھی",
  pashto: "پشتو",
  balochi: "بلوچی",
  handwriting: "خوش خطی",
  writing: "لکھائی",
  reading: "پڑھائی",
  dictation: "املا",
  "creative writing": "تخلیقی تحریر",
  phonics: "فونکس",
  rhymes: "نظمیں",
  "moral education": "اخلاقی تعلیم",
  assembly: "اسمبلی",
  break: "وقفہ",
  recess: "وقفہ",
  lunch: "کھانے کا وقفہ",
  "lunch break": "کھانے کا وقفہ",
  prayer: "نماز",
  "prayer break": "نماز کا وقفہ",
  "namaz break": "نماز کا وقفہ",
  "free period": "فارغ پیریڈ",
  "zero period": "زیرو پیریڈ",
  practical: "پریکٹیکل",
  lab: "لیب",
};

/**
 * A subject name: "Mathematics" → "ریاضی", "Pak. Studies" → "مطالعہ پاکستان",
 * "English – B" / "Physics (Practical)" keep their paper mark. Unknown names stay as typed.
 */
export function subjectName(name: unknown, locale: Locale): string {
  const raw = name == null ? "" : String(name);
  if (locale !== "ur" || !raw.trim()) return raw;
  const key = norm(raw.replace(/[()]/g, " "));
  const hit = SUBJECTS[key];
  if (hit) return hit;
  // "English A", "Mathematics II", "Urdu (Compulsory)", "Physics Practical", "Biology Theory"
  const m = /^(.+) (a|b|c|i|ii|iii|1|2|3|compulsory|elective|optional|practical|theory|lab|paper (?:a|b|i|ii|1|2))$/.exec(key);
  if (m && SUBJECTS[m[1]!]) {
    const tail: Dict = { compulsory: "لازمی", elective: "اختیاری", optional: "اختیاری", practical: "پریکٹیکل", theory: "تھیوری", lab: "لیب" };
    const t = m[2]!;
    const mark = tail[t] ?? (t.startsWith("paper ") ? `پرچہ ${t.slice(6).toUpperCase()}` : t.toUpperCase());
    return tail[t] ? `${SUBJECTS[m[1]!]} (${mark})` : `${SUBJECTS[m[1]!]} ${mark}`;
  }
  return raw;
}

/* ------------------------------------------------------- fees, exams, words */

const FEES: Dict = {
  "monthly tuition": "ماہانہ ٹیوشن فیس",
  "monthly tuition fee": "ماہانہ ٹیوشن فیس",
  "monthly fee": "ماہانہ فیس",
  "monthly fees": "ماہانہ فیس",
  tuition: "ٹیوشن فیس",
  "tuition fee": "ٹیوشن فیس",
  "tuition fees": "ٹیوشن فیس",
  "school fee": "اسکول فیس",
  "school fees": "اسکول فیس",
  fee: "فیس",
  fees: "فیس",
  "admission fee": "داخلہ فیس",
  admission: "داخلہ فیس",
  "admission charges": "داخلہ فیس",
  "registration fee": "رجسٹریشن فیس",
  registration: "رجسٹریشن فیس",
  "exam fee": "امتحانی فیس",
  "exam fees": "امتحانی فیس",
  "examination fee": "امتحانی فیس",
  "examination fees": "امتحانی فیس",
  "board fee": "بورڈ فیس",
  "board registration fee": "بورڈ رجسٹریشن فیس",
  "transport fee": "ٹرانسپورٹ فیس",
  transport: "ٹرانسپورٹ فیس",
  "transport charges": "ٹرانسپورٹ فیس",
  "van fee": "وین فیس",
  "bus fee": "بس فیس",
  "library fee": "لائبریری فیس",
  "lab fee": "لیب فیس",
  "laboratory fee": "لیب فیس",
  "science lab fee": "سائنس لیب فیس",
  "computer fee": "کمپیوٹر فیس",
  "computer lab fee": "کمپیوٹر لیب فیس",
  "sports fee": "کھیلوں کی فیس",
  "annual fee": "سالانہ فیس",
  "annual charges": "سالانہ چارجز",
  "annual fund": "سالانہ فنڈ",
  "security fee": "سیکیورٹی فیس",
  "security deposit": "سیکیورٹی ڈپازٹ",
  "hostel fee": "ہاسٹل فیس",
  "mess fee": "میس فیس",
  "uniform fee": "یونیفارم فیس",
  uniform: "یونیفارم",
  books: "کتابیں",
  "books and stationery": "کتابیں اور اسٹیشنری",
  stationery: "اسٹیشنری",
  "stationery charges": "اسٹیشنری چارجز",
  "late fee": "تاخیر کا جرمانہ",
  "late fine": "تاخیر کا جرمانہ",
  "late payment fine": "تاخیر کا جرمانہ",
  fine: "جرمانہ",
  "absent fine": "غیر حاضری کا جرمانہ",
  "building fund": "بلڈنگ فنڈ",
  "development fund": "ترقیاتی فنڈ",
  "welfare fund": "ویلفیئر فنڈ",
  "paper fund": "پیپر فنڈ",
  "paper money": "پیپر فنڈ",
  "trip fee": "تفریحی دورے کی فیس",
  "canteen top up": "کینٹین ٹاپ اپ",
  "canteen charges": "کینٹین چارجز",
  "id card fee": "شناختی کارڈ فیس",
  "certificate fee": "سرٹیفکیٹ فیس",
  "tuition academy fee": "اکیڈمی فیس",
  "academy fee": "اکیڈمی فیس",
  "summer camp fee": "سمر کیمپ فیس",
  arrears: "بقایا جات",
  "previous dues": "پچھلے بقایا جات",
  "previous balance": "پچھلا بقایا",
  discount: "رعایت",
  scholarship: "وظیفہ",
  "sibling discount": "بہن بھائی کی رعایت",
  "part payment": "جزوی ادائیگی",
  "partial payment": "جزوی ادائیگی",
  "paid in full": "پوری ادائیگی",
  "full payment": "پوری ادائیگی",
  "advance payment": "پیشگی ادائیگی",
  other: "دیگر",
  others: "دیگر",
  miscellaneous: "متفرق",
  misc: "متفرق",
};

const EXAMS: Dict = {
  "first term": "پہلی ٹرم",
  "1st term": "پہلی ٹرم",
  "term 1": "پہلی ٹرم",
  "term i": "پہلی ٹرم",
  "second term": "دوسری ٹرم",
  "2nd term": "دوسری ٹرم",
  "term 2": "دوسری ٹرم",
  "term ii": "دوسری ٹرم",
  "third term": "تیسری ٹرم",
  "3rd term": "تیسری ٹرم",
  "term 3": "تیسری ٹرم",
  "term iii": "تیسری ٹرم",
  "final term": "فائنل ٹرم",
  "mid term": "مڈ ٹرم",
  midterm: "مڈ ٹرم",
  "mid terms": "مڈ ٹرم",
  "mid term exam": "مڈ ٹرم امتحان",
  "mid term exams": "مڈ ٹرم امتحانات",
  "mid term examination": "مڈ ٹرم امتحان",
  "mid year exam": "ششماہی امتحان",
  "half yearly": "ششماہی امتحان",
  "half yearly exam": "ششماہی امتحان",
  "first term exam": "پہلی ٹرم کا امتحان",
  "first term exams": "پہلی ٹرم کے امتحانات",
  "second term exam": "دوسری ٹرم کا امتحان",
  "second term exams": "دوسری ٹرم کے امتحانات",
  "final exam": "سالانہ امتحان",
  "final exams": "سالانہ امتحانات",
  "final examination": "سالانہ امتحان",
  final: "سالانہ امتحان",
  finals: "سالانہ امتحانات",
  "annual exam": "سالانہ امتحان",
  "annual exams": "سالانہ امتحانات",
  "annual examination": "سالانہ امتحان",
  annual: "سالانہ امتحان",
  quarterly: "سہ ماہی امتحان",
  "quarterly exam": "سہ ماہی امتحان",
  "monthly test": "ماہانہ ٹیسٹ",
  "monthly tests": "ماہانہ ٹیسٹ",
  "weekly test": "ہفتہ وار ٹیسٹ",
  "class test": "کلاس ٹیسٹ",
  "unit test": "یونٹ ٹیسٹ",
  "surprise test": "اچانک ٹیسٹ",
  test: "ٹیسٹ",
  quiz: "کوئز",
  assignment: "اسائنمنٹ",
  practical: "پریکٹیکل",
  "practical exam": "پریکٹیکل امتحان",
  "oral test": "زبانی ٹیسٹ",
  "send up": "سینڈ اپ",
  "send up exam": "سینڈ اپ امتحان",
  "send ups": "سینڈ اپ",
  "pre board": "پری بورڈ",
  "pre board exam": "پری بورڈ امتحان",
  "pre boards": "پری بورڈ",
  "board exam": "بورڈ امتحان",
  "december test": "دسمبر ٹیسٹ",
  "mock exam": "ماک امتحان",
  "entry test": "انٹری ٹیسٹ",
  "admission test": "داخلہ ٹیسٹ",
  "date sheet": "ڈیٹ شیٹ",
  ptm: "والدین سے ملاقات",
  "parent teacher meeting": "والدین سے ملاقات",
  "parents teacher meeting": "والدین سے ملاقات",
  "result day": "نتیجے کا دن",
  "standard grading": "معیاری گریڈنگ",
  "default grading": "معیاری گریڈنگ",
};

/** People words that reach the screen as stored text (relations typed in forms, staff posts). */
const WORDS: Dict = {
  father: "والد",
  mother: "والدہ",
  guardian: "سرپرست",
  parent: "والدین",
  brother: "بھائی",
  sister: "بہن",
  uncle: "چچا / ماموں",
  aunt: "چچی / خالہ",
  grandfather: "دادا / نانا",
  grandmother: "دادی / نانی",
  son: "بیٹا",
  daughter: "بیٹی",
  other: "دیگر",
  principal: "پرنسپل",
  "vice principal": "وائس پرنسپل",
  headmaster: "ہیڈ ماسٹر",
  headmistress: "ہیڈ مسٹریس",
  teacher: "استاد",
  "class teacher": "کلاس ٹیچر",
  "subject teacher": "مضمون کے استاد",
  student: "طالب علم",
  admin: "دفتر",
  administrator: "دفتر",
  "school admin": "اسکول دفتر",
  "school office": "اسکول دفتر",
  office: "دفتر",
  accountant: "اکاؤنٹنٹ",
  clerk: "کلرک",
  librarian: "لائبریرین",
  driver: "ڈرائیور",
  conductor: "کنڈکٹر",
  guard: "چوکیدار",
  peon: "نائب قاصد",
  alumni: "سابق طالب علم",
  alumnus: "سابق طالب علم",
  "all classes": "تمام کلاسیں",
  "all students": "تمام طلبہ",
  "all sections": "تمام سیکشن",
  everyone: "سب",
  whole: "پورا",
  "whole school": "پورا اسکول",
  male: "مرد",
  female: "خاتون",
  boy: "لڑکا",
  girl: "لڑکی",
};

/** Holidays a school is likely to enter in English (the seeded ones and the Pakistani calendar). */
const HOLIDAYS: Dict = {
  "term break": "ٹرم کی چھٹیاں",
  "term holidays": "ٹرم کی چھٹیاں",
  "mid term break": "ٹرم کی چھٹیاں",
  "term end break": "ٹرم کی چھٹیاں",
  "semester break": "ٹرم کی چھٹیاں",
  "kashmir day": "یومِ کشمیر",
  "kashmir solidarity day": "یومِ کشمیر",
  "pakistan day": "یومِ پاکستان",
  "pakistan resolution day": "یومِ پاکستان",
  "labour day": "یومِ مزدور",
  "labor day": "یومِ مزدور",
  "may day": "یومِ مزدور",
  "workers day": "یومِ مزدور",
  "eid ul fitr": "عید الفطر",
  "eid al fitr": "عید الفطر",
  "eidul fitr": "عید الفطر",
  "eid e fitr": "عید الفطر",
  "eid fitr": "عید الفطر",
  "eid ul fitar": "عید الفطر",
  "choti eid": "عید الفطر",
  "eid ul fitr holidays": "عید الفطر",
  "eid ul adha": "عید الاضحیٰ",
  "eid al adha": "عید الاضحیٰ",
  "eidul adha": "عید الاضحیٰ",
  "eid ul azha": "عید الاضحیٰ",
  "eid al azha": "عید الاضحیٰ",
  "eid ul adha holidays": "عید الاضحیٰ",
  "eid e qurban": "عید الاضحیٰ",
  "bakra eid": "عید الاضحیٰ",
  "bari eid": "عید الاضحیٰ",
  "eid holidays": "عید کی چھٹیاں",
  "eid break": "عید کی چھٹیاں",
  "eid vacation": "عید کی چھٹیاں",
  "eid vacations": "عید کی چھٹیاں",
  "eid": "عید",
  "ashura": "عاشورہ",
  "ashoora": "عاشورہ",
  "youm e ashur": "عاشورہ",
  "youm e ashura": "عاشورہ",
  "9 and 10 muharram": "عاشورہ",
  "9th and 10th muharram": "عاشورہ",
  "muharram holidays": "محرم کی چھٹیاں",
  "muharram": "محرم",
  "chehlum": "چہلم",
  "eid milad un nabi": "عید میلاد النبی",
  "eid milad": "عید میلاد النبی",
  "eid e milad un nabi": "عید میلاد النبی",
  "eid e milad": "عید میلاد النبی",
  "milad un nabi": "عید میلاد النبی",
  "12 rabi ul awal": "عید میلاد النبی",
  "12 rabi ul awwal": "عید میلاد النبی",
  "shab e barat": "شبِ برات",
  "shab e meraj": "شبِ معراج",
  "shab e miraj": "شبِ معراج",
  "iqbal day": "یومِ اقبال",
  "independence day": "یومِ آزادی",
  "defence day": "یومِ دفاع",
  "defense day": "یومِ دفاع",
  "youm e takbir": "یومِ تکبیر",
  "youm e takbeer": "یومِ تکبیر",
  "quaid e azam day": "یومِ قائدِ اعظم",
  "quaid day": "یومِ قائدِ اعظم",
  "quaid e azam birthday": "یومِ قائدِ اعظم",
  "birthday of quaid e azam": "یومِ قائدِ اعظم",
  "quaid e azam day and christmas": "یومِ قائدِ اعظم اور کرسمس",
  "christmas": "کرسمس",
  "christmas day": "کرسمس",
  "new year": "نیا سال",
  "new years day": "نیا سال",
  "new year day": "نیا سال",
  "summer vacation": "گرمیوں کی چھٹیاں",
  "summer vacations": "گرمیوں کی چھٹیاں",
  "summer holidays": "گرمیوں کی چھٹیاں",
  "summer break": "گرمیوں کی چھٹیاں",
  "winter vacation": "سردیوں کی چھٹیاں",
  "winter vacations": "سردیوں کی چھٹیاں",
  "winter holidays": "سردیوں کی چھٹیاں",
  "winter break": "سردیوں کی چھٹیاں",
  "spring break": "بہار کی چھٹیاں",
  "spring holidays": "بہار کی چھٹیاں",
  "spring vacation": "بہار کی چھٹیاں",
  "spring vacations": "بہار کی چھٹیاں",
  "public holiday": "عام تعطیل",
  "national holiday": "عام تعطیل",
  "gazetted holiday": "عام تعطیل",
  "local holiday": "مقامی تعطیل",
  "holiday": "چھٹی",
  "school holiday": "چھٹی",
  "day off": "چھٹی",
  "exam preparation break": "امتحان کی تیاری کی چھٹیاں",
  "preparation leave": "امتحان کی تیاری کی چھٹیاں",
  "prep leave": "امتحان کی تیاری کی چھٹیاں",
};

type Finder = (key: string, raw: string) => string | null;

const byDict =
  (d: Dict): Finder =>
  (key) =>
    d[key] ?? null;
const findClass: Finder = (_k, raw) => {
  const out = className(raw, "ur");
  return out === raw ? null : out;
};
const findSubject: Finder = (_k, raw) => {
  const out = subjectName(raw, "ur");
  return out === raw ? null : out;
};
const findSection: Finder = (key) => SECTION_WORDS[key] ?? null;

function firstHit(finders: readonly Finder[], raw: string): string | null {
  const key = norm(raw.replace(/[()]/g, " "));
  if (!key) return null;
  const m = monthOrYear(key);
  if (m) return m;
  for (const f of finders) {
    const hit = f(key, raw.trim());
    if (hit) return hit;
  }
  return null;
}

/**
 * One piece of a title: the whole piece, or "<known> <month/year>" ("First term 2026-2027",
 * "Monthly test December"), or "<known> for|of <known>" ("Tuition fee for December 2026").
 */
function piece(finders: readonly Finder[], raw: string): string | null {
  const whole = firstHit(finders, raw);
  if (whole) return whole;
  const text = raw.trim();
  let m = /^(.+?)\s+(?:for|of)\s+(?:the\s+)?(?:month\s+of\s+)?(.+)$/i.exec(text);
  if (m) {
    const a = piece(finders, m[1]!);
    const b = piece(finders, m[2]!);
    // A month reads better first: "دسمبر 2026 کی ٹیوشن فیس".
    if (a && b) return monthOrYear(norm(m[2]!.replace(/[(),]/g, " "))) ? `${b} کی ${a}` : `${a} برائے ${b}`;
  }
  // "<name> <number>": "Unit test 2", "Monthly test 3"
  m = /^(.+?)\s+#?(\d{1,2})$/.exec(text);
  if (m) {
    const a = firstHit(finders, m[1]!);
    if (a) return `${a} ${m[2]}`;
  }
  // "<name> <month or year>" and "<month or year> <name>"
  const words = text.split(/\s+/);
  for (let i = words.length - 1; i >= 1; i--) {
    const head = words.slice(0, i).join(" ");
    const tail = words.slice(i).join(" ");
    const tailDate = monthOrYear(norm(tail.replace(/[(),]/g, " ")));
    if (tailDate) {
      const a = firstHit(finders, head) ?? piece(finders, head);
      if (a) return `${a} ${tailDate}`;
    }
    const headDate = monthOrYear(norm(head.replace(/[(),]/g, " ")));
    if (headDate) {
      const b = firstHit(finders, tail);
      if (b) return `${b} ${headDate}`;
    }
  }
  return null;
}

function title(finders: readonly Finder[], value: unknown, locale: Locale): string {
  const raw = value == null ? "" : String(value);
  if (locale !== "ur" || !raw.trim()) return raw;
  const whole = piece(finders, raw);
  if (whole) return whole;
  // "Monthly tuition — Class 5", "Mid-Term — English", "Exam fee: Class 10": piece by piece;
  // a piece we do not know stays as typed, kept in its own direction.
  const seps = raw.match(/\s+[–—-]\s+|\s*[–—:·|]\s*/g);
  if (!seps) return raw;
  const parts = raw.split(/\s+[–—-]\s+|\s*[–—:·|]\s*/);
  let known = 0;
  const out: string[] = [];
  const kept: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!.trim();
    // "Class 10 – B" is one name although it holds a separator: try two pieces together first.
    const pair = i + 1 < parts.length && p && parts[i + 1]!.trim() ? piece(finders, `${p} – ${parts[i + 1]!.trim()}`) : null;
    const hit = pair ?? (p ? piece(finders, p) : null);
    if (hit) known += 1;
    out.push(hit ?? (p ? `\u2068${p}\u2069` : ""));
    if (i < seps.length) kept.push(seps[pair ? i + 1 : i] ?? "");
    if (pair) i += 1;
  }
  if (!known) return raw;
  return out
    .reduce((acc, p, i) => {
      if (!i) return p;
      const sep = kept[i - 1]!.trim();
      return `${acc}${sep === ":" ? ": " : ` ${sep} `}${p}`;
    }, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FEE_FINDERS: readonly Finder[] = [byDict(FEES), byDict(EXAMS), findClass, findSubject, findSection, byDict(WORDS), byDict(HOLIDAYS)];
const EXAM_FINDERS: readonly Finder[] = [byDict(EXAMS), findSubject, findClass, findSection, byDict(FEES), byDict(WORDS), byDict(HOLIDAYS)];

/** A fee title or payment note: "Monthly tuition — Class 5", "Tuition fee for December 2026", "Exam fee". */
export function feeTitle(text: unknown, locale: Locale): string {
  return title(FEE_FINDERS, text, locale);
}

/** An exam, test or term name: "First term 2026-2027", "Mid-Term — English", "Monthly test December". */
export function examName(text: unknown, locale: Locale): string {
  return title(EXAM_FINDERS, text, locale);
}

/** "December 2026", "Dec 2026", "2026-2027" (kept in reading order). */
export function monthName(text: unknown, locale: Locale): string {
  const raw = text == null ? "" : String(text);
  if (locale !== "ur" || !raw.trim()) return raw;
  return monthOrYear(norm(raw.replace(/,/g, " "))) ?? raw;
}

/** A stored people word typed in English: "Father" → "والد", "Guardian" → "سرپرست", "Librarian" → "لائبریرین". */
export function personWord(text: unknown, locale: Locale): string {
  const raw = text == null ? "" : String(text);
  if (locale !== "ur" || !raw.trim()) return raw;
  return WORDS[norm(raw)] ?? raw;
}

/** A holiday name typed in English: "Eid-ul-Fitr" → «عید الفطر», "Summer vacation 2027" → «گرمیوں کی چھٹیاں 2027». Unknown names stay as written. */
export function holidayName(text: unknown, locale: Locale): string {
  const raw = text == null ? "" : String(text);
  if (locale !== "ur" || !raw.trim()) return raw;
  return HOLIDAYS[norm(raw.replace(/[()]/g, " "))] ?? title(FEE_FINDERS, raw, locale);
}

/** Any short stored label when the kind is not known: tries classes, subjects, fees, exams, months, people words. */
export function displayName(text: unknown, locale: Locale): string {
  return title(FEE_FINDERS, text, locale);
}

export interface Names {
  /** Class name, with or without section. */
  cls: (name: unknown) => string;
  /** Class + section from two fields. */
  clsSec: (cls: unknown, section: unknown) => string;
  section: (name: unknown) => string;
  subject: (name: unknown) => string;
  fee: (text: unknown) => string;
  exam: (text: unknown) => string;
  month: (text: unknown) => string;
  person: (text: unknown) => string;
  /** A holiday name ("Eid-ul-Fitr"). */
  holiday: (text: unknown) => string;
  any: (text: unknown) => string;
}

export function makeNames(locale: Locale): Names {
  return {
    cls: (n) => className(n, locale),
    clsSec: (c, s) => classSection(c, s, locale),
    section: (n) => sectionName(n, locale),
    subject: (n) => subjectName(n, locale),
    fee: (n) => feeTitle(n, locale),
    exam: (n) => examName(n, locale),
    month: (n) => monthName(n, locale),
    person: (n) => personWord(n, locale),
    holiday: (n) => holidayName(n, locale),
    any: (n) => displayName(n, locale),
  };
}

/**
 * The language the screen is drawn in, set by I18nProvider while it renders. It lets the small
 * pure helpers that every page shares (classLabel, shortClassLabel …) show Urdu names without
 * each caller passing the language along. Components can also use `useNames()` (format.ts).
 */
let screenLocale: Locale = "en";

export function setDisplayLocale(locale: Locale): void {
  screenLocale = locale;
}

export function displayLocale(): Locale {
  return screenLocale;
}

/** The display helpers in the screen's language. Display only: never send a result to the API. */
export const shown: Names = {
  cls: (n) => className(n, screenLocale),
  clsSec: (c, s) => classSection(c, s, screenLocale),
  section: (n) => sectionName(n, screenLocale),
  subject: (n) => subjectName(n, screenLocale),
  fee: (n) => feeTitle(n, screenLocale),
  exam: (n) => examName(n, screenLocale),
  month: (n) => monthName(n, screenLocale),
  person: (n) => personWord(n, screenLocale),
  holiday: (n) => holidayName(n, screenLocale),
  any: (n) => displayName(n, screenLocale),
};

/** The comma between names in a list, in the screen's language: "5-A, 5-B" / "5-A، 5-B". */
export function listComma(): string {
  return screenLocale === "ur" ? "، " : ", ";
}

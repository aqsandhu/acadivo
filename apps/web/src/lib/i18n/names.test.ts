import { describe, expect, it } from "vitest";
import { className, classSection, displayName, examName, feeTitle, holidayName, makeNames, monthName, personWord, sectionName, subjectName } from "./names";

const LRI = "\u2066";
const PDI = "\u2069";
const FSI = "\u2068";

describe("className", () => {
  it.each([
    ["Class 5", "کلاس 5"],
    ["class 05", "کلاس 5"],
    ["Class10", "کلاس 10"],
    ["Class Five", "کلاس 5"],
    ["5th Class", "کلاس 5"],
    ["Class IX", "کلاس IX"],
    ["Grade 10", "کلاس 10"],
    ["Nursery", "نرسری"],
    ["KG", "کے جی"],
    ["K.G.", "کے جی"],
    ["KG-1", "کے جی 1"],
    ["KG II", "کے جی II"],
    ["Prep", "پریپ"],
    ["Play Group", "پلے گروپ"],
    ["First Year", "فرسٹ ایئر"],
    ["Class 10 – B", "کلاس 10 – B"],
    ["Class 10 - B", "کلاس 10 – B"],
    ["Class 5-A", "کلاس 5 – A"],
    ["Class 5 A", "کلاس 5 – A"],
    ["Class 5 (A)", "کلاس 5 – A"],
    ["Nursery – Blue", "نرسری – نیلا"],
    ["First Year – Pre-Medical", "فرسٹ ایئر – پری میڈیکل"],
    ["Class 8 – Iqbal House", "کلاس 8 – Iqbal House"],
  ])("%s → %s", (input, want) => {
    expect(className(input, "ur")).toBe(want);
  });

  it("leaves unknown names, bare numbers with sections and empty values as typed", () => {
    for (const v of ["5-A", "10 B", "Blue Birds", "Class of 2020", "Classic Art", "Hifz Group Alpha", "کلاس 5", ""]) {
      expect(className(v, "ur")).toBe(v);
    }
    expect(className(null, "ur")).toBe("");
    expect(className(undefined, "ur")).toBe("");
  });

  it("never changes anything in English", () => {
    for (const v of ["Class 5", "KG", "Class 10 – B", "Nursery"]) expect(className(v, "en")).toBe(v);
  });

  it("joins class and section from two fields", () => {
    expect(classSection("Class 5", "A", "ur")).toBe("کلاس 5 – A");
    expect(classSection("Class 5", "", "ur")).toBe("کلاس 5");
    expect(classSection("Class 5", "A", "en")).toBe("Class 5 – A");
    expect(classSection("Second Year", "Pre-Engineering", "ur")).toBe("سیکنڈ ایئر – پری انجینئرنگ");
  });
});

describe("sectionName", () => {
  it("keeps letters and house names, translates the word Section and common streams", () => {
    expect(sectionName("A", "ur")).toBe("A");
    expect(sectionName("Iqbal", "ur")).toBe("Iqbal");
    expect(sectionName("Section B", "ur")).toBe("سیکشن B");
    expect(sectionName("Pre-Medical", "ur")).toBe("پری میڈیکل");
    expect(sectionName("Pre-Medical", "en")).toBe("Pre-Medical");
  });
});

describe("subjectName", () => {
  it.each([
    ["English", "انگریزی"],
    ["Urdu", "اردو"],
    ["Mathematics", "ریاضی"],
    ["Maths", "ریاضی"],
    ["MATH", "ریاضی"],
    ["Science", "سائنس"],
    ["General Science", "جنرل سائنس"],
    ["Islamiat", "اسلامیات"],
    ["Islamiyat", "اسلامیات"],
    ["Pakistan Studies", "مطالعہ پاکستان"],
    ["Pak. Studies", "مطالعہ پاکستان"],
    ["Computer", "کمپیوٹر"],
    ["Computer Science", "کمپیوٹر سائنس"],
    ["Physics", "فزکس"],
    ["Chemistry", "کیمسٹری"],
    ["Biology", "بیالوجی"],
    ["Social Studies", "معاشرتی علوم"],
    ["History", "تاریخ"],
    ["Geography", "جغرافیہ"],
    ["Art", "آرٹ"],
    ["Art & Craft", "آرٹ اینڈ کرافٹ"],
    ["Physical Education", "جسمانی تعلیم"],
    ["Nazra", "ناظرہ"],
    ["Quran", "قرآن مجید"],
    ["  english  ", "انگریزی"],
    ["English B", "انگریزی B"],
    ["Mathematics – II", "ریاضی II"],
    ["Urdu (Compulsory)", "اردو (لازمی)"],
    ["Physics Practical", "فزکس (پریکٹیکل)"],
  ])("%s → %s", (input, want) => {
    expect(subjectName(input, "ur")).toBe(want);
  });

  it("leaves unknown subjects and English mode alone", () => {
    for (const v of ["Robotics", "French", "Englishness", "اردو", ""]) expect(subjectName(v, "ur")).toBe(v);
    expect(subjectName("Mathematics", "en")).toBe("Mathematics");
    expect(subjectName(null, "ur")).toBe("");
  });
});

describe("feeTitle", () => {
  it.each([
    ["Monthly tuition — Class 5", "ماہانہ ٹیوشن فیس — کلاس 5"],
    ["Monthly tuition – Class 10", "ماہانہ ٹیوشن فیس – کلاس 10"],
    ["Monthly tuition", "ماہانہ ٹیوشن فیس"],
    ["Tuition fee for December 2026", "دسمبر 2026 کی ٹیوشن فیس"],
    ["Tuition fee for the month of Jan 2027", "جنوری 2027 کی ٹیوشن فیس"],
    ["Tuition fee December 2026", "ٹیوشن فیس دسمبر 2026"],
    ["Admission fee", "داخلہ فیس"],
    ["Exam fee", "امتحانی فیس"],
    ["Transport fee", "ٹرانسپورٹ فیس"],
    ["Exam fee: Class 10", "امتحانی فیس: کلاس 10"],
    ["Part payment", "جزوی ادائیگی"],
    ["Paid in full", "پوری ادائیگی"],
    ["Annual fee 2026-2027", `سالانہ فیس ${LRI}2026-2027${PDI}`],
  ])("%s → %s", (input, want) => {
    expect(feeTitle(input, "ur")).toBe(want);
  });

  it("translates the pieces it knows and keeps the rest as typed, in its own direction", () => {
    expect(feeTitle("Monthly tuition — Blue Birds", "ur")).toBe(`ماہانہ ٹیوشن فیس — ${FSI}Blue Birds${PDI}`);
  });

  it("leaves unknown text and English mode unchanged", () => {
    for (const v of ["Paid by uncle at the gate", "Cheque 00123 — HBL", "Winter gala ticket", ""]) expect(feeTitle(v, "ur")).toBe(v);
    expect(feeTitle("Monthly tuition — Class 5", "en")).toBe("Monthly tuition — Class 5");
  });
});

describe("examName", () => {
  it.each([
    ["First term 2026-2027", `پہلی ٹرم ${LRI}2026-2027${PDI}`],
    ["First term", "پہلی ٹرم"],
    ["Mid-Term — English", "مڈ ٹرم — انگریزی"],
    ["Mid Term", "مڈ ٹرم"],
    ["Midterm", "مڈ ٹرم"],
    ["Final Exam", "سالانہ امتحان"],
    ["Monthly test December", "ماہانہ ٹیسٹ دسمبر"],
    ["Monthly test – December 2026", "ماہانہ ٹیسٹ دسمبر 2026"],
    ["December 2026 monthly test", "ماہانہ ٹیسٹ دسمبر 2026"],
    ["Unit test 2", "یونٹ ٹیسٹ 2"],
    ["Pre-board", "پری بورڈ"],
    ["Quiz — Mathematics", "کوئز — ریاضی"],
    ["Final exam — Class 10 – B", "سالانہ امتحان — کلاس 10 – B"],
  ])("%s → %s", (input, want) => {
    expect(examName(input, "ur")).toBe(want);
  });

  it("leaves unknown names and English mode unchanged", () => {
    expect(examName("Spelling Bee", "ur")).toBe("Spelling Bee");
    expect(examName("First term 2026-2027", "en")).toBe("First term 2026-2027");
  });
});

describe("months, people words and the catch-all", () => {
  it("months and academic years", () => {
    expect(monthName("December 2026", "ur")).toBe("دسمبر 2026");
    expect(monthName("Dec 2026", "ur")).toBe("دسمبر 2026");
    expect(monthName("Sept", "ur")).toBe("ستمبر");
    expect(monthName("May", "ur")).toBe("مئی");
    expect(monthName("2026-2027", "ur")).toBe(`${LRI}2026-2027${PDI}`);
    expect(monthName("2026–27", "ur")).toBe(`${LRI}2026-27${PDI}`);
    expect(monthName("Maybe", "ur")).toBe("Maybe");
    expect(monthName("December 2026", "en")).toBe("December 2026");
  });

  it("relations and staff posts typed in English", () => {
    expect(personWord("Father", "ur")).toBe("والد");
    expect(personWord("MOTHER", "ur")).toBe("والدہ");
    expect(personWord("Guardian", "ur")).toBe("سرپرست");
    expect(personWord("Librarian", "ur")).toBe("لائبریرین");
    expect(personWord("Ahmed", "ur")).toBe("Ahmed");
    expect(personWord("Father", "en")).toBe("Father");
  });

  it("displayName finds the kind by itself", () => {
    expect(displayName("Class 5", "ur")).toBe("کلاس 5");
    expect(displayName("Mathematics", "ur")).toBe("ریاضی");
    expect(displayName("Exam fee", "ur")).toBe("امتحانی فیس");
    expect(displayName("Ali Raza", "ur")).toBe("Ali Raza");
  });

  it("makeNames binds every helper to one language", () => {
    const ur = makeNames("ur");
    const en = makeNames("en");
    expect(ur.cls("Class 5")).toBe("کلاس 5");
    expect(ur.clsSec("Class 5", "A")).toBe("کلاس 5 – A");
    expect(ur.subject("Urdu")).toBe("اردو");
    expect(ur.fee("Admission fee")).toBe("داخلہ فیس");
    expect(ur.exam("Final term")).toBe("فائنل ٹرم");
    expect(en.cls("Class 5")).toBe("Class 5");
    expect(en.fee("Admission fee")).toBe("Admission fee");
  });
});

describe("holidayName", () => {
  it("the seeded holidays and the Pakistani calendar read in Urdu", () => {
    const cases: Array<[string, string]> = [
      ["Term break", "ٹرم کی چھٹیاں"],
      ["Kashmir Day", "یومِ کشمیر"],
      ["Pakistan Day", "یومِ پاکستان"],
      ["Labour Day", "یومِ مزدور"],
      ["Eid ul Fitr", "عید الفطر"],
      ["Eid-ul-Fitr", "عید الفطر"],
      ["Eid ul Adha", "عید الاضحیٰ"],
      ["Eid-ul-Azha", "عید الاضحیٰ"],
      ["Ashura", "عاشورہ"],
      ["Eid Milad un Nabi", "عید میلاد النبی"],
      ["Iqbal Day", "یومِ اقبال"],
      ["Independence Day", "یومِ آزادی"],
      ["Quaid-e-Azam Day", "یومِ قائدِ اعظم"],
      ["Summer vacation", "گرمیوں کی چھٹیاں"],
      ["Summer Vacations", "گرمیوں کی چھٹیاں"],
      ["Winter vacation", "سردیوں کی چھٹیاں"],
      ["winter break", "سردیوں کی چھٹیاں"],
    ];
    for (const [en, ur] of cases) expect([en, holidayName(en, "ur")]).toEqual([en, ur]);
  });
  it("a year stays with the name; unknown names and English stay as written", () => {
    expect(holidayName("Summer vacation 2027", "ur")).toBe("گرمیوں کی چھٹیاں 2027");
    expect(holidayName("Founder's Day", "ur")).toBe("Founder's Day");
    expect(holidayName("عید الفطر", "ur")).toBe("عید الفطر");
    expect(holidayName("Eid ul Fitr", "en")).toBe("Eid ul Fitr");
    expect(makeNames("ur").holiday("Kashmir Day")).toBe("یومِ کشمیر");
    expect(displayName("Pakistan Day", "ur")).toBe("یومِ پاکستان");
  });
});

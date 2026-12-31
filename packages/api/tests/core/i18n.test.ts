/**
 * Urdu / English: notification templates (per-recipient language, push, SMS, stored data) and
 * localized API error messages (Accept-Language / saved language; codes never change).
 */
import fs from "fs";
import path from "path";
import { app, request, prisma, loginAs, createUser, createTenant, Session } from "../helpers";
import { notify } from "../../src/services/notification.service";
import { academicNotify, notifyLog } from "../../src/modules/academic-common/notify";
import { NOTIFICATION_TEMPLATES, NotificationTemplateKey, renderTemplate, tpl, periodLabel } from "../../src/i18n/notificationTemplates";
import { formatAmount, formatDate, formatDateTime, formatMonth, formatterFor, formatTime } from "../../src/i18n/format";
import { headerLang, normalizeLang, isAppLanguageHeader } from "../../src/i18n/lang";
import { URDU_ERROR_MESSAGES } from "../../src/i18n/errorMessages.ur";
import { localizeClashLine, localizeDetails, localizeErrorMessage, localizeFieldMessage } from "../../src/i18n/localizeError";
import { getPushProvider, MockPushProvider } from "../../src/services/providers/push.provider";
import { getSmsProvider, MockSmsProvider } from "../../src/services/providers/sms.provider";

const push = () => getPushProvider() as MockPushProvider;
const sms = () => getSmsProvider() as MockSmsProvider;
const URDU = /[\u0600-\u06FF]/;

/** Sample params that satisfy every template (each template reads the ones it needs). */
const SAMPLE: Record<string, unknown> = {
  month: "2027-01", present: 20, total: 22, absent: 1, leave: 1, percentage: 90.9,
  name: "Ali Raza", className: "7-A", days: 3, since: "2027-01-04",
  subject: "Mathematics", title: "Exercise 4.2", dueAt: "2027-01-06T11:30:00.000Z", marks: 8, maxMarks: 10, feedback: "Good work",
  sections: "7-A, 7-B", day: 1, period: 3, start: "09:00", end: "09:40", room: "12", teacher: "Sana Iqbal", count: 4,
  term: "FIRST", academicYear: "2026-2027", grade: "A", status: "PASS", rank: 2,
  fee: "Tuition Fee", amount: 4500, discount: 500, dueDate: "2027-01-10", reason: "Sibling discount", balance: 9000,
  installments: [{ amount: 4500, dueDate: "2027-01-10" }, { amount: 4500, dueDate: "2027-02-10" }],
  receipt: "RCP-0001", uniqueId: "STD-LHR001-0001", daysLeft: 3, overdue: false, message: null,
  child: "Ali Raza", startAt: "2027-01-06T11:30:00.000Z", weeks: 4, more: 2, minutes: 10,
  firstAt: "2027-01-08T04:00:00.000Z", lastAt: "2027-01-08T09:00:00.000Z", date: "2027-01-08",
  parent: "Imran Raza", student: "Ali Raza", agenda: "Maths progress", fromAt: "2027-01-08T04:00:00.000Z", toAt: "2027-01-08T05:00:00.000Z",
  when: "day", mode: "IN_PERSON", location: "Room 5",
  book: "Tales of Lahore", borrower: "Ali Raza", lateDays: 2, fine: 40, charged: true, copy: "ACC-12", collectBy: "2027-01-12",
  online: false, order: "ORD-0042", forDate: "2027-01-07", refund: 350,
  tripType: "PICKUP", van: "LHR-4521", stop: "Model Town", note: "Traffic on Ferozepur Road",
  school: "City School", kind: "EVENT", topic: "Choosing a university",
  excerpt: "What is photosynthesis?", first: true, reportType: "PROGRESS", preview: "Please see the attached file",
  sender: "Sana Iqbal", plan: "Standard", endDate: "2027-02-06T00:00:00.000Z", dailyLimit: 20, expiresAt: "2027-01-10",
  failures: 5,
};

describe("i18n: formatting (Pakistan time)", () => {
  it("formats dates, times and months in English and Urdu", () => {
    // 2027-01-06T11:30Z = 4:30 PM in Pakistan (UTC+5), a Wednesday
    expect(formatDate("2027-01-06T11:30:00.000Z", "en")).toBe("6 Jan 2027");
    expect(formatDate("2027-01-06T11:30:00.000Z", "ur")).toBe("6 جنوری 2027");
    expect(formatDateTime("2027-01-06T11:30:00.000Z", "en")).toBe("Wed 6 Jan, 4:30 PM");
    expect(formatDateTime("2027-01-06T11:30:00.000Z", "ur")).toBe("بدھ 6 جنوری، شام 4:30");
    expect(formatTime("2027-01-06T03:15:00.000Z", "ur")).toBe("صبح 8:15");
    // late evening UTC is already the next day in Pakistan
    expect(formatDate("2027-01-06T20:00:00.000Z", "en")).toBe("7 Jan 2027");
    // a plain date stays that calendar day
    expect(formatDate("2027-12-31", "ur")).toBe("31 دسمبر 2027");
    expect(formatMonth("2027-03", "ur")).toBe("مارچ 2027");
    expect(formatMonth("2027-03", "en")).toBe("March 2027");
  });

  it("formats money the Pakistani way", () => {
    expect(formatAmount(4500, "en")).toBe("Rs 4,500");
    expect(formatAmount(4500, "ur")).toBe("4,500 روپے");
    expect(formatAmount("1250.5", "en")).toBe("Rs 1,250.50");
  });

  it("names fee periods", () => {
    const en = formatterFor("en");
    const ur = formatterFor("ur");
    expect(periodLabel("2027-01", en)).toBe("January 2027");
    expect(periodLabel("2027-01", ur)).toBe("جنوری 2027");
    expect(periodLabel("2027-Q1", ur)).toBe("2027 کی پہلی سہ ماہی");
    expect(periodLabel("ONE_TIME", ur)).toBe("یک مشت");
  });

  it("reads the language of a request", () => {
    expect(headerLang("ur")).toBe("ur");
    expect(headerLang("ur-PK,en;q=0.5")).toBe("ur");
    expect(headerLang("en-US,en;q=0.9")).toBe("en");
    expect(headerLang("en;q=0.3, ur")).toBe("ur");
    expect(headerLang("fr-FR")).toBeUndefined();
    expect(headerLang(undefined)).toBeUndefined();
    expect(isAppLanguageHeader("ur")).toBe("ur");
    expect(isAppLanguageHeader("en-US,en;q=0.9")).toBeUndefined();
    expect(normalizeLang("Urdu")).toBe("ur");
    expect(normalizeLang(null)).toBe("en");
  });
});

describe("i18n: notification templates", () => {
  const keys = Object.keys(NOTIFICATION_TEMPLATES) as NotificationTemplateKey[];

  it.each(keys)("%s renders natural English and Urdu text", (key) => {
    // fee.duesNotice takes the sender's own title when one is given; test its default here
    const params = key === "fee.duesNotice" ? { ...SAMPLE, title: null } : SAMPLE;
    const en = renderTemplate(tpl(key, params), "en");
    const ur = renderTemplate(tpl(key, params), "ur");
    for (const t of [en, ur]) {
      expect(t.title.length).toBeGreaterThan(0);
      expect(`${t.title} ${t.body}`).not.toMatch(/undefined|null|NaN|\[object|\bInvalid Date\b/);
      expect(`${t.title} ${t.body}`).not.toContain(key);
      // ISO dates never reach people
      expect(`${t.title} ${t.body}`).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    }
    expect(URDU.test(en.title)).toBe(false);
    expect(URDU.test(ur.title)).toBe(true);
  });

  it("fills dates for Pakistan, amounts as rupees, and keeps people's own words", () => {
    const en = renderTemplate(tpl("fee.issued", { fee: "Tuition Fee", period: "2027-01", amount: 4500, discount: 0, dueDate: "2027-01-10" }), "en");
    expect(en).toEqual({ title: "Fee issued: Tuition Fee", body: "Tuition Fee (January 2027): Rs 4,500, due 10 Jan 2027." });
    const ur = renderTemplate(tpl("fee.issued", { fee: "Tuition Fee", period: "2027-01", amount: 4500, discount: 0, dueDate: "2027-01-10" }), "ur");
    expect(ur).toEqual({ title: "فیس جاری: Tuition Fee", body: "Tuition Fee (جنوری 2027): 4,500 روپے، آخری تاریخ 10 جنوری 2027۔" });
    const hw = renderTemplate(tpl("homework.assigned", { subject: "Maths", title: "Ex 4.2", dueAt: new Date("2027-01-06T11:30:00.000Z") }), "ur");
    expect(hw.body).toBe("Ex 4.2 — جمع کرانے کی آخری تاریخ بدھ 6 جنوری، شام 4:30");
  });

  it("an unknown key is a programming error", () => {
    expect(() => renderTemplate({ key: "nope.nope" as NotificationTemplateKey }, "en")).toThrow(/Unknown notification template/);
  });
});

describe("i18n: notify() renders for each recipient", () => {
  let tenantId: string;
  let urduParent: Session;
  let englishParent: Session;

  beforeAll(async () => {
    const tenant = await createTenant();
    tenantId = tenant.id;
    urduParent = await loginAs("PARENT", { tenantId, language: "ur" } as any);
    englishParent = await loginAs("PARENT", { tenantId, language: "en" } as any);
    await prisma.deviceToken.createMany({
      data: [
        { tenantId, userId: urduParent.user.id, token: `i18n-ur-${urduParent.user.id}`, platform: "android" },
        { tenantId, userId: englishParent.user.id, token: `i18n-en-${englishParent.user.id}`, platform: "android" },
      ],
    });
  });

  beforeEach(() => {
    push().reset();
    sms().reset();
  });

  it("one send to a mixed audience: each person gets their language in-app, push and SMS", async () => {
    const result = await notify({
      tenantId,
      recipientIds: [urduParent.user.id, englishParent.user.id],
      template: tpl("fee.reminder", { fee: "Tuition Fee", period: "2027-01", amount: 4500, dueDate: "2027-01-10", daysLeft: 3, overdue: false }),
      type: "FEE_DUE",
      data: { kind: "fee-reminder", feeRecordId: "f1" },
      channels: ["inApp", "push", "sms"],
    });
    expect(result.count).toBe(2);

    const rows = await prisma.notification.findMany({ where: { id: { in: result.notifications.map((n) => n.id) } } });
    const ur = rows.find((r) => r.userId === urduParent.user.id)!;
    const en = rows.find((r) => r.userId === englishParent.user.id)!;
    expect(ur.title).toBe("فیس کی یاد دہانی");
    expect(ur.body).toBe("Tuition Fee (جنوری 2027): 4,500 روپے 10 جنوری 2027 تک واجب الادا ہیں (3 دن باقی)۔");
    expect(en.title).toBe("Fee reminder");
    expect(en.body).toBe("Tuition Fee (January 2027): Rs 4,500 is due on 10 Jan 2027 (in 3 days).");
    // Clients can render it again later from the key and params; the caller's data is kept.
    for (const r of rows) {
      expect(r.data).toMatchObject({ kind: "fee-reminder", feeRecordId: "f1", templateKey: "fee.reminder", templateParams: { fee: "Tuition Fee", amount: 4500 } });
    }

    // Push: one message per language, each in that language.
    const urPush = push().sent.find((s) => s.tokens.includes(`i18n-ur-${urduParent.user.id}`))!;
    const enPush = push().sent.find((s) => s.tokens.includes(`i18n-en-${englishParent.user.id}`))!;
    expect(urPush.message.title).toBe("فیس کی یاد دہانی");
    expect(urPush.message.data).toMatchObject({ lang: "ur", type: "FEE_DUE", templateKey: "fee.reminder" });
    expect(enPush.message.title).toBe("Fee reminder");
    expect(enPush.message.data).toMatchObject({ lang: "en" });
    expect(urPush.tokens).not.toContain(`i18n-en-${englishParent.user.id}`);

    // SMS in each person's language.
    const texts = sms().sent.map((s) => s.body);
    expect(texts.some((t) => t.startsWith("فیس کی یاد دہانی:"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Fee reminder:"))).toBe(true);
  });

  it("people's own words (a broadcast) stay exactly as written for everyone", async () => {
    const result = await notify({ tenantId, recipientIds: [urduParent.user.id, englishParent.user.id], title: "Sports day", body: "کل کھیلوں کا دن ہے", type: "ANNOUNCEMENT" });
    expect(result.notifications.map((n) => n.title)).toEqual(["Sports day", "Sports day"]);
    expect(result.notifications.every((n) => !(n.data as any)?.templateKey)).toBe(true);
  });

  it("the academic modules' adapter passes the template through and logs the English text", async () => {
    notifyLog.length = 0;
    await academicNotify({
      tenantId,
      userIds: [urduParent.user.id, englishParent.user.id],
      template: tpl("homework.assigned", { subject: "Science", title: "Read chapter 3", dueAt: "2027-01-06T11:30:00.000Z" }),
      type: "HOMEWORK",
      data: { kind: "homework", homeworkId: "h1" },
    });
    expect(notifyLog[0]).toMatchObject({ title: "New homework: Science", body: "Read chapter 3 — due Wed 6 Jan, 4:30 PM" });
    const rows = await prisma.notification.findMany({ where: { tenantId, type: "HOMEWORK", userId: { in: [urduParent.user.id, englishParent.user.id] } } });
    expect(rows.find((r) => r.userId === urduParent.user.id)!.title).toBe("نیا ہوم ورک: سائنس");
    expect(rows.find((r) => r.userId === englishParent.user.id)!.title).toBe("New homework: Science");
  });

  it("the in-app list never shows a raw template key", async () => {
    const res = await request(app).get("/api/v1/notifications").set(urduParent.auth);
    expect(res.status).toBe(200);
    for (const n of res.body.data) {
      expect(n.title).not.toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      expect(n.body).not.toMatch(/^[a-z]+\.[a-zA-Z]+$/);
    }
  });
});

describe("i18n: API error messages", () => {
  let urduUser: Session;
  let englishUser: Session;

  beforeAll(async () => {
    urduUser = await loginAs("PARENT", { language: "ur" } as any);
    englishUser = await loginAs("PARENT", { tenant: urduUser.tenant, tenantId: urduUser.tenant.id, language: "en" } as any);
  });

  it("an Urdu request gets an Urdu message; the code stays the same", async () => {
    const ur = await request(app).get("/api/v1/notifications").set("Accept-Language", "ur");
    expect(ur.status).toBe(401);
    expect(ur.body.error.code).toBe("AUTH_NO_TOKEN");
    expect(ur.body.message).toBe("براہِ کرم لاگ اِن کریں۔");
    expect(ur.headers["content-language"]).toBe("ur");

    const en = await request(app).get("/api/v1/notifications");
    expect(en.body.error.code).toBe("AUTH_NO_TOKEN");
    expect(en.body.message).toBe("Access token required");
  });

  it("a signed-in user's saved language is used when the request does not say", async () => {
    const res = await request(app).get("/api/v1/notifications?limit=5000").set(urduUser.auth);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.message).toBe("براہِ کرم نشان زدہ خانے درست کریں۔");
    expect(res.body.error.details.limit[0]).toMatch(URDU);

    const en = await request(app).get("/api/v1/notifications?limit=5000").set(englishUser.auth);
    expect(en.body.message).toBe("Validation failed");
    expect(en.body.error.details.limit[0]).toMatch(/^Number must be less than or equal to/);
  });

  it("the app's header wins over the saved language (and never changes it)", async () => {
    const res = await request(app).get("/api/v1/notifications?limit=5000").set(urduUser.auth).set("Accept-Language", "en");
    expect(res.body.message).toBe("Validation failed");
    const viaBrowserList = await request(app).get("/api/v1/notifications?limit=5000").set(englishUser.auth).set("Accept-Language", "ur-PK,ur;q=0.9,en;q=0.8");
    expect(viaBrowserList.body.message).toMatch(URDU);
    expect((await prisma.user.findUnique({ where: { id: urduUser.user.id }, select: { language: true } }))!.language).toBe("ur");
  });

  it("switching language in the app saves it, and the next notification follows it", async () => {
    const put = await request(app).put("/api/v1/users/me/preferences").set(englishUser.auth).send({ language: "ur" });
    expect(put.status).toBe(200);
    const { notifications } = await notify({ tenantId: englishUser.tenant.id, recipientIds: [englishUser.user.id], template: tpl("canteen.orderReady", { order: "ORD-7" }), type: "FEE_DUE" });
    expect(notifications[0].title).toBe("لنچ تیار ہے");
    await request(app).put("/api/v1/users/me/preferences").set(englishUser.auth).send({ language: "en" });
  });

  it("not found, forbidden and unknown endpoints are Urdu too", async () => {
    const nf = await request(app).patch("/api/v1/notifications/00000000-0000-4000-8000-000000000000/read").set(urduUser.auth);
    expect(nf.status).toBe(404);
    expect(nf.body.message).toMatch(URDU);
    const forbidden = await request(app).get("/api/v1/principal/dashboard").set(urduUser.auth);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("RBAC_FORBIDDEN");
    expect(forbidden.body.message).toBe("آپ کو یہ کام کرنے کی اجازت نہیں۔");
    const missing = await request(app).get("/api/v1/no-such-thing").set("Accept-Language", "ur");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("ENDPOINT_NOT_FOUND");
    expect(missing.body.message).toBe("یہ سہولت موجود نہیں۔");
  });

  it("messages with numbers, wait times and dates are translated with their values", () => {
    expect(localizeErrorMessage({ message: "Amount exceeds the balance (Rs. 4,500)", code: "OVERPAYMENT", status: 400 }, "ur")).toBe("رقم باقی واجبات (4,500 روپے) سے زیادہ ہے۔");
    expect(localizeErrorMessage({ message: "Please wait 45 seconds before requesting a new code", code: "OTP_COOLDOWN", status: 429, details: { retryAfterSeconds: 45 } }, "ur")).toBe("نیا کوڈ 45 سیکنڈ بعد منگوائیں۔");
    expect(localizeErrorMessage({ message: "You can join from Wed 6 Jan, 4:20 PM", code: "LIVE_CLASS_NOT_OPEN", status: 409, details: { opensAt: "2027-01-06T11:20:00.000Z" } }, "ur")).toBe("آپ بدھ 6 جنوری، شام 4:20 سے شامل ہو سکیں گے۔");
    expect(localizeErrorMessage({ message: "Meetings can be cancelled until 24 hours before. Please contact the school.", code: "PTM_CUTOFF_PASSED", status: 409 }, "ur")).toMatch(/^ملاقات 24 گھنٹے پہلے تک منسوخ/);
    expect(localizeErrorMessage({ message: "Too many requests. Please slow down and try again shortly.", code: "RATE_LIMITED", status: 429 }, "ur")).toMatch(URDU);
    // unknown message: the code's text, then the status
    expect(localizeErrorMessage({ message: "Something brand new", code: "FEATURE_NOT_IN_PLAN", status: 402 }, "ur")).toBe("اس سہولت کے لیے Acadivo کا بامعاوضہ پلان درکار ہے۔");
    expect(localizeErrorMessage({ message: "Something brand new", code: "SOME_NEW_CODE", status: 409 }, "ur")).toMatch(URDU);
    // English is never touched
    expect(localizeErrorMessage({ message: "Something brand new", code: "X", status: 400 }, "en")).toBe("Something brand new");
  });

  it("timetable clash lines are Urdu for an Urdu reader; the clash type and the school's own names stay", () => {
    const details = {
      "entries.0": [
        "SECTION_SLOT: Monday period 1 is already taken for this section by Class 5-A Mathematics (Ayesha Khan)",
        "TEACHER_BUSY: Teacher already has Class 6-B English (Bilal Ahmed) on Monday 08:00-08:40",
        "ROOM_BUSY: Room R-12 is booked for entry #2 on Friday 09:00-09:40",
      ],
    };
    const ur = localizeDetails("TIMETABLE_CLASH", details, "ur") as Record<string, string[]>;
    const [slot, teacher, room] = ur["entries.0"];
    expect(slot).toMatch(/^SECTION_SLOT: پیر کا پیریڈ 1 /);
    expect(slot).toContain("Class 5-A Mathematics (Ayesha Khan)");
    expect(teacher).toMatch(/^TEACHER_BUSY: استاد پیر کو /);
    expect(teacher).toContain("08:00–08:40");
    expect(room).toMatch(/^ROOM_BUSY: کمرہ /);
    expect(room).toContain("جمعہ");
    expect(room).toContain("اندراج 2");
    for (const line of [slot, teacher, room]) expect(line.replace(/^[A-Z_]+: /, "")).not.toMatch(/\b(period|already|Teacher|Room|booked|Monday|Friday|entry)\b/);
    // English readers get the lines untouched
    expect(localizeDetails("TIMETABLE_CLASH", details, "en")).toBe(details);
    expect(localizeClashLine("Teacher is not active")).toBe("یہ استاد فعال نہیں۔");
    expect(localizeClashLine("Class 5-A has overlapping periods on Tuesday")).toMatch(/منگل کے پیریڈ/);
    expect(localizeClashLine("Something new")).toBe("Something new");
  });

  it("common field messages have Urdu versions", () => {
    expect(localizeFieldMessage("Required")).toBe("یہ خانہ ضروری ہے۔");
    expect(localizeFieldMessage("String must contain at least 8 character(s)")).toBe("کم از کم 8 حروف درج کریں۔");
    expect(localizeFieldMessage("String must contain at most 100 character(s)")).toBe("زیادہ سے زیادہ 100 حروف استعمال کریں۔");
    expect(localizeFieldMessage("Invalid email")).toBe("درست ای میل ایڈریس درج کریں۔");
    expect(localizeFieldMessage("Invalid date")).toBe("درست تاریخ منتخب کریں۔");
    expect(localizeFieldMessage("A valid Pakistani mobile number is required")).toMatch(/0300-1234567/);
    expect(localizeFieldMessage("Invalid enum value. Expected 'A' | 'B', received 'C'")).toMatch(URDU);
    expect(localizeFieldMessage("Some custom words")).toBe("Some custom words");
  });

  it("every fixed error message thrown in src/ has an Urdu translation", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ts = require("typescript") as typeof import("typescript");
    const root = path.resolve(__dirname, "../../src");
    const missing: string[] = [];
    const DEFAULTS = new Set(["badRequest", "unauthorized", "forbidden", "notFound", "conflict", "tooManyRequests", "unprocessable", "internal"]);
    const walk = (dir: string) => {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) scan(p);
      }
    };
    const scan = (file: string) => {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (n: import("typescript").Node) => {
        let arg: import("typescript").Expression | undefined;
        if (ts.isNewExpression(n) && n.expression.getText(sf) === "ApiError") arg = n.arguments?.[0];
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.getText(sf) === "ApiError" && DEFAULTS.has(n.expression.name.text)) arg = n.arguments[0];
        if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) && !URDU_ERROR_MESSAGES[arg.text]) {
          missing.push(`${path.relative(root, file)}: ${arg.text}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    };
    walk(root);
    expect(missing).toEqual([]);
  });
});

describe("well-known names inside an Urdu notification", () => {
  it("subjects and classes read in Urdu; unknown names and English texts stay as typed", () => {
    const hw = (subject: string, lang: "en" | "ur") => renderTemplate({ key: "homework.assigned", params: { subject, title: "Ex 4.2", dueAt: "2027-01-02T15:00:00.000Z" } }, lang).title;
    expect(hw("Mathematics", "ur")).toBe("نیا ہوم ورک: ریاضی");
    expect(hw("Pak. Studies", "ur")).toBe("نیا ہوم ورک: مطالعہ پاکستان");
    expect(hw("Robotics", "ur")).toBe("نیا ہوم ورک: Robotics");
    expect(hw("Mathematics", "en")).toBe("New homework: Mathematics");
    const tt = renderTemplate({ key: "timetable.changedSeveral", params: { sections: "Class 5-A, Class 8-A", count: 3 } }, "ur").body;
    expect(tt).toContain("کلاس 5-A");
    expect(tt).toContain("کلاس 8-A");
  });
});

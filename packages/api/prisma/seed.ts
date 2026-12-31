/**
 * Acadivo demo seed
 * ─────────────────
 * Creates a complete, realistic demo data set:
 *   • Platform: plans, SYSTEM tenant, super admin SA-0001, super cashier SC-0001, two advertisements
 *   • LHR001  Allama Iqbal Public School, Lahore   (school:  Class 5, 8, 10 — sections A/B)
 *   • KHI001  Quaid-e-Azam Science College, Karachi (college: First/Second Year — Pre-Medical/Pre-Engineering)
 *   Each with principal, administration, cashier, teachers, subjects, timetable, students, parents,
 *   attendance (last 30 days), homework, exams + marks + published results, fees, notices,
 *   messages, Q&A and notifications.
 *
 * ID rule: ROLE-SCHOOLCODE-NNNN; a parent's ID is the child's ID with PRT instead of STD
 * (STD-LHR001-0001 → PRT-LHR001-0001). Siblings share one parent account.
 *
 * Every demo account uses the password  Acadivo@123  (override with SEED_PASSWORD).
 *
 * Phase 2 demo data (prisma/seed.phase2.ts): van driver DRV-… with vehicle/route/stops/riders,
 * alumni ALM-… with profiles/events/jobs, library, canteen, a PTM day with a booking and upcoming
 * live classes. Plans: LHR001 on STANDARD (bought by bank transfer, recorded as an offline payment),
 * KHI001 on FREE; one LHR001 student has the Student AI plan.
 *
 * The seed WIPES all existing data first. With NODE_ENV=production it refuses to run unless the
 * command line says --force-demo (a demo/staging server), and even then it refuses a database that
 * holds any institution other than the demo ones.
 *
 *   npm run db:seed                                   (from packages/api, development)
 *   npm run db:seed -- --force-demo                   (demo server, NODE_ENV=production)
 *   node dist/prisma/seed.js --force-demo             (inside the API Docker image)
 */

import "../src/config/env";
import bcrypt from "bcryptjs";
import { AttendanceStatus, FeeStatus, Prisma, PrismaClient, TenantType, UserGender, UserRole } from "@prisma/client";
import { generateUniqueId, parentIdFromStudentId } from "../src/utils/idGenerator";
import { protectCnic } from "../src/modules/auth/identity.utils";
import { seedPhase2, Phase2Summary } from "./seed.phase2";
import { schoolDateKey } from "../src/modules/academic-common/dates";

const prisma = new PrismaClient();

export const DEMO_PASSWORD = process.env.SEED_PASSWORD || "Acadivo@123";
const ACADEMIC_YEAR = "2026-2027";
const DAY = 86400000;

// ── Deterministic randomness (same data on every run) ──
let seedState = 20261222;
function rand(): number {
  seedState |= 0;
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const between = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;

// ── Dates (calendar days stored as UTC midnight) ──
function today(): Date {
  const pk = new Date(Date.now() + 5 * 3600000);
  return new Date(Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth(), pk.getUTCDate()));
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const isSchoolDay = (d: Date) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6; // Mon–Fri

/**
 * A few real-looking upcoming holidays: the next national days (at least two days away) and a
 * one-week term break three to four weeks ahead, Monday to Friday. No two share a day.
 */
export function upcomingDemoHolidays(from: Date): Array<{ name: string; startDate: Date; endDate: Date }> {
  const FIXED: Array<[number, number, string]> = [
    [2, 5, "Kashmir Day"],
    [3, 23, "Pakistan Day"],
    [5, 1, "Labour Day"],
    [8, 14, "Independence Day"],
    [11, 9, "Iqbal Day"],
    [12, 25, "Quaid-e-Azam Day"],
  ];
  const earliest = addDays(from, 2);
  const national = FIXED.map(([m, d, name]) => {
    let day = new Date(Date.UTC(from.getUTCFullYear(), m - 1, d));
    if (day < earliest) day = new Date(Date.UTC(from.getUTCFullYear() + 1, m - 1, d));
    return { name, startDate: day, endDate: day };
  })
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
    .slice(0, 3);
  let monday = addDays(from, 21);
  while (monday.getUTCDay() !== 1) monday = addDays(monday, 1);
  const termBreak = { name: "Term break", startDate: monday, endDate: addDays(monday, 4) };
  const clashes = national.some((h) => h.startDate <= termBreak.endDate && h.endDate >= termBreak.startDate);
  return [...(clashes ? [] : [termBreak]), ...national].sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
}

function gradeFor(pct: number): string {
  if (pct >= 90) return "A+";
  if (pct >= 80) return "A";
  if (pct >= 70) return "B";
  if (pct >= 60) return "C";
  if (pct >= 50) return "D";
  if (pct >= 33) return "E";
  return "F";
}

const GRADES = [
  { grade: "A+", minPercentage: 90, maxPercentage: 100, gpa: 4.0, remarks: "Outstanding" },
  { grade: "A", minPercentage: 80, maxPercentage: 89.99, gpa: 3.7, remarks: "Excellent" },
  { grade: "B", minPercentage: 70, maxPercentage: 79.99, gpa: 3.0, remarks: "Very good" },
  { grade: "C", minPercentage: 60, maxPercentage: 69.99, gpa: 2.0, remarks: "Good" },
  { grade: "D", minPercentage: 50, maxPercentage: 59.99, gpa: 1.0, remarks: "Fair" },
  { grade: "E", minPercentage: 33, maxPercentage: 49.99, gpa: 0.5, remarks: "Pass" },
  { grade: "F", minPercentage: 0, maxPercentage: 32.99, gpa: 0.0, remarks: "Fail" },
];

const BOY_NAMES = ["Ali", "Ahmed", "Hamza", "Bilal", "Usman", "Hassan", "Zain", "Saad", "Daniyal", "Fahad", "Ibrahim", "Taha", "Rayyan", "Shayan", "Moiz", "Arham"];
const GIRL_NAMES = ["Ayesha", "Fatima", "Zainab", "Maryam", "Hira", "Sana", "Noor", "Amna", "Iqra", "Laiba", "Mahnoor", "Anaya", "Eman", "Hania", "Rida", "Zoya"];
const FATHER_NAMES = ["Imran", "Tariq", "Khalid", "Asif", "Nadeem", "Shahid", "Javed", "Rashid", "Kamran", "Naveed", "Faisal", "Waqar", "Salman", "Adnan", "Irfan", "Zahid"];
const SURNAMES = ["Khan", "Ahmed", "Malik", "Hussain", "Sheikh", "Butt", "Chaudhry", "Qureshi", "Siddiqui", "Raza", "Iqbal", "Mirza", "Abbasi", "Farooqi", "Baig", "Ansari"];

interface SchoolSpec {
  code: string;
  name: string;
  type: TenantType;
  city: string;
  province: string;
  address: string;
  phone: string;
  email: string;
  phoneBlock: string; // unique digits used to build phone numbers
  plan: "FREE" | "STANDARD" | "PREMIUM";
  principal: { firstName: string; lastName: string; gender: UserGender };
  admin: { firstName: string; lastName: string; gender: UserGender };
  teachers: Array<{ firstName: string; lastName: string; gender: UserGender; subject: string; qualifications: string }>;
  subjects: Array<{ name: string; code: string }>;
  classes: Array<{ name: string; grade: string; sections: string[]; fee: number; skip?: Record<string, string> }>;
  studentsPerSection: number;
}

const SCHOOLS: SchoolSpec[] = [
  {
    code: "LHR001",
    name: "Allama Iqbal Public School",
    type: "SCHOOL",
    city: "Lahore",
    province: "Punjab",
    address: "45-B, Main Boulevard, Gulberg III, Lahore",
    phone: "+924235870001",
    email: "info@aips.edu.pk",
    phoneBlock: "11",
    plan: "STANDARD",
    principal: { firstName: "Farah", lastName: "Naqvi", gender: "FEMALE" },
    admin: { firstName: "Rizwan", lastName: "Akhtar", gender: "MALE" },
    teachers: [
      { firstName: "Sadia", lastName: "Malik", gender: "FEMALE", subject: "English", qualifications: "M.A. English, B.Ed" },
      { firstName: "Muhammad", lastName: "Aslam", gender: "MALE", subject: "Urdu", qualifications: "M.A. Urdu, B.Ed" },
      { firstName: "Ayesha", lastName: "Siddiqui", gender: "FEMALE", subject: "Mathematics", qualifications: "M.Sc. Mathematics" },
      { firstName: "Kashif", lastName: "Mehmood", gender: "MALE", subject: "Science", qualifications: "M.Sc. Physics, B.Ed" },
      { firstName: "Hafiz", lastName: "Abdullah", gender: "MALE", subject: "Islamiyat", qualifications: "M.A. Islamic Studies" },
      { firstName: "Nida", lastName: "Farooq", gender: "FEMALE", subject: "Computer Science", qualifications: "BS Computer Science" },
    ],
    subjects: [
      { name: "English", code: "ENG" },
      { name: "Urdu", code: "URD" },
      { name: "Mathematics", code: "MATH" },
      { name: "Science", code: "SCI" },
      { name: "Islamiyat", code: "ISL" },
      { name: "Computer Science", code: "CS" },
    ],
    classes: [
      { name: "Class 5", grade: "5", sections: ["A", "B"], fee: 4500 },
      { name: "Class 8", grade: "8", sections: ["A", "B"], fee: 5500 },
      { name: "Class 10", grade: "10", sections: ["A", "B"], fee: 6500 },
    ],
    studentsPerSection: 5,
  },
  {
    code: "KHI001",
    name: "Quaid-e-Azam Science College",
    type: "COLLEGE",
    city: "Karachi",
    province: "Sindh",
    address: "Plot 12, Block 5, Gulshan-e-Iqbal, Karachi",
    phone: "+922134980002",
    email: "info@qasc.edu.pk",
    phoneBlock: "22",
    plan: "FREE",
    principal: { firstName: "Anwar", lastName: "Hussain", gender: "MALE" },
    admin: { firstName: "Saima", lastName: "Rehman", gender: "FEMALE" },
    teachers: [
      { firstName: "Rabia", lastName: "Zaidi", gender: "FEMALE", subject: "English", qualifications: "M.Phil English Literature" },
      { firstName: "Shahzad", lastName: "Alam", gender: "MALE", subject: "Urdu", qualifications: "M.A. Urdu" },
      { firstName: "Tariq", lastName: "Jameel", gender: "MALE", subject: "Physics", qualifications: "M.Phil Physics" },
      { firstName: "Uzma", lastName: "Ghani", gender: "FEMALE", subject: "Chemistry", qualifications: "M.Sc. Chemistry" },
      { firstName: "Sara", lastName: "Memon", gender: "FEMALE", subject: "Biology", qualifications: "M.Sc. Zoology" },
      { firstName: "Imtiaz", lastName: "Soomro", gender: "MALE", subject: "Mathematics", qualifications: "M.Sc. Mathematics" },
    ],
    subjects: [
      { name: "English", code: "ENG" },
      { name: "Urdu", code: "URD" },
      { name: "Physics", code: "PHY" },
      { name: "Chemistry", code: "CHEM" },
      { name: "Biology", code: "BIO" },
      { name: "Mathematics", code: "MATH" },
    ],
    classes: [
      { name: "First Year", grade: "11", sections: ["Pre-Medical", "Pre-Engineering"], fee: 8500, skip: { "Pre-Medical": "Mathematics", "Pre-Engineering": "Biology" } },
      { name: "Second Year", grade: "12", sections: ["Pre-Medical", "Pre-Engineering"], fee: 9000, skip: { "Pre-Medical": "Mathematics", "Pre-Engineering": "Biology" } },
    ],
    studentsPerSection: 5,
  },
];

const PERIODS = [
  ["08:00", "08:40"],
  ["08:40", "09:20"],
  ["09:20", "10:00"],
  ["10:30", "11:10"],
  ["11:10", "11:50"],
  ["11:50", "12:30"],
];

async function wipe() {
  // The schema of this connection (DATABASE_URL ?schema=…, "public" by default) — never another one.
  const tables = await prisma.$queryRaw<Array<{ schemaname: string; tablename: string }>>`
    SELECT schemaname::text AS schemaname, tablename::text AS tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.schemaname}"."${t.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

interface Account {
  role: string;
  school: string;
  uniqueId: string;
  name: string;
  phone: string;
  email: string | null;
}

export const DEMO_TENANT_CODES = ["SYSTEM", ...SCHOOLS.map((s) => s.code)];

/**
 * Production guard. The seed deletes everything and creates accounts with one public password, so
 * on NODE_ENV=production it needs --force-demo on the command line (a demo / staging server), and it
 * never wipes a database that holds a real institution (any tenant other than the demo ones).
 */
export class SeedRefused extends Error {}

export async function assertSeedAllowed(db: Pick<PrismaClient, "tenant">, argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.NODE_ENV !== "production") return;
  if (!argv.includes("--force-demo")) {
    throw new SeedRefused(
      "Refusing to run the demo seed with NODE_ENV=production: it deletes ALL data and creates demo accounts with a public password.\n" +
        "Use it only on a separate demo/staging server, and then run it as `npm run db:seed -- --force-demo` (or `node dist/prisma/seed.js --force-demo`).\n" +
        "For a real server create the owner account with `npm run bootstrap:owner` instead."
    );
  }
  const real = await db.tenant.findMany({ where: { code: { notIn: DEMO_TENANT_CODES } }, select: { code: true }, take: 5 });
  if (real.length) {
    throw new SeedRefused(`Refusing to wipe this database: it holds institutions that are not demo data (${real.map((t) => t.code).join(", ")}${real.length === 5 ? ", …" : ""}).`);
  }
}

async function main() {
  await assertSeedAllowed(prisma);
  console.log("🌱 Seeding Acadivo demo data …");
  await wipe();
  const phase2: Array<{ code: string; summary: Phase2Summary }> = [];
  const extras: string[] = [];

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const accounts: Account[] = [];
  const now = new Date();
  const t0 = today();
  let phoneSeq = 0;
  const nextPhone = (block: string) => `+9230${block}${String(++phoneSeq).padStart(6, "0")}`;

  const baseUser = { passwordHash, isActive: true, isVerified: true, passwordSetupRequired: false, passwordChangedAt: addDays(now, -30) };

  // ── Platform plans ──────────────────────────────
  const plans = await Promise.all(
    [
      // Normal use is free on every tier (no practical student/teacher limit: the numbers are abuse ceilings).
      // Paid tiers add premium features (teacher AI, SMS, online classes) and differ by AI model quality.
      { name: "Free", tier: "FREE" as const, sortOrder: 0, maxStudents: 100000, maxTeachers: 10000, maxStorageMb: 5120, smsQuotaMonthly: 0, priceMonthly: 0, priceYearly: 0, maxUsersPerSchool: 110000, description: "Everything a school, college or university needs for daily work — free.", features: ["All daily-work features", "Unlimited students and teachers"] },
      { name: "Basic", tier: "BASIC" as const, sortOrder: 1, maxStudents: 100000, maxTeachers: 10000, maxStorageMb: 20480, smsQuotaMonthly: 500, priceMonthly: 2999, priceYearly: 29990, maxUsersPerSchool: 110000, description: "Adds the AI teaching assistant (basic AI), SMS alerts and online classes.", features: ["Everything in Free", "AI teaching assistant (Basic AI)", "SMS alerts", "Online classes"] },
      { name: "Standard", tier: "STANDARD" as const, sortOrder: 2, maxStudents: 100000, maxTeachers: 10000, maxStorageMb: 51200, smsQuotaMonthly: 2000, priceMonthly: 6999, priceYearly: 69990, maxUsersPerSchool: 110000, description: "A better AI model for the teaching assistant, plus more SMS and storage.", features: ["Everything in Basic", "AI teaching assistant (Standard AI)", "More SMS and storage"] },
      { name: "Premium", tier: "PREMIUM" as const, sortOrder: 3, maxStudents: 100000, maxTeachers: 10000, maxStorageMb: 204800, smsQuotaMonthly: 10000, priceMonthly: 14999, priceYearly: 149990, maxUsersPerSchool: 110000, description: "The best AI model for the teaching assistant, most SMS and storage, priority support.", features: ["Everything in Standard", "AI teaching assistant (Premium AI)", "Priority support"] },
    ].map((p) => prisma.platformPlan.create({ data: p }))
  );
  const planByName = Object.fromEntries(plans.map((p) => [p.name.toUpperCase(), p]));

  // ── SYSTEM tenant + super admin ─────────────────
  const system = await prisma.tenant.create({
    data: {
      name: "Acadivo Platform",
      code: "SYSTEM",
      type: "SCHOOL",
      city: "Islamabad",
      address: "Acadivo HQ",
      phone: "+925100000000",
      email: "platform@acadivo.pk",
      status: "ACTIVE",
      subscriptionPlan: "PREMIUM",
      maxTeachers: 0,
      maxStudents: 0,
    },
  });
  const superAdmin = await prisma.user.create({
    data: {
      ...baseUser,
      uniqueId: await generateUniqueId(prisma, { role: "SUPER_ADMIN" }),
      tenantId: system.id,
      role: "SUPER_ADMIN",
      firstName: "Abdul",
      lastName: "Qadir",
      email: "superadmin@acadivo.pk",
      phone: "+923000000001",
      gender: "MALE",
      city: "Islamabad",
    },
  });
  await prisma.superAdminProfile.create({ data: { userId: superAdmin.id, isOwner: true } });
  await prisma.tenant.update({ where: { id: system.id }, data: { createdBy: superAdmin.id } });
  accounts.push({ role: "SUPER_ADMIN", school: "Platform", uniqueId: superAdmin.uniqueId, name: "Abdul Qadir", phone: superAdmin.phone, email: superAdmin.email });
  // Appointed by the super admin: keeps the accounts of what schools and students buy from Acadivo.
  const superCashier = await prisma.user.create({
    data: {
      ...baseUser,
      uniqueId: await generateUniqueId(prisma, { role: "SUPER_CASHIER" }),
      tenantId: system.id,
      role: "SUPER_CASHIER",
      firstName: "Nadia",
      lastName: "Yousaf",
      email: "cash@acadivo.pk",
      phone: "+923000000002",
      gender: "FEMALE",
      city: "Islamabad",
      createdBy: superAdmin.id,
    },
  });
  accounts.push({ role: "SUPER_CASHIER", school: "Platform", uniqueId: superCashier.uniqueId, name: "Nadia Yousaf", phone: superCashier.phone, email: superCashier.email });

  // ── Schools ─────────────────────────────────────
  for (const spec of SCHOOLS) {
    console.log(`  • ${spec.name} (${spec.code})`);
    const tenant = await prisma.tenant.create({
      data: {
        name: spec.name,
        code: spec.code,
        type: spec.type,
        city: spec.city,
        province: spec.province,
        address: spec.address,
        phone: spec.phone,
        email: spec.email,
        status: "ACTIVE",
        subscriptionPlan: spec.plan,
        subscriptionExpiry: spec.plan === "FREE" ? null : addDays(t0, 240),
        maxTeachers: 100,
        maxStudents: 2000,
        createdBy: superAdmin.id,
      },
    });
    const tenantId = tenant.id;
    if (spec.plan !== "FREE") {
      // Sold before an online gateway exists: a bank transfer recorded by the super admin (manual grant).
      const reference = `HBL-${spec.code}-${t0.getUTCFullYear()}-0001`;
      await prisma.schoolSubscription.create({
        data: { tenantId, planId: planByName[spec.plan].id, status: "ACTIVE", startDate: addDays(t0, -125), endDate: addDays(t0, 240), amountPaid: planByName[spec.plan].priceYearly, paymentMethod: "BANK_TRANSFER", paymentReference: reference, autoRenew: true, createdBy: superAdmin.id },
      });
      await prisma.billingPayment.create({
        data: { tenantId, payerId: superAdmin.id, recordedBy: superAdmin.id, kind: "INSTITUTION", tier: spec.plan, amount: planByName[spec.plan].priceYearly, status: "COMPLETED", gateway: "OFFLINE", method: "BANK_TRANSFER", reference, transactionId: reference, note: "Yearly plan, paid by bank transfer", paidAt: addDays(now, -125), createdAt: addDays(now, -125) },
      });
    }

    const mkUser = async (role: UserRole, d: { firstName: string; lastName: string; gender?: UserGender | null; email?: string | null; phone?: string; dateOfBirth?: Date; cnic?: string; uniqueId?: string; address?: string }) => {
      const uniqueId = d.uniqueId ?? (await generateUniqueId(prisma, { role, tenantId, schoolCode: spec.code }));
      const user = await prisma.user.create({
        data: {
          ...baseUser,
          uniqueId,
          tenantId,
          role,
          firstName: d.firstName,
          lastName: d.lastName,
          gender: d.gender ?? null,
          email: d.email ?? null,
          phone: d.phone ?? nextPhone(spec.phoneBlock),
          dateOfBirth: d.dateOfBirth ?? null,
          address: d.address ?? null,
          city: spec.city,
          ...(d.cnic ? protectCnic(d.cnic) : {}),
          createdBy: superAdmin.id,
        },
      });
      return user;
    };
    const domain = spec.email.split("@")[1];

    // Principal + administration
    const principal = await mkUser("PRINCIPAL", { ...spec.principal, email: `principal@${domain}`, cnic: `35202${spec.phoneBlock}000001` });
    await prisma.principal.create({ data: { userId: principal.id, tenantId, qualifications: "M.Phil Education", experience: 18, joiningDate: new Date("2015-04-01") } });
    accounts.push({ role: "PRINCIPAL", school: spec.code, uniqueId: principal.uniqueId, name: `${principal.firstName} ${principal.lastName}`, phone: principal.phone, email: principal.email });

    const admin = await mkUser("ADMIN", { ...spec.admin, email: `admin@${domain}` });
    await prisma.schoolAdmin.create({ data: { userId: admin.id, tenantId, department: "Administration", joiningDate: new Date("2018-08-15") } });
    accounts.push({ role: "ADMIN", school: spec.code, uniqueId: admin.uniqueId, name: `${admin.firstName} ${admin.lastName}`, phone: admin.phone, email: admin.email });

    // Settings + grading scheme
    await prisma.setting.createMany({
      data: [
        { tenantId, key: "academic_year", value: ACADEMIC_YEAR, category: "ACADEMIC", description: "Current academic year" },
        { tenantId, key: "school_days", value: "MON,TUE,WED,THU,FRI", category: "ACADEMIC", description: "Working days" },
        { tenantId, key: "passing_percentage", value: "33", category: "ACADEMIC", description: "Minimum passing percentage" },
        { tenantId, key: "fee_due_day", value: "10", category: "FEE", description: "Day of month when fee is due" },
        { tenantId, key: "late_fee_per_day", value: "50", category: "FEE", description: "Late fee per day (PKR)" },
      ],
    });
    const gradingScheme = await prisma.gradingScheme.create({ data: { tenantId, name: "Standard grading", isDefault: true, grades: GRADES, academicYear: ACADEMIC_YEAR } });

    // Subjects
    const subjects = await Promise.all(spec.subjects.map((s) => prisma.subject.create({ data: { tenantId, name: s.name, code: s.code, creditHours: 3 } })));
    const subjectByName = Object.fromEntries(subjects.map((s) => [s.name, s]));

    // Teachers
    const teachers: Array<{ id: string; uniqueId: string; subject: string; name: string }> = [];
    for (let i = 0; i < spec.teachers.length; i++) {
      const t = spec.teachers[i];
      const user = await mkUser("TEACHER", { firstName: t.firstName, lastName: t.lastName, gender: t.gender, email: `${t.firstName}.${t.lastName}@${domain}`.toLowerCase() });
      await prisma.teacher.create({
        data: { userId: user.id, tenantId, employeeId: `EMP-${String(i + 1).padStart(3, "0")}`, qualifications: t.qualifications, specialization: t.subject, experience: between(3, 15), joiningDate: new Date(`20${between(16, 23)}-0${between(1, 9)}-01`) },
      });
      teachers.push({ id: user.id, uniqueId: user.uniqueId, subject: t.subject, name: `${t.firstName} ${t.lastName}` });
      if (i < 2) accounts.push({ role: "TEACHER", school: spec.code, uniqueId: user.uniqueId, name: `${t.firstName} ${t.lastName} (${t.subject})`, phone: user.phone, email: user.email });
    }
    const teacherBySubject = Object.fromEntries(teachers.map((t) => [t.subject, t]));

    // Classes, sections, assignments, timetable
    interface SectionCtx {
      classId: string;
      className: string;
      sectionId: string;
      sectionName: string;
      subjectNames: string[];
      classTeacherId: string;
      fee: number;
      index: number;
    }
    const sectionsCtx: SectionCtx[] = [];
    let sectionIndex = 0;
    let classTeacherCursor = 0;
    for (const c of spec.classes) {
      const cls = await prisma.class.create({ data: { tenantId, name: c.name, grade: c.grade, academicYear: ACADEMIC_YEAR, capacity: 80, roomNumber: `R-${c.grade}` } });
      for (const sName of c.sections) {
        const section = await prisma.section.create({ data: { tenantId, classId: cls.id, name: sName, capacity: 40, roomNumber: `R-${c.grade}${sName[0]}` } });
        const subjectNames = spec.subjects.map((s) => s.name).filter((n) => n !== c.skip?.[sName]);
        const classTeacher = teachers[classTeacherCursor % teachers.length];
        classTeacherCursor++;
        sectionsCtx.push({ classId: cls.id, className: c.name, sectionId: section.id, sectionName: sName, subjectNames, classTeacherId: classTeacher.id, fee: c.fee, index: sectionIndex++ });

        await prisma.teacherSubject.createMany({
          data: subjectNames.map((n) => ({ tenantId, teacherId: teacherBySubject[n].id, subjectId: subjectByName[n].id, classId: cls.id, sectionId: section.id, academicYear: ACADEMIC_YEAR })),
        });
      }
    }
    // One class teacher per class (Teacher.assignedClassId is unique): first section's teacher.
    const seenClass = new Set<string>();
    for (const s of sectionsCtx) {
      if (seenClass.has(s.classId)) continue;
      seenClass.add(s.classId);
      await prisma.teacher.update({ where: { userId: s.classTeacherId }, data: { isClassTeacher: true, assignedClassId: s.classId, assignedSectionId: s.sectionId } });
    }

    // Timetable: Latin-square rotation → a teacher is never in two rooms in the same period.
    const allSubjectNames = spec.subjects.map((s) => s.name);
    const schedule: Prisma.ClassScheduleCreateManyInput[] = [];
    for (const s of sectionsCtx) {
      for (let day = 1; day <= 5; day++) {
        for (let p = 0; p < PERIODS.length; p++) {
          const subjectName = allSubjectNames[(p + day + s.index) % allSubjectNames.length];
          if (!s.subjectNames.includes(subjectName)) continue; // free period
          schedule.push({ tenantId, classId: s.classId, sectionId: s.sectionId, subjectId: subjectByName[subjectName].id, teacherId: teacherBySubject[subjectName].id, dayOfWeek: day, periodNumber: p + 1, startTime: PERIODS[p][0], endTime: PERIODS[p][1], roomNumber: `R-${s.index + 1}`, academicYear: ACADEMIC_YEAR });
        }
      }
    }
    await prisma.classSchedule.createMany({ data: schedule });

    // Students + parents
    interface StudentCtx {
      id: string;
      uniqueId: string;
      name: string;
      firstName: string;
      section: SectionCtx;
      parentId: string;
    }
    const students: StudentCtx[] = [];
    let roll = 100;
    let lastParent: { id: string; surname: string; fatherName: string; phone: string } | null = null;
    for (const s of sectionsCtx) {
      for (let i = 0; i < spec.studentsPerSection; i++) {
        const isBoy = rand() < 0.5;
        // Every 7th student is a sibling of the previous one (same parent account, linked by phone).
        const sibling: boolean = lastParent !== null && students.length % 7 === 6;
        const surname: string = sibling ? lastParent!.surname : pick(SURNAMES);
        const fatherName: string = sibling ? lastParent!.fatherName : pick(FATHER_NAMES);
        const firstName = pick(isBoy ? BOY_NAMES : GIRL_NAMES);
        const age = Number(spec.classes.find((c) => c.name === s.className)!.grade) + 5;

        const student = await mkUser("STUDENT", {
          firstName,
          lastName: surname,
          gender: isBoy ? "MALE" : "FEMALE",
          dateOfBirth: new Date(Date.UTC(t0.getUTCFullYear() - age, between(0, 11), between(1, 28))),
          address: `House ${between(1, 250)}, Street ${between(1, 40)}, ${spec.city}`,
        });
        await prisma.student.create({
          data: { userId: student.id, tenantId, rollNumber: String(++roll), admissionNumber: `ADM-${spec.code}-${roll}`, classId: s.classId, sectionId: s.sectionId, admissionDate: new Date("2026-04-01"), bloodGroup: pick(["A+", "B+", "O+", "AB+", "O-"]) },
        });

        let parentId: string;
        if (sibling) {
          parentId = lastParent!.id;
        } else {
          const parent = await mkUser("PARENT", { firstName: fatherName, lastName: surname, gender: "MALE", uniqueId: parentIdFromStudentId(student.uniqueId) });
          await prisma.parent.create({ data: { userId: parent.id, tenantId, occupation: pick(["Businessman", "Engineer", "Doctor", "Teacher", "Government officer", "Shopkeeper", "Banker"]), emergencyContact: parent.phone, emergencyRelation: "FATHER" } });
          parentId = parent.id;
          lastParent = { id: parent.id, surname, fatherName, phone: parent.phone };
          if (students.length < 2) accounts.push({ role: "PARENT", school: spec.code, uniqueId: parent.uniqueId, name: `${fatherName} ${surname} (parent of ${firstName})`, phone: parent.phone, email: null });
        }
        await prisma.studentParent.create({ data: { tenantId, studentId: student.id, parentId, relation: "FATHER", isPrimary: true, isEmergencyContact: true } });
        if (students.length < 2) accounts.push({ role: "STUDENT", school: spec.code, uniqueId: student.uniqueId, name: `${firstName} ${surname} (${s.className}-${s.sectionName})`, phone: student.phone, email: null });
        students.push({ id: student.id, uniqueId: student.uniqueId, name: `${firstName} ${surname}`, firstName, section: s, parentId });
      }
    }

    // Attendance: last 30 days, Mon–Fri. The 3rd student has been absent for the last 3 school days.
    const schoolDays: Date[] = [];
    for (let d = 30; d >= 0; d--) {
      const day = addDays(t0, -d);
      if (isSchoolDay(day)) schoolDays.push(day);
    }
    const lastThree = new Set(schoolDays.slice(-3).map((d) => d.getTime()));
    const attendance: Prisma.AttendanceCreateManyInput[] = [];
    students.forEach((st, idx) => {
      for (const day of schoolDays) {
        let status: AttendanceStatus = "PRESENT";
        const r = rand();
        if (idx === 2 && lastThree.has(day.getTime())) status = "ABSENT";
        else if (idx === 2) status = "PRESENT";
        else if (r < 0.04) status = "ABSENT";
        else if (r < 0.07) status = "LATE";
        else if (r < 0.09) status = "LEAVE";
        attendance.push({ tenantId, studentId: st.id, classId: st.section.classId, sectionId: st.section.sectionId, date: day, periodNumber: 0, status, markedBy: st.section.classTeacherId, method: "MANUAL", remarks: status === "LEAVE" ? "Leave application approved" : null });
      }
    });
    await prisma.attendance.createMany({ data: attendance });

    // Homework (3 per section) + submissions
    for (const s of sectionsCtx) {
      const sectionStudents = students.filter((st) => st.section.sectionId === s.sectionId);
      const specs = [
        { subject: s.subjectNames[0], title: "Essay: My favourite season", description: "Write a 200-word essay. Pay attention to tenses and punctuation.", due: -3, graded: true },
        { subject: s.subjectNames[2], title: "Exercise 4.2 — Questions 1 to 10", description: "Solve all questions in your notebook and upload a clear photo.", due: 2, graded: false },
        { subject: s.subjectNames[3], title: "Chapter 5 review questions", description: "Answer the short questions at the end of Chapter 5.", due: 5, graded: false },
      ];
      for (const h of specs) {
        const teacher = teacherBySubject[h.subject];
        const hw = await prisma.homework.create({
          data: { tenantId, teacherId: teacher.id, classId: s.classId, sectionId: s.sectionId, subjectId: subjectByName[h.subject].id, title: h.title, description: h.description, dueDate: addDays(t0, h.due), maxMarks: 10, status: "ACTIVE", createdAt: addDays(now, h.due - 5) },
        });
        const subs: Prisma.HomeworkSubmissionCreateManyInput[] = [];
        sectionStudents.forEach((st, i) => {
          if (h.graded) {
            if (i === sectionStudents.length - 1) return; // one student never submitted
            const late = i === 1;
            subs.push({ tenantId, homeworkId: hw.id, studentId: st.id, submissionText: "Completed. Please find my work attached.", submittedAt: addDays(now, h.due - (late ? -1 : 1)), status: "GRADED", marks: between(6, 10), feedback: pick(["Well done!", "Good effort — improve handwriting.", "Excellent work.", "Revise the grammar rules."]), gradedBy: teacher.id, gradedAt: addDays(now, h.due + 1) });
          } else if (h.due === 2 && i < 2) {
            subs.push({ tenantId, homeworkId: hw.id, studentId: st.id, submissionText: "Solved all questions.", submittedAt: addDays(now, -1), status: "SUBMITTED" });
          }
        });
        if (subs.length) await prisma.homeworkSubmission.createMany({ data: subs });
      }
    }

    // Exams, marks and published first-term results
    for (const s of sectionsCtx) {
      const sectionStudents = students.filter((st) => st.section.sectionId === s.sectionId);
      const totals = new Map<string, { obtained: number; total: number; details: Array<{ subjectId: string; obtained: number }> }>();
      for (const subjectName of s.subjectNames) {
        const subject = subjectByName[subjectName];
        let exam = await prisma.exam.findFirst({ where: { tenantId, classId: s.classId, subjectId: subject.id, type: "MIDTERM" } });
        if (!exam) {
          exam = await prisma.exam.create({
            data: { tenantId, name: `Mid-Term — ${subjectName}`, type: "MIDTERM", classId: s.classId, subjectId: subject.id, startDate: addDays(t0, -40), endDate: addDays(t0, -40), maxMarks: 100, passingMarks: 33, weightage: 40, term: "FIRST", status: "COMPLETED", academicYear: ACADEMIC_YEAR },
          });
        }
        const marks: Prisma.MarkCreateManyInput[] = sectionStudents.map((st) => {
          const obtained = between(38, 97);
          const e = totals.get(st.id) ?? { obtained: 0, total: 0, details: [] };
          e.obtained += obtained;
          e.total += 100;
          e.details.push({ subjectId: subject.id, obtained });
          totals.set(st.id, e);
          return { tenantId, studentId: st.id, subjectId: subject.id, classId: s.classId, sectionId: s.sectionId, teacherId: teacherBySubject[subjectName].id, examId: exam!.id, gradingSchemeId: gradingScheme.id, examType: "MIDTERM", totalMarks: 100, obtainedMarks: obtained, percentage: obtained, grade: gradeFor(obtained), academicYear: ACADEMIC_YEAR };
        });
        await prisma.mark.createMany({ data: marks });
      }
      const ranked = [...totals.entries()].sort((a, b) => b[1].obtained - a[1].obtained);
      for (let i = 0; i < ranked.length; i++) {
        const [studentId, e] = ranked[i];
        const pct = Math.round((e.obtained / e.total) * 10000) / 100;
        await prisma.result.create({
          data: {
            tenantId, studentId, classId: s.classId, sectionId: s.sectionId, academicYear: ACADEMIC_YEAR, term: "FIRST",
            totalMarks: e.total, obtainedMarks: e.obtained, percentage: pct, grade: gradeFor(pct), rank: i + 1,
            status: e.details.every((d) => d.obtained >= 33) ? "PASS" : "FAIL",
            teacherRemarks: pct >= 80 ? "Excellent performance. Keep it up!" : pct >= 60 ? "Good work. Can do even better with regular revision." : "Needs to focus more on studies.",
            isPublished: true, publishedAt: addDays(now, -25), generatedBy: admin.id,
            resultDetails: { create: e.details.map((d) => ({ tenantId, subjectId: d.subjectId, totalMarks: 100, obtainedMarks: d.obtained, grade: gradeFor(d.obtained) })) },
          },
        });
      }
    }

    // Fees: monthly tuition per class; last month mostly paid, this month mixed, one overdue.
    const monthStart = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), 1));
    const prevMonthStart = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() - 1, 1));
    const monthLabel = (d: Date) => d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    // Receipts use the live format RCP-<CODE>-<YYMMDD>-<NNNN>, numbered per Pakistan day (fee.service newReceiptNumber).
    const receiptSeq = new Map<string, number>();
    const receiptFor = (paidDate: Date) => {
      const ymd = new Date(paidDate.getTime() + 5 * 3600_000).toISOString().slice(2, 10).replace(/-/g, "");
      const n = (receiptSeq.get(ymd) ?? 0) + 1;
      receiptSeq.set(ymd, n);
      return `RCP-${spec.code}-${ymd}-${String(n).padStart(4, "0")}`;
    };
    const feeByClass = new Map<string, { id: string; amount: number }>();
    for (const s of sectionsCtx) {
      if (feeByClass.has(s.classId)) continue;
      const fs = await prisma.feeStructure.create({ data: { tenantId, name: `Monthly tuition — ${s.className}`, description: "Monthly tuition fee", classId: s.classId, feeType: "TUITION", amount: s.fee, frequency: "MONTHLY", dueDay: 10, lateFeePerDay: 50, academicYear: ACADEMIC_YEAR } });
      feeByClass.set(s.classId, { id: fs.id, amount: s.fee });
    }
    for (let idx = 0; idx < students.length; idx++) {
      const st = students[idx];
      const fs = feeByClass.get(st.section.classId)!;
      const discount = idx % 9 === 4 ? Math.round(fs.amount * 0.1) : 0; // 10% sibling / merit discount for some
      const payable = fs.amount - discount;
      for (const [start, isCurrent] of [[prevMonthStart, false], [monthStart, true]] as Array<[Date, boolean]>) {
        const dueDate = addDays(start, 9);
        let status: FeeStatus = "PAID";
        let paid = payable;
        if (isCurrent) {
          const r = idx % 5;
          if (r === 0) { status = "UNPAID"; paid = 0; }
          else if (r === 1) { status = "PARTIAL"; paid = Math.round(payable / 2); }
        } else if (idx === 3) { status = "OVERDUE"; paid = 0; }
        const paidDate = paid > 0 ? addDays(dueDate, -between(1, 6)) : null;
        const record = await prisma.feeRecord.create({
          data: {
            tenantId, studentId: st.id, feeStructureId: fs.id, amount: fs.amount,
            discountAmount: discount || null, discountReason: discount ? "10% sibling discount" : null,
            finalAmount: payable, paidAmount: paid, balance: payable - paid, status, dueDate,
            paidDate,
            paymentMethod: paid > 0 ? pick(["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA"] as const) : null,
            receiptNumber: paidDate ? receiptFor(paidDate) : null,
            period: start.toISOString().slice(0, 7),
            remarks: `Tuition fee for ${monthLabel(start)}`,
          },
        });
        if (paid > 0) {
          await prisma.feePayment.create({
            data: { tenantId, feeRecordId: record.id, studentId: st.id, amount: paid, method: record.paymentMethod!, status: "COMPLETED", receiptNumber: record.receiptNumber, paidAt: record.paidDate, receivedBy: admin.id, remarks: status === "PARTIAL" ? "Part payment" : "Paid in full" },
          });
        }
      }
      if (discount) {
        await prisma.feeDiscount.create({ data: { tenantId, studentId: st.id, feeStructureId: fs.id, amount: discount, percentage: 10, reason: "Sibling discount", approvedBy: principal.id, effectiveDate: new Date("2026-04-01") } });
      }
    }
    // Live payments made later the same day continue the seeded numbering.
    for (const [prefix, lastValue] of receiptSeq) {
      await prisma.idCounter.upsert({ where: { scope_prefix: { scope: `RCP:${tenantId}`, prefix } }, create: { scope: `RCP:${tenantId}`, prefix, lastValue }, update: { lastValue } });
    }

    // Noticeboard
    await prisma.announcement.createMany({
      data: [
        { tenantId, postedBy: principal.id, title: "Winter vacation schedule", content: `Winter vacation will be observed from 25 December to 5 January. ${spec.type === "COLLEGE" ? "College" : "School"} reopens on Monday, 6 January.`, priority: "HIGH", targetAudience: "ALL", category: "HOLIDAY", isPinned: true, pinnedAt: addDays(now, -2), createdAt: addDays(now, -2) },
        { tenantId, postedBy: admin.id, title: "Second-term examination date sheet", content: "Second-term examinations begin on 20 January. The detailed date sheet is available with class teachers.", priority: "HIGH", targetAudience: "ALL", category: "EXAM", createdAt: addDays(now, -5) },
        { tenantId, postedBy: principal.id, title: "Parent-teacher meeting", content: "A parent-teacher meeting will be held on Saturday at 10:00 AM. All parents are requested to attend.", priority: "NORMAL", targetAudience: "PARENTS", category: "EVENT", expiresAt: addDays(t0, 10), createdAt: addDays(now, -1) },
        { tenantId, postedBy: principal.id, title: "Staff meeting on Friday", content: "All teaching staff are required to attend the monthly staff meeting on Friday at 1:30 PM in the conference room.", priority: "NORMAL", targetAudience: "TEACHERS", category: "GENERAL", createdAt: addDays(now, -3) },
        { tenantId, postedBy: admin.id, title: "Fee submission reminder", content: "Monthly fee is due by the 10th of every month. A late fee of Rs. 50 per day applies afterwards.", priority: "NORMAL", targetAudience: "PARENTS", category: "GENERAL", createdAt: addDays(now, -12) },
      ],
    });

    // Messages (parent ↔ class teacher) and a Q&A thread
    const firstStudent = students[0];
    const classTeacherId = firstStudent.section.classTeacherId;
    const conversation = await prisma.conversation.create({
      data: {
        tenantId,
        type: "DIRECT",
        createdBy: firstStudent.parentId,
        lastMessageAt: addDays(now, -1),
        lastMessagePreview: `Wa-Alaikum-Assalam. ${firstStudent.firstName} is doing well and participates actively.`,
        members: {
          create: [
            { tenantId, userId: firstStudent.parentId, role: "MEMBER", lastReadAt: addDays(now, -2) },
            { tenantId, userId: classTeacherId, role: "MEMBER", lastReadAt: addDays(now, -1) },
          ],
        },
      },
    });
    await prisma.message.createMany({
      data: [
        { tenantId, conversationId: conversation.id, senderId: firstStudent.parentId, receiverId: classTeacherId, content: `Assalam-o-Alaikum. How is ${firstStudent.firstName} doing in class these days?`, isRead: true, readAt: addDays(now, -1), createdAt: addDays(now, -2) },
        { tenantId, conversationId: conversation.id, senderId: classTeacherId, receiverId: firstStudent.parentId, content: `Wa-Alaikum-Assalam. ${firstStudent.firstName} is doing well and participates actively. Please make sure the homework is submitted on time.`, isRead: false, createdAt: addDays(now, -1) },
      ],
    });
    await prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId: firstStudent.parentId }, data: { unreadCount: 1 } });
    const qaSubject = firstStudent.section.subjectNames[2];
    await prisma.question.createMany({
      data: [
        { tenantId, studentId: firstStudent.id, teacherId: teacherBySubject[qaSubject].id, subjectId: subjectByName[qaSubject].id, classId: firstStudent.section.classId, sectionId: firstStudent.section.sectionId, title: "Question about Exercise 4.2", content: "Sir/Madam, I could not understand how to solve question 7. Could you please explain?", status: "ANSWERED", answer: "First take the common factor out, then simplify both sides. We will also revise it in class tomorrow.", answeredAt: addDays(now, -1), isSharedWithClass: true, sharedAt: addDays(now, -1), createdAt: addDays(now, -2) },
        { tenantId, studentId: students[1].id, teacherId: teacherBySubject[qaSubject].id, subjectId: subjectByName[qaSubject].id, classId: students[1].section.classId, sectionId: students[1].section.sectionId, title: "Test syllabus", content: "Which chapters are included in next week's test?", status: "OPEN", createdAt: addDays(now, -1) },
      ],
    });

    // Report request (parent → class teacher)
    await prisma.reportRequest.create({ data: { tenantId, parentId: firstStudent.parentId, studentId: firstStudent.id, teacherId: classTeacherId, reportType: "PROGRESS", status: "PENDING" } });

    // Notification history
    const notif: Prisma.NotificationCreateManyInput[] = [];
    for (const st of students) {
      notif.push({ tenantId, userId: st.id, title: "New homework", body: "Exercise 4.2 — Questions 1 to 10 has been assigned.", type: "HOMEWORK", senderId: null, createdAt: addDays(now, -3) });
      notif.push({ tenantId, userId: st.id, title: "Result published", body: "Your first-term result has been published.", type: "RESULT", isRead: true, readAt: addDays(now, -24), createdAt: addDays(now, -25) });
    }
    for (const parentId of new Set(students.map((s) => s.parentId))) {
      notif.push({ tenantId, userId: parentId, title: "Winter vacation schedule", body: "Winter vacation will be observed from 25 December to 5 January.", type: "ANNOUNCEMENT", priority: "HIGH", senderId: principal.id, createdAt: addDays(now, -2) });
      notif.push({ tenantId, userId: parentId, title: "Result published", body: "Your child's first-term result has been published.", type: "RESULT", createdAt: addDays(now, -25) });
    }
    for (const t of teachers) notif.push({ tenantId, userId: t.id, title: "Staff meeting on Friday", body: "Monthly staff meeting on Friday at 1:30 PM.", type: "ANNOUNCEMENT", senderId: principal.id, createdAt: addDays(now, -3) });
    await prisma.notification.createMany({ data: notif });

    // Dated holidays (the "is there school today?" rule reads them). Always upcoming and never
    // today or tomorrow, so the demo dashboards and registers stay on an ordinary day.
    await prisma.schoolHoliday.createMany({ data: upcomingDemoHolidays(today()).map((h) => ({ ...h, tenantId, createdBy: principal.id })) });

    console.log(`    ${teachers.length} teachers, ${sectionsCtx.length} sections, ${students.length} students, ${new Set(students.map((s) => s.parentId)).size} parents`);

    // Phase 2: transport, alumni, library, canteen, PTM, live classes (online classes need a paid plan).
    const lastSection = sectionsCtx[sectionsCtx.length - 1];
    const summary = await seedPhase2({
      prisma,
      tenantId,
      code: spec.code,
      city: spec.city,
      domain,
      now,
      t0,
      onlineClasses: spec.plan !== "FREE",
      principalId: principal.id,
      adminId: admin.id,
      teachers,
      students: students.map((st) => ({ id: st.id, uniqueId: st.uniqueId, name: st.name, firstName: st.firstName, parentId: st.parentId, section: st.section })),
      subjectByName,
      teacherBySubject,
      lastClass: { classId: lastSection.classId, sectionId: lastSection.sectionId, className: lastSection.className },
      mkUser,
      accounts,
    });
    phase2.push({ code: spec.code, summary });
    console.log(`    phase 2: driver ${summary.driver} (${summary.riders} riders), alumni ${summary.alumni.join(", ")}, ${summary.books} books, ${summary.canteenItems} canteen items, ${summary.ptmSlots} PTM slots, ${summary.liveClasses} live classes`);

    // Student AI plan for the first student of a paid school (bought by JazzCash, recorded offline).
    if (spec.plan !== "FREE") {
      const st = students[0];
      const reference = `JC-${spec.code}-${t0.getUTCFullYear()}${String(t0.getUTCMonth() + 1).padStart(2, "0")}-01`;
      await prisma.studentAiSubscription.create({ data: { tenantId, studentId: st.id, status: "ACTIVE", periodStart: addDays(now, -6), periodEnd: addDays(now, 24), purchasedBy: superAdmin.id } });
      // No monthly count: 20 checks a day on the plan's model, then a simpler model. 3 used today.
      await prisma.studentAiDailyUsage.create({ data: { tenantId, studentId: st.id, day: schoolDateKey(now), checks: 3 } });
      await prisma.billingPayment.create({
        data: { tenantId, payerId: superAdmin.id, recordedBy: superAdmin.id, kind: "STUDENT_AI", studentId: st.id, amount: 199, status: "COMPLETED", gateway: "OFFLINE", method: "JAZZCASH", reference, transactionId: reference, note: "Paid by the parent through JazzCash", paidAt: addDays(now, -6), createdAt: addDays(now, -6) },
      });
      extras.push(`Student AI plan: ${st.uniqueId} (${st.name}) — 3 of 20 checks used today (then a simpler AI model)`);
    }
    extras.push(`${spec.code} plan: ${spec.plan}${spec.plan === "FREE" ? " (no AI, SMS or online classes)" : " (teacher AI, SMS, online classes)"}`);
  }

  // ── Advertisements (shown only as a notification + on the Ads/Offers page) ──
  await prisma.advertisement.createMany({
    data: [
      { title: "Back-to-school uniform sale — 20% off", description: "Quality school uniforms and shoes at 20% discount for Acadivo families. Offer valid at all Lahore outlets.", linkUrl: "https://example.com/uniform-sale", targetAudience: "PARENTS", targetCities: ["Lahore"], targetRoles: ["PARENT"], advertiserName: "Uniform House", ctaLabel: "View offer", placement: "BANNER", startDate: addDays(t0, -5), endDate: addDays(t0, 25), priority: 5, status: "ACTIVE", publishedAt: addDays(now, -5), createdBy: superAdmin.id },
      { title: "MDCAT / ECAT preparation classes", description: "Evening entry-test preparation sessions for intermediate students. Limited seats.", linkUrl: "https://example.com/entry-test", targetAudience: "STUDENTS", targetCities: ["Karachi"], targetSchoolTypes: ["COLLEGE"], targetRoles: ["STUDENT", "PARENT"], advertiserName: "Success Academy", ctaLabel: "Register", placement: "BANNER", startDate: addDays(t0, -2), endDate: addDays(t0, 40), priority: 3, status: "ACTIVE", publishedAt: addDays(now, -2), createdBy: superAdmin.id },
    ],
  });

  await prisma.$disconnect();

  // ── Derived data through the real jobs: monthly summaries + the 3-day absence alert ──
  const jobs = await import("../src/jobs/cron.jobs");
  const { closeRedis } = await import("../src/config/redis");
  const { prisma: appPrisma } = await import("../src/lib/prisma");
  try {
    const cur = await jobs.generateMonthlyAttendanceSummary(jobs.monthKey(jobs.pkToday()));
    const prev = await jobs.generateMonthlyAttendanceSummary(jobs.previousMonth());
    const alerts = await jobs.runAbsenceAlerts();
    console.log(`  • attendance summaries: ${cur.students + prev.students}, absence alerts sent: ${alerts.alerted}`);
  } finally {
    await appPrisma.$disconnect();
    await closeRedis();
  }

  // ── Summary ──
  console.log("\n✅ Seed complete. Demo accounts (password for all: " + DEMO_PASSWORD + ")\n");
  const pad = (s: string, n: number) => s.padEnd(n);
  console.log(pad("ROLE", 12) + pad("SCHOOL", 10) + pad("LOGIN ID", 18) + pad("PHONE", 16) + "NAME");
  for (const a of accounts) console.log(pad(a.role, 12) + pad(a.school, 10) + pad(a.uniqueId, 18) + pad(a.phone, 16) + a.name);
  console.log("\nParent ID rule: STD-LHR001-0001 ↔ PRT-LHR001-0001 (same number, different prefix).");
  console.log("Alumni keep their student number: STD-LHR001-0031 → ALM-LHR001-0031.");
  console.log("\nDemo data:");
  for (const line of extras) console.log(`  • ${line}`);
  for (const p of phase2) {
    console.log(`  • ${p.code}: van driver ${p.summary.driver}; alumni ${p.summary.alumni.join(", ")}; ${p.summary.books} library books (${p.summary.loans} loans); ${p.summary.canteenItems} canteen items, ${p.summary.wallets} wallets, ${p.summary.canteenOrders} orders for the next school day; PTM day with ${p.summary.ptmSlots} slots (1 booked); ${p.summary.liveClasses} upcoming live classes`);
  }
}

if (require.main === module) main()
  .catch(async (e) => {
    console.error("❌ Seed failed:", e instanceof SeedRefused ? e.message : e);
    await prisma.$disconnect();
    process.exit(1);
  })
  .then(() => process.exit(0));

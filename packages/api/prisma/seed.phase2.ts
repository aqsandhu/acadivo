/**
 * Demo seed — Phase 2 data for one institution (called from prisma/seed.ts once per school):
 *   • van transport: a DRIVER account (DRV-…), a vehicle, a route with stops, students on it
 *   • alumni network: ALUMNI accounts (ALM-…, former students) with profiles, an event, a job post,
 *     an RSVP, a comment and a mentorship request
 *   • library: books, copies, loans (one overdue, one returned) and a hold; a teacher with the LIBRARIAN duty
 *   • canteen: items, tomorrow's menu, wallets with top-ups and an order for tomorrow
 *   • parent-teacher meeting: a PTM day with slots and one booking
 *   • live (online) classes: upcoming classes — only when the school's plan includes online classes
 * Everything uses the same tables and rules the API uses, so the demo shows real screens.
 */
import { Prisma, PrismaClient, UserGender, UserRole } from "@prisma/client";
import { alumniIdFromStudentId, generateUniqueId } from "../src/utils/idGenerator";
import { keyOf } from "../src/modules/academic-common/dates";
import { newRoomName } from "../src/modules/live-class/meeting";

const DAY = 86400000;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
/** A school-time (Asia/Karachi, UTC+5) clock time on a calendar day stored as UTC midnight. */
const pkTime = (day: Date, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(day.getTime() + (h - 5) * 3600000 + m * 60000);
};

export interface Phase2Account {
  role: string;
  school: string;
  uniqueId: string;
  name: string;
  phone: string;
  email: string | null;
}

export interface Phase2Context {
  prisma: PrismaClient;
  tenantId: string;
  code: string;
  city: string;
  domain: string;
  now: Date;
  /** Today in school time, as UTC midnight. */
  t0: Date;
  onlineClasses: boolean;
  principalId: string;
  adminId: string;
  teachers: Array<{ id: string; uniqueId: string; subject: string; name: string }>;
  students: Array<{ id: string; uniqueId: string; name: string; firstName: string; parentId: string; section: { classId: string; className: string; sectionId: string; sectionName: string; classTeacherId: string; subjectNames: string[] } }>;
  subjectByName: Record<string, { id: string }>;
  teacherBySubject: Record<string, { id: string }>;
  lastClass: { classId: string; sectionId: string; className: string };
  mkUser: (role: UserRole, d: { firstName: string; lastName: string; gender?: UserGender | null; email?: string | null; phone?: string; uniqueId?: string; address?: string }) => Promise<{ id: string; uniqueId: string; phone: string; email: string | null; firstName: string; lastName: string }>;
  accounts: Phase2Account[];
}

export interface Phase2Summary {
  driver: string;
  alumni: string[];
  books: number;
  loans: number;
  canteenItems: number;
  canteenOrders: number;
  wallets: number;
  ptmSlots: number;
  liveClasses: number;
  riders: number;
}

const CITY_GEO: Record<string, { lat: number; lng: number; areas: string[] }> = {
  Lahore: { lat: 31.5204, lng: 74.3587, areas: ["Model Town", "Garden Town", "Faisal Town", "Johar Town"] },
  Karachi: { lat: 24.8607, lng: 67.0011, areas: ["Gulshan-e-Iqbal", "PECHS", "Clifton Block 5", "North Nazimabad"] },
};

const BOOKS = [
  { title: "Bang-e-Dra", author: "Allama Muhammad Iqbal", language: "Urdu", category: "Poetry", isbn: "9789694160078" },
  { title: "Peer-e-Kamil", author: "Umera Ahmed", language: "Urdu", category: "Novel", isbn: "9789693516578" },
  { title: "The Story of Pakistan", author: "M. R. Kazimi", language: "English", category: "History", isbn: "9780195979619" },
  { title: "A Brief History of Time", author: "Stephen Hawking", language: "English", category: "Science", isbn: "9780553380163" },
  { title: "Oxford Mathematics for Pakistan 8", author: "Oxford University Press", language: "English", category: "Textbook", isbn: "9780199402854" },
  { title: "Wings of Fire", author: "A. P. J. Abdul Kalam", language: "English", category: "Biography", isbn: "9788173711466" },
  { title: "Raja Gidh", author: "Bano Qudsia", language: "Urdu", category: "Novel", isbn: "9789693500171" },
  { title: "Computer Science for Beginners", author: "Ahmed Raza", language: "English", category: "Computers", isbn: null },
];

const CANTEEN_ITEMS = [
  { nameEn: "Chicken biryani", nameUr: "چکن بریانی", price: 180, category: "MEAL", tags: ["HALAL"] },
  { nameEn: "Daal chawal", nameUr: "دال چاول", price: 120, category: "MEAL", tags: ["VEGETARIAN"] },
  { nameEn: "Chicken sandwich", nameUr: "چکن سینڈوچ", price: 110, category: "SNACK", tags: [] as string[] },
  { nameEn: "Samosa (2 pcs)", nameUr: "سموسہ", price: 60, category: "SNACK", tags: ["VEGETARIAN"] },
  { nameEn: "Fresh juice", nameUr: "تازہ جوس", price: 90, category: "DRINK", tags: [] as string[] },
  { nameEn: "Mineral water", nameUr: "پانی", price: 50, category: "DRINK", tags: [] as string[] },
];

export async function seedPhase2(ctx: Phase2Context): Promise<Phase2Summary> {
  const { prisma, tenantId, code, now, t0 } = ctx;
  const geo = CITY_GEO[ctx.city] ?? CITY_GEO.Lahore;
  const tomorrow = addDays(t0, t0.getUTCDay() === 5 ? 3 : t0.getUTCDay() === 6 ? 2 : 1); // next school day

  // ── Van transport ───────────────────────────────
  const karachi = ctx.city === "Karachi";
  const driver = await ctx.mkUser("DRIVER", { firstName: karachi ? "Abdul" : "Ghulam", lastName: karachi ? "Sattar" : "Rasool", gender: "MALE", address: `${geo.areas[0]}, ${ctx.city}` });
  await prisma.driver.create({ data: { userId: driver.id, tenantId, licenseNumber: `LTV-${code}-7781`, licenseExpiry: addDays(t0, 600), notes: "Morning and afternoon route", createdBy: ctx.adminId } });
  ctx.accounts.push({ role: "DRIVER", school: code, uniqueId: driver.uniqueId, name: `${driver.firstName} ${driver.lastName} (van driver)`, phone: driver.phone, email: null });
  const vehicle = await prisma.transportVehicle.create({ data: { tenantId, plateNumber: `${code.slice(0, 3)}-${code === "LHR001" ? "4521" : "8813"}`, name: "Van 1 (Hiace)", capacity: 14, driverId: driver.id, helperName: karachi ? "Rafiq Baloch" : "Bashir Ahmed", helperPhone: karachi ? "+923451234500" : "+923331234500", createdBy: ctx.adminId } });
  const route = await prisma.transportRoute.create({ data: { tenantId, name: `${geo.areas[0]} – ${geo.areas[3]}`, description: "Morning pickup 06:50, afternoon drop 13:45", vehicleId: vehicle.id, createdBy: ctx.adminId } });
  const stops: Array<{ id: string }> = [];
  for (let i = 0; i < geo.areas.length; i++) {
    stops.push(
      await prisma.transportStop.create({
        data: { tenantId, routeId: route.id, name: `${geo.areas[i]} main gate`, lat: geo.lat + 0.012 * (i + 1), lng: geo.lng - 0.009 * (i + 1), sequence: i + 1, pickupTime: `07:${String(i * 8).padStart(2, "0")}`, dropTime: `13:${String(45 + i * 4).padStart(2, "0")}` },
      })
    );
  }
  const riders = ctx.students.slice(0, 6);
  await prisma.transportAssignment.createMany({ data: riders.map((s, i) => ({ tenantId, studentId: s.id, routeId: route.id, stopId: stops[i % stops.length].id, createdBy: ctx.adminId })) });
  // Yesterday's completed morning trip, so the history and "last trip" screens have data.
  const yesterday = addDays(t0, -1);
  await prisma.transportTrip.create({
    data: {
      tenantId, vehicleId: vehicle.id, routeId: route.id, driverId: driver.id, type: "PICKUP", status: "COMPLETED",
      startedAt: pkTime(yesterday, "06:50"), endedAt: pkTime(yesterday, "07:40"), endedReason: "COMPLETED",
      lastLat: geo.lat, lastLng: geo.lng, lastPositionAt: pkTime(yesterday, "07:40"),
      riders: { create: riders.map((s, i) => ({ tenantId, studentId: s.id, stopId: stops[i % stops.length].id, status: "DROPPED" as const, boardedAt: pkTime(yesterday, `07:${String(5 + i * 4).padStart(2, "0")}`), droppedAt: pkTime(yesterday, "07:38") })) },
    },
  });

  // ── Alumni (former students: STD-… becomes ALM-… with the same number) ──
  const alumniSpec = karachi
    ? [
        { firstName: "Faraz", lastName: "Siddiqui", gender: "MALE" as const, batchYear: 2018, occupation: "Software engineer", organization: "Careem", university: "FAST-NUCES Karachi", mentor: true },
        { firstName: "Hina", lastName: "Memon", gender: "FEMALE" as const, batchYear: 2019, occupation: "Doctor (house officer)", organization: "Aga Khan University Hospital", university: "Dow University of Health Sciences", mentor: true },
        { firstName: "Saad", lastName: "Qureshi", gender: "MALE" as const, batchYear: 2021, occupation: "Student", organization: null, university: "NED University", mentor: false },
      ]
    : [
        { firstName: "Usman", lastName: "Tariq", gender: "MALE" as const, batchYear: 2019, occupation: "Software engineer", organization: "Systems Ltd", university: "LUMS", mentor: true },
        { firstName: "Mahnoor", lastName: "Shah", gender: "FEMALE" as const, batchYear: 2020, occupation: "Doctor (house officer)", organization: "Services Hospital", university: "King Edward Medical University", mentor: true },
        { firstName: "Hamza", lastName: "Iqbal", gender: "MALE" as const, batchYear: 2021, occupation: "Student", organization: null, university: "NUST", mentor: false },
      ];
  const alumni: Array<{ id: string; uniqueId: string; name: string }> = [];
  for (const a of alumniSpec) {
    const studentId = await generateUniqueId(prisma, { role: "STUDENT", tenantId, schoolCode: code });
    const user = await ctx.mkUser("ALUMNI", { firstName: a.firstName, lastName: a.lastName, gender: a.gender, uniqueId: alumniIdFromStudentId(studentId), email: `${a.firstName}.${a.lastName}@alumni.${ctx.domain}`.toLowerCase() });
    await prisma.student.create({ data: { userId: user.id, tenantId, rollNumber: `A${a.batchYear}-${alumni.length + 1}`, classId: ctx.lastClass.classId, sectionId: ctx.lastClass.sectionId, admissionDate: new Date(`${a.batchYear - 5}-04-01`), status: "GRADUATED" } });
    await prisma.alumniProfile.create({
      data: {
        userId: user.id, tenantId, batchYear: a.batchYear, reason: "GRADUATED", formerStudentId: studentId, lastClassName: ctx.lastClass.className, previousStatus: "ACTIVE",
        currentCity: ctx.city, occupation: a.occupation, organization: a.organization, university: a.university,
        bio: `Class of ${a.batchYear}. Happy to help current students.`,
        showInDirectory: true, showCity: true, showOccupation: true, showOrganization: !!a.organization, showUniversity: true,
        mentorshipOptIn: a.mentor, mentorshipTopics: a.mentor ? (a.occupation.startsWith("Doctor") ? "MDCAT, medical college life" : "Computer science, university admissions") : null,
        createdBy: ctx.adminId,
      },
    });
    alumni.push({ id: user.id, uniqueId: user.uniqueId, name: `${a.firstName} ${a.lastName}` });
    if (alumni.length === 1) ctx.accounts.push({ role: "ALUMNI", school: code, uniqueId: user.uniqueId, name: `${user.firstName} ${user.lastName} (class of ${a.batchYear})`, phone: user.phone, email: user.email });
  }
  const reunion = await prisma.alumniPost.create({ data: { tenantId, authorId: ctx.principalId, kind: "EVENT", title: "Annual alumni reunion", body: "All former students are invited to the annual reunion lunch. Bring your families!", eventAt: pkTime(addDays(t0, 24), "14:00"), location: "School main hall", createdAt: addDays(now, -4) } });
  await prisma.alumniPost.create({ data: { tenantId, authorId: alumni[0].id, kind: "INTERNSHIP", title: "Internship: junior web developer", body: "Our team is taking two summer interns (Matric / Intermediate students welcome). Basic HTML and curiosity required.", company: alumniSpec[0].organization, applyUrl: "https://example.com/careers", status: "APPROVED", moderatedBy: ctx.adminId, moderatedAt: addDays(now, -2), createdAt: addDays(now, -3) } });
  await prisma.alumniPost.create({ data: { tenantId, authorId: ctx.adminId, kind: "NEWS", title: `${alumni[1].name} wins a gold medal`, body: "Our alumna received a gold medal at her convocation. Congratulations!", createdAt: addDays(now, -6) } });
  await prisma.alumniRsvp.createMany({ data: [{ tenantId, postId: reunion.id, userId: alumni[0].id, status: "GOING" }, { tenantId, postId: reunion.id, userId: alumni[1].id, status: "MAYBE" }] });
  await prisma.alumniComment.create({ data: { tenantId, postId: reunion.id, authorId: alumni[0].id, body: "Looking forward to meeting everyone!" } });
  await prisma.mentorshipRequest.create({ data: { tenantId, studentId: ctx.students[0].id, mentorId: alumni[0].id, topic: "Choosing a university for computer science", message: "Assalam-o-Alaikum, could you guide me about admission tests for computer science?", status: "PENDING_ADMIN" } });

  // ── Library ─────────────────────────────────────
  const librarian = ctx.teachers[ctx.teachers.length - 1];
  await prisma.staffModuleGrant.create({ data: { tenantId, userId: librarian.id, permission: "LIBRARIAN", grantedBy: ctx.principalId } });
  await prisma.librarySettings.create({ data: { tenantId, updatedBy: ctx.adminId } });
  const copies: Array<{ id: string; bookId: string }> = [];
  let acc = 0;
  for (const b of BOOKS) {
    const book = await prisma.libraryBook.create({ data: { tenantId, title: b.title, author: b.author, language: b.language, category: b.category, isbn: b.isbn, shelfLocation: `${b.category.slice(0, 3).toUpperCase()}-${between2(acc)}`, createdBy: ctx.adminId } });
    for (let c = 0; c < 2; c++) {
      acc++;
      const copy = await prisma.libraryCopy.create({ data: { tenantId, bookId: book.id, accessionNumber: `ACC-${String(acc).padStart(5, "0")}`, barcode: `${code}${String(acc).padStart(6, "0")}`, condition: "GOOD", price: 650, acquiredAt: new Date("2025-08-01") } });
      copies.push({ id: copy.id, bookId: book.id });
    }
  }
  const loanSpec = [
    { copy: copies[0], borrower: ctx.students[0].id, role: "STUDENT" as const, issued: -5, due: 9 },
    { copy: copies[2], borrower: ctx.students[1].id, role: "STUDENT" as const, issued: -20, due: -6 }, // overdue
    { copy: copies[6], borrower: ctx.teachers[0].id, role: "TEACHER" as const, issued: -3, due: 27 },
  ];
  for (const l of loanSpec) {
    await prisma.libraryLoan.create({ data: { tenantId, copyId: l.copy.id, bookId: l.copy.bookId, borrowerId: l.borrower, borrowerRole: l.role, issuedAt: addDays(now, l.issued), dueDate: addDays(t0, l.due), issuedBy: librarian.id } });
    await prisma.libraryCopy.update({ where: { id: l.copy.id }, data: { status: "ON_LOAN" } });
  }
  await prisma.libraryLoan.create({ data: { tenantId, copyId: copies[4].id, bookId: copies[4].bookId, borrowerId: ctx.students[2].id, borrowerRole: "STUDENT", issuedAt: addDays(now, -30), dueDate: addDays(t0, -16), returnedAt: addDays(now, -18), status: "RETURNED", issuedBy: librarian.id, returnedTo: librarian.id, returnCondition: "GOOD" } });
  // Both copies of the first book are out → a student waits for it.
  await prisma.libraryLoan.create({ data: { tenantId, copyId: copies[1].id, bookId: copies[1].bookId, borrowerId: ctx.students[3].id, borrowerRole: "STUDENT", issuedAt: addDays(now, -2), dueDate: addDays(t0, 12), issuedBy: librarian.id } });
  await prisma.libraryCopy.update({ where: { id: copies[1].id }, data: { status: "ON_LOAN" } });
  await prisma.libraryHold.create({ data: { tenantId, bookId: copies[0].bookId, userId: ctx.students[4].id, userRole: "STUDENT" } });

  // ── Canteen ─────────────────────────────────────
  await prisma.canteenSettings.create({ data: { tenantId, updatedBy: ctx.adminId } });
  const items: Array<{ id: string; nameEn: string; nameUr: string | null; price: Prisma.Decimal }> = [];
  for (const it of CANTEEN_ITEMS) {
    items.push(await prisma.canteenItem.create({ data: { tenantId, nameEn: it.nameEn, nameUr: it.nameUr, price: it.price, category: it.category, dietaryTags: it.tags, availableDays: [1, 2, 3, 4, 5, 6], createdBy: ctx.adminId } }));
  }
  await prisma.canteenMenuDay.create({ data: { tenantId, date: tomorrow, itemIds: items.map((i) => i.id), note: "Biryani special tomorrow", updatedBy: ctx.adminId } });
  const walletStudents = ctx.students.slice(0, 4);
  let orders = 0;
  const key = keyOf(tomorrow).replace(/-/g, "").slice(2);
  for (let i = 0; i < walletStudents.length; i++) {
    const st = walletStudents[i];
    const topup = 1000 + i * 250;
    const wallet = await prisma.canteenWallet.create({ data: { tenantId, studentId: st.id, balance: topup, dailyLimit: 400 } });
    await prisma.canteenWalletTxn.create({ data: { tenantId, walletId: wallet.id, studentId: st.id, type: "TOPUP", amount: topup, balanceAfter: topup, status: "COMPLETED", method: "CASH", initiatedBy: st.parentId, recordedBy: ctx.adminId, remarks: "Paid at the office", createdAt: addDays(now, -7) } });
    if (i < 2) {
      const lines = [items[0], items[4]];
      const total = lines.reduce((s, x) => s + Number(x.price), 0);
      const order = await prisma.canteenOrder.create({
        data: {
          tenantId, orderNumber: `L${key}-${String(++orders).padStart(4, "0")}`, studentId: st.id, classId: st.section.classId, sectionId: st.section.sectionId,
          placedBy: st.parentId, placedByRole: "PARENT", forDate: tomorrow, total,
          items: { create: lines.map((x) => ({ tenantId, itemId: x.id, nameEn: x.nameEn, nameUr: x.nameUr, unitPrice: x.price, quantity: 1, lineTotal: x.price })) },
        },
      });
      await prisma.canteenWalletTxn.create({ data: { tenantId, walletId: wallet.id, studentId: st.id, type: "ORDER", amount: -total, balanceAfter: topup - total, status: "COMPLETED", orderId: order.id, initiatedBy: st.parentId } });
      await prisma.canteenWallet.update({ where: { id: wallet.id }, data: { balance: topup - total } });
    }
  }
  // Keep the order-number counter ahead of the seeded orders (the API continues from here).
  await prisma.idCounter.upsert({ where: { scope_prefix: { scope: `CNT:${tenantId}`, prefix: key } }, create: { scope: `CNT:${tenantId}`, prefix: key, lastValue: orders }, update: { lastValue: orders } });

  // ── Parent-teacher meeting ──────────────────────
  const ptmDay = addDays(t0, 6 - t0.getUTCDay() || 7); // the coming Saturday
  const first = ctx.students[0];
  const ptmTeacher = first.section.classTeacherId;
  const event = await prisma.ptmEvent.create({ data: { tenantId, title: "Second-term parent-teacher meeting", description: "Meet the class teacher to discuss your child's progress. 15 minutes per family.", date: ptmDay, scope: "SCHOOL", createdBy: ctx.principalId } });
  const slots: Array<{ id: string }> = [];
  for (let i = 0; i < 6; i++) {
    const startAt = new Date(pkTime(ptmDay, "10:00").getTime() + i * 15 * 60000);
    const online = i >= 4;
    slots.push(
      await prisma.ptmSlot.create({
        data: { tenantId, eventId: event.id, teacherId: ptmTeacher, startAt, endAt: new Date(startAt.getTime() + 15 * 60000), mode: online ? "ONLINE" : "IN_PERSON", location: online ? null : `Room ${first.section.className}-${first.section.sectionName}`, roomName: online ? newRoomName("AcadivoPTM") : null, createdBy: ctx.principalId },
      })
    );
  }
  await prisma.ptmBooking.create({
    data: { tenantId, slotId: slots[0].id, eventId: event.id, teacherId: ptmTeacher, parentId: first.parentId, studentId: first.id, agenda: "Mathematics progress and homework routine", activeSlotKey: slots[0].id, activeChildKey: `${event.id}:${first.id}:${ptmTeacher}` },
  });

  // ── Live (online) classes — a premium feature ───
  let liveClasses = 0;
  if (ctx.onlineClasses) {
    const sec = first.section;
    const specs = [
      { subject: sec.subjectNames[2], days: 1, at: "16:00", title: "Revision: algebraic expressions" },
      { subject: sec.subjectNames[3], days: 2, at: "16:30", title: "Science doubts session" },
      { subject: sec.subjectNames[0], days: 4, at: "17:00", title: "Essay writing practice" },
    ];
    for (const s of specs) {
      const startAt = pkTime(addDays(t0, s.days), s.at);
      await prisma.liveClass.create({
        data: { tenantId, teacherId: ctx.teacherBySubject[s.subject].id, classId: sec.classId, sectionId: sec.sectionId, subjectId: ctx.subjectByName[s.subject].id, title: s.title, description: "Join from the app or the website a few minutes early.", startAt, endAt: new Date(startAt.getTime() + 45 * 60000), provider: "JITSI", roomName: newRoomName() },
      });
      liveClasses++;
    }
  }


  // ── Cash office (last, so the phone numbers of the accounts above never move) ──
  const cashier = await ctx.mkUser("CASHIER", { firstName: karachi ? "Shabana" : "Asad", lastName: karachi ? "Soomro" : "Mehmood", gender: karachi ? "FEMALE" : "MALE", email: `cash@${ctx.domain}` });
  ctx.accounts.push({ role: "CASHIER", school: code, uniqueId: cashier.uniqueId, name: `${cashier.firstName} ${cashier.lastName}`, phone: cashier.phone, email: cashier.email });

  return { driver: driver.uniqueId, alumni: alumni.map((a) => a.uniqueId), books: BOOKS.length, loans: loanSpec.length + 2, canteenItems: items.length, canteenOrders: orders, wallets: walletStudents.length, ptmSlots: slots.length, liveClasses, riders: riders.length };
}

function between2(n: number) {
  return String((n % 9) + 1);
}

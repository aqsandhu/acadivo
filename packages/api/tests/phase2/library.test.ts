/**
 * Library management (/api/v1/library): catalogue, import, issue / return / renew, loan limits,
 * fines (pay / waive / charge to fee), reservations, librarian duty, reports, reminders,
 * ownership (student / parent) and cross-tenant isolation.
 */
import "../setup/env";
import { app, request } from "../helpers";
import { makeSchool, School, FUser, prisma, auth } from "../communication.fixtures";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { sendLibraryReminders, computeFine } from "../../src/modules/library/library.service";
import { addDays, keyOf, todayDateOnly } from "../../src/modules/academic-common/dates";
import { runLibraryReminders } from "../../src/jobs/cron.jobs";

const API = "/api/v1/library";
const as = (u: FUser) => ({ get: (p: string) => request(app).get(`${API}${p}`).set(auth(u)), post: (p: string, b?: object) => request(app).post(`${API}${p}`).set(auth(u)).send(b ?? {}), put: (p: string, b: object) => request(app).put(`${API}${p}`).set(auth(u)).send(b), del: (p: string) => request(app).delete(`${API}${p}`).set(auth(u)) });

describe("library", () => {
  let S: School;
  let O: School; // another school
  let bookId: string;
  let copies: Array<{ id: string; accessionNumber: string }>;

  beforeAll(async () => {
    S = await makeSchool();
    O = await makeSchool();
  }, 60000);

  describe("catalogue", () => {
    it("staff add a book with numbered copies (Urdu title, shelf, cover)", async () => {
      const res = await as(S.admin).post("/books", { title: "بانگِ درا", author: "Allama Iqbal", isbn: "978-969-416-001-6", category: "Poetry", language: "Urdu", publisher: "Iqbal Academy", publishYear: 1924, shelfLocation: "U-3", coverImageUrl: "https://example.com/cover.jpg", copies: 2, copyPrice: 650 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ title: "بانگِ درا", isbn: "9789694160016", language: "Urdu", total: 2, available: 2 });
      expect(res.body.data.copies).toHaveLength(2);
      expect(res.body.data.copies[0].accessionNumber).toMatch(/^ACC-\d{6}$/);
      bookId = res.body.data.id;
      copies = res.body.data.copies;
    });

    it("one ISBN is one book; copies added later keep the price and shelf of the book's copies", async () => {
      const dup = await as(S.admin).post("/books", { title: "Another title, same ISBN", isbn: "9789694160016", copies: 1 });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe("ISBN_EXISTS");
      const scratch = (await as(S.admin).post("/books", { title: "Scratch copies", shelfLocation: "Z-9", copies: 1, copyPrice: 450 })).body.data;
      const more = await as(S.admin).post(`/books/${scratch.id}/copies`, { count: 2 });
      expect(more.status).toBe(201);
      expect(more.body.data.book.copies).toHaveLength(3);
      expect(more.body.data.book.copies.map((c: any) => Number(c.price))).toEqual([450, 450, 450]);
      expect((await as(S.admin).post(`/books/${scratch.id}/copies`, { count: 0 })).status).toBe(400);
      expect((await as(S.admin).del(`/books/${scratch.id}`)).status).toBe(200);
    });

    it("rejects bad input (no title, javascript: cover)", async () => {
      expect((await as(S.admin).post("/books", { author: "x" })).status).toBe(400);
      expect((await as(S.admin).post("/books", { title: "X", coverImageUrl: "javascript:alert(1)" })).status).toBe(400);
    });

    it("a teacher without the librarian duty cannot add books; with it they can", async () => {
      const denied = await as(S.otherTeacher).post("/books", { title: "Denied" });
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("DUTY_REQUIRED");
      expect((await as(S.otherTeacher).post("/librarians", { userId: S.otherTeacher.id })).status).toBe(403);
      const granted = await as(S.principal).post("/librarians", { userId: S.otherTeacher.id });
      expect(granted.status).toBe(201);
      expect((await as(S.principal).get("/librarians")).body.data.map((l: any) => l.userId)).toContain(S.otherTeacher.id);
      expect((await as(S.otherTeacher).get("/access")).body.data.canManage).toBe(true);
      const ok = await as(S.otherTeacher).post("/books", { title: "Physics Part 1", author: "PTB", category: "Science", copies: 1 });
      expect(ok.status).toBe(201);
      // students cannot be librarians
      expect((await as(S.principal).post("/librarians", { userId: S.s1.id })).status).toBe(400);
    });

    it("everyone in the school can search; students do not see copy details", async () => {
      const res = await as(S.s1).get("/books?q=iqbal");
      expect(res.status).toBe(200);
      expect(res.body.data.map((b: any) => b.id)).toContain(bookId);
      expect(res.body.meta).toMatchObject({ page: 1, total: 1 });
      const one = await as(S.s1).get(`/books/${bookId}`);
      expect(one.body.data.copies).toBeUndefined();
      const byAcc = await as(S.admin).get(`/books?q=${copies[0].accessionNumber}`);
      expect(byAcc.body.data[0].id).toBe(bookId);
      const cats = await as(S.parent1).get("/categories");
      expect(cats.body.data.languages.map((l: any) => l.name)).toContain("Urdu");
    });

    it("imports a CSV catalogue, adding copies to an existing ISBN and reporting bad rows", async () => {
      const csv = [
        "Title,Author,ISBN,Category,Language,Copies,Shelf,Accession,Barcode,Year",
        "Bang-e-Dra (2nd),Allama Iqbal,9789694160016,Poetry,Urdu,1,U-3,,,",
        "Peer-e-Kamil,Umera Ahmed,,Novel,Urdu,2,U-7,IMP-1;IMP-2,B1;B2,2004",
        ",No title,,,,1,,,,",
        "Bad year,X,,,,1,,,,20",
      ].join("\n");
      const res = await as(S.admin).post("/import", { csv });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ totalRows: 4, booksCreated: 1, copiesAdded: 3, failed: 2 });
      expect((await as(S.admin).get(`/books/${bookId}`)).body.data.total).toBe(3);
      const lookup = await as(S.admin).get("/copies/lookup?code=B2");
      expect(lookup.body.data.copy.accessionNumber).toBe("IMP-2");
    });

    it("imports an XLSX file", async () => {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Books");
      ws.addRow(["Title", "Author", "Copies", "Language"]);
      ws.addRow(["Raja Gidh", "Bano Qudsia", 1, "Urdu"]);
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      const res = await request(app).post(`${API}/import`).set(auth(S.admin)).attach("file", buf, { filename: "books.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      expect(res.status).toBe(200);
      expect(res.body.data.booksCreated).toBe(1);
      const tpl = await as(S.admin).get("/import/template");
      expect(tpl.status).toBe(200);
      expect(tpl.text).toContain("Title,Author,ISBN");
    });
  });

  describe("issue / return / renew / fines", () => {
    let loanId: string;

    it("issues by barcode-or-accession and borrower ID; the copy goes on loan", async () => {
      notifyLog.length = 0;
      const res = await as(S.admin).post("/loans", { copyCode: copies[0].accessionNumber, borrowerCode: S.s1.uniqueId });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: "ACTIVE", borrower: { id: S.s1.id }, dueDate: keyOf(addDays(todayDateOnly(), 14)) });
      loanId = res.body.data.id;
      const copy = await prisma.libraryCopy.findUniqueOrThrow({ where: { id: copies[0].id } });
      expect(copy.status).toBe("ON_LOAN");
      // student + parent told
      expect(notifyLog.some((n) => n.userIds.includes(S.s1.id) && n.userIds.includes(S.parent1.id))).toBe(true);
    });

    it("refuses a copy that is already out, and a second copy of the same book", async () => {
      const again = await as(S.admin).post("/loans", { copyId: copies[0].id, borrowerId: S.s2.id });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("COPY_NOT_AVAILABLE");
      const same = await as(S.admin).post("/loans", { copyId: copies[1].id, borrowerId: S.s1.id });
      expect(same.body.error.code).toBe("ALREADY_BORROWED");
    });

    it("enforces the per-role loan limit from settings", async () => {
      expect((await as(S.classTeacher).put("/settings", { maxLoansStudent: 1 })).status).toBe(403);
      expect((await as(S.principal).put("/settings", { maxLoansStudent: 1, finePerDay: 20, graceDays: 1, maxFinePerLoan: 500 })).status).toBe(200);
      const book = await as(S.admin).post("/books", { title: "Limit test", copies: 1 });
      const res = await as(S.admin).post("/loans", { copyId: book.body.data.copies[0].id, borrowerId: S.s1.id });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("LOAN_LIMIT_REACHED");
      await as(S.principal).put("/settings", { maxLoansStudent: 3 });
    });

    it("computes fines with grace days and a cap", () => {
      const s = { finePerDay: 20, graceDays: 1, maxFinePerLoan: 500 };
      const due = new Date("2026-12-01T00:00:00Z");
      expect(computeFine(s, due, new Date("2026-12-01T00:00:00Z")).fine).toBe(0);
      expect(computeFine(s, due, new Date("2026-12-02T00:00:00Z")).fine).toBe(0); // within grace
      expect(computeFine(s, due, new Date("2026-12-04T00:00:00Z"))).toEqual({ lateDays: 3, fine: 60 });
      expect(computeFine(s, due, new Date("2027-02-01T00:00:00Z")).fine).toBe(500);
    });

    it("the student renews their own loan (counted), not someone else's", async () => {
      const res = await as(S.s1).post(`/loans/${loanId}/renew`);
      expect(res.status).toBe(200);
      expect(res.body.data.renewCount).toBe(1);
      expect((await as(S.s2).post(`/loans/${loanId}/renew`)).status).toBe(403);
    });

    it("refuses renewal when overdue", async () => {
      await prisma.libraryLoan.update({ where: { id: loanId }, data: { dueDate: addDays(todayDateOnly(), -5) } });
      const res = await as(S.s1).post(`/loans/${loanId}/renew`);
      expect(res.body.error.code).toBe("LOAN_OVERDUE");
    });

    it("the student and parent see the loan, the overdue flag and the accruing fine; others do not", async () => {
      const me = await as(S.s1).get("/me");
      expect(me.body.data.totals).toMatchObject({ onLoan: 1, overdue: 1, accruingFines: 100 });
      const kids = await as(S.parent1).get("/children");
      const sara = kids.body.data.find((c: any) => c.student.id === S.s1.id);
      expect(sara.active[0].isOverdue).toBe(true);
      expect((await as(S.parent1).get(`/students/${S.s1.id}`)).status).toBe(200);
      expect((await as(S.parent2).get(`/students/${S.s1.id}`)).status).toBe(403);
      expect((await as(S.s2).get(`/loans/${loanId}`)).status).toBe(403);
      expect((await as(S.parent2).get(`/loans?studentId=${S.s1.id}`)).status).toBe(403);
      const own = await as(S.s2).get("/loans");
      expect(own.body.data).toHaveLength(0);
      // a plain teacher cannot read a student's library record
      expect((await as(S.mathTeacher).get(`/students/${S.s1.id}`)).status).toBe(403);
    });

    it("returns late: fine = (5 days × Rs 20), copy back on the shelf, family told", async () => {
      notifyLog.length = 0;
      const res = await as(S.admin).post(`/loans/${loanId}/return`, {});
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: "RETURNED", fineAmount: 100, fineStatus: "UNPAID", lateDays: 5 });
      expect((await prisma.libraryCopy.findUniqueOrThrow({ where: { id: copies[0].id } })).status).toBe("AVAILABLE");
      expect(notifyLog.some((n) => n.title === "Library fine" && n.userIds.includes(S.parent1.id))).toBe(true);
      expect((await as(S.admin).post(`/loans/${loanId}/return`, {})).body.error.code).toBe("LOAN_CLOSED");
    });

    it("a librarian teacher may take cash for a fine but not waive it or add it to fees", async () => {
      expect((await as(S.otherTeacher).post(`/loans/${loanId}/fine`, { action: "WAIVE" })).status).toBe(403);
      expect((await as(S.otherTeacher).post(`/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" })).status).toBe(403);
    });

    it("staff add the fine to the student's fee record (LIBRARY head) through the fee service", async () => {
      const res = await as(S.admin).post(`/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" });
      expect(res.status).toBe(200);
      expect(res.body.data.fineStatus).toBe("CHARGED_TO_FEE");
      const record = await prisma.feeRecord.findUniqueOrThrow({ where: { id: res.body.data.feeRecordId }, include: { feeStructure: true } });
      expect(record).toMatchObject({ studentId: S.s1.id, tenantId: S.tenantId });
      expect(Number(record.finalAmount)).toBe(100);
      expect(record.feeStructure.feeType).toBe("LIBRARY");
      // the bill is named after the book, never after an internal id
      expect(record.remarks).toMatch(/^Library fine: /);
      expect(record.remarks).not.toContain(loanId);
      // the parent sees it among the child's fees
      const fees = await request(app).get(`/api/v1/fee/student/${S.s1.id}`).set(auth(S.parent1));
      expect(JSON.stringify(fees.body)).toContain(record.id);
      expect((await as(S.admin).post(`/loans/${loanId}/fine`, { action: "PAY" })).body.error.code).toBe("NO_UNPAID_FINE");
    });

    it("pay and waive", async () => {
      const book = await as(S.admin).post("/books", { title: "Fine book", copies: 2 });
      const [c1, c2] = book.body.data.copies;
      const l1 = (await as(S.admin).post("/loans", { copyId: c1.id, borrowerId: S.s2.id })).body.data.id;
      const l2 = (await as(S.admin).post("/loans", { copyId: c2.id, borrowerId: S.classTeacher.id })).body.data;
      expect(l2.dueDate).toBe(keyOf(addDays(todayDateOnly(), 30))); // teachers: 30 days
      await prisma.libraryLoan.updateMany({ where: { id: { in: [l1, l2.id] } }, data: { dueDate: addDays(todayDateOnly(), -3) } });
      await as(S.admin).post(`/loans/${l1}/return`, {});
      await as(S.admin).post(`/loans/${l2.id}/return`, { condition: "DAMAGED" });
      expect((await prisma.libraryCopy.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe("DAMAGED");
      const paid = await as(S.otherTeacher).post(`/loans/${l1}/fine`, { action: "PAY" });
      expect(paid.body.data.fineStatus).toBe("PAID");
      const waived = await as(S.principal).post(`/loans/${l2.id}/fine`, { action: "WAIVE", remarks: "first time" });
      expect(waived.body.data.fineStatus).toBe("WAIVED");
      // a teacher's fine can never go to student fees
      expect((await as(S.admin).post(`/loans/${l1}/fine`, { action: "CHARGE_TO_FEE" })).status).toBe(409);
    });

    it("auto-charges fines to fees when the school turns it on", async () => {
      await as(S.principal).put("/settings", { chargeFinesToFee: true });
      const book = await as(S.admin).post("/books", { title: "Auto fee", copies: 1 });
      const l = (await as(S.admin).post("/loans", { copyId: book.body.data.copies[0].id, borrowerId: S.s3.id })).body.data.id;
      await prisma.libraryLoan.update({ where: { id: l }, data: { dueDate: addDays(todayDateOnly(), -2) } });
      const ret = await as(S.admin).post(`/loans/${l}/return`, {});
      expect(ret.body.data.fineStatus).toBe("CHARGED_TO_FEE");
      await as(S.principal).put("/settings", { chargeFinesToFee: false });
    });

    it("lost book: replacement charge from the copy price, copy marked lost", async () => {
      const l = (await as(S.admin).post("/loans", { copyId: copies[1].id, borrowerId: S.s4.id })).body.data.id;
      const res = await as(S.admin).post(`/loans/${l}/lost`, {});
      expect(res.body.data).toMatchObject({ status: "LOST", fineAmount: 650, fineStatus: "UNPAID" });
      expect((await prisma.libraryCopy.findUniqueOrThrow({ where: { id: copies[1].id } })).status).toBe("LOST");
    });
  });

  describe("reservations", () => {
    let book: any;
    let loanId: string;

    it("a reader can reserve only when needed; queue order; parent reserves for own child", async () => {
      book = (await as(S.admin).post("/books", { title: "Popular", copies: 1 })).body.data;
      loanId = (await as(S.admin).post("/loans", { copyId: book.copies[0].id, borrowerId: S.s1.id })).body.data.id;
      const h1 = await as(S.s2).post("/holds", { bookId: book.id });
      expect(h1.status).toBe(201);
      expect(h1.body.data).toMatchObject({ status: "WAITING", position: 1 });
      const h2 = await as(S.parent3).post("/holds", { bookId: book.id, studentId: S.s3.id });
      expect(h2.body.data.position).toBe(2);
      expect((await as(S.parent3).post("/holds", { bookId: book.id, studentId: S.s1.id })).status).toBe(403);
      expect((await as(S.s2).post("/holds", { bookId: book.id })).body.error.code).toBe("ALREADY_RESERVED");
      expect((await as(S.s1).post("/holds", { bookId: book.id })).body.error.code).toBe("ALREADY_BORROWED");
    });

    it("renewal is refused while others wait", async () => {
      expect((await as(S.s1).post(`/loans/${loanId}/renew`)).body.error.code).toBe("BOOK_RESERVED");
    });

    it("on return the copy is kept for the first in line, who is told; nobody else can take it", async () => {
      notifyLog.length = 0;
      await as(S.admin).post(`/loans/${loanId}/return`, {});
      const copy = await prisma.libraryCopy.findUniqueOrThrow({ where: { id: book.copies[0].id } });
      expect(copy.status).toBe("ON_HOLD");
      expect(notifyLog.some((n) => n.title === "Reserved book ready" && n.userIds.includes(S.s2.id))).toBe(true);
      const holds = await as(S.s2).get("/holds");
      expect(holds.body.data[0]).toMatchObject({ status: "READY" });
      const other = await as(S.admin).post("/loans", { copyId: copy.id, borrowerId: S.s3.id });
      expect(other.body.error.code).toBe("COPY_ON_HOLD");
      const right = await as(S.admin).post("/loans", { copyId: copy.id, borrowerId: S.s2.id });
      expect(right.status).toBe(201);
      const h = await prisma.libraryHold.findFirstOrThrow({ where: { tenantId: S.tenantId, bookId: book.id, userId: S.s2.id } });
      expect(h.status).toBe("FULFILLED");
    });

    it("uncollected reservations expire in the daily job and pass the copy on; cancellation frees it", async () => {
      const l = await prisma.libraryLoan.findFirstOrThrow({ where: { tenantId: S.tenantId, bookId: book.id, status: "ACTIVE" } });
      await as(S.admin).post(`/loans/${l.id}/return`, {});
      const hold = await prisma.libraryHold.findFirstOrThrow({ where: { tenantId: S.tenantId, bookId: book.id, userId: S.s3.id } });
      expect(hold.status).toBe("READY");
      await prisma.libraryHold.update({ where: { id: hold.id }, data: { expiresAt: addDays(todayDateOnly(), -1) } });
      const r = await sendLibraryReminders(S.tenantId);
      expect(r.holdsExpired).toBe(1);
      expect((await prisma.libraryCopy.findUniqueOrThrow({ where: { id: book.copies[0].id } })).status).toBe("AVAILABLE");
      // reserving an available book keeps it aside straight away; the owner can cancel
      const h = await as(S.s4).post("/holds", { bookId: book.id });
      expect(h.body.data.status).toBe("READY");
      expect((await as(S.s1).del(`/holds/${h.body.data.id}`)).status).toBe(403);
      expect((await as(S.s4).del(`/holds/${h.body.data.id}`)).status).toBe(200);
      expect((await prisma.libraryCopy.findUniqueOrThrow({ where: { id: book.copies[0].id } })).status).toBe("AVAILABLE");
    });
  });

  describe("reminders, reports and isolation", () => {
    it("sends due-soon and overdue reminders once (then every 3 days)", async () => {
      const book = (await as(S.admin).post("/books", { title: "Reminder", copies: 2 })).body.data;
      const due = (await as(S.admin).post("/loans", { copyId: book.copies[0].id, borrowerId: S.s5.id, dueDate: keyOf(addDays(todayDateOnly(), 1)) })).body.data.id;
      const late = (await as(S.admin).post("/loans", { copyId: book.copies[1].id, borrowerId: S.mathTeacher.id })).body.data.id;
      await prisma.libraryLoan.update({ where: { id: late }, data: { dueDate: addDays(todayDateOnly(), -4) } });
      notifyLog.length = 0;
      const first = await runLibraryReminders(S.tenantId);
      expect(first).toMatchObject({ tenants: 1, dueSoon: 1, overdue: 1 });
      expect(notifyLog.some((n) => n.title === "Library book overdue" && n.userIds.includes(S.mathTeacher.id))).toBe(true);
      expect(notifyLog.some((n) => n.data?.loanId === due)).toBe(true);
      const again = await sendLibraryReminders(S.tenantId);
      expect(again).toMatchObject({ dueSoon: 0, overdue: 0 });
      expect((await as(S.s1).post("/reminders/run")).status).toBe(403);
      expect((await as(S.admin).post("/reminders/run")).status).toBe(200);
    });

    it("reports for staff and librarians, refused to students and plain teachers", async () => {
      const sum = await as(S.admin).get("/reports/summary");
      expect(sum.body.data).toMatchObject({ lost: 1, damaged: 1 });
      // "collected" is cash taken at the desk; fines moved to the fee record are shown apart
      const paid = await prisma.libraryLoan.aggregate({ where: { tenantId: S.tenantId, fineStatus: "PAID" }, _sum: { fineAmount: true } });
      const toFees = await prisma.libraryLoan.aggregate({ where: { tenantId: S.tenantId, fineStatus: "CHARGED_TO_FEE" }, _sum: { fineAmount: true } });
      expect(sum.body.data.finesCollected).toBe(Number(paid._sum.fineAmount ?? 0));
      expect(sum.body.data.finesAddedToFees).toBe(Number(toFees._sum.fineAmount ?? 0));
      expect(sum.body.data.finesAddedToFees).toBeGreaterThan(0);
      expect(sum.body.data.overdue).toBeGreaterThanOrEqual(1);
      const top = await as(S.otherTeacher).get("/reports/most-borrowed?limit=5");
      expect(top.body.data[0].loans).toBeGreaterThanOrEqual(2);
      expect((await as(S.admin).get("/reports/overdue")).body.data.length).toBeGreaterThanOrEqual(1);
      const inv = await as(S.admin).get("/reports/inventory");
      expect(inv.body.data.byLanguage.map((l: any) => l.name)).toContain("Urdu");
      const ld = await as(S.admin).get("/reports/lost-damaged");
      expect(ld.body.data.map((c: any) => c.status).sort()).toEqual(["DAMAGED", "LOST"]);
      expect((await as(S.s1).get("/reports/summary")).status).toBe(403);
      expect((await as(S.mathTeacher).get("/reports/summary")).status).toBe(403);
      // removing the duty takes the desk away again
      expect((await as(S.admin).del(`/librarians/${S.otherTeacher.id}`)).status).toBe(200);
      expect((await as(S.otherTeacher).get("/reports/summary")).status).toBe(403);
    });

    it("the reader is told when the desk cancels their reservation, not when they cancel it themselves", async () => {
      const b = (await as(S.admin).post("/books", { title: "Desk cancels", copies: 1 })).body.data;
      await as(S.admin).post("/loans", { copyId: b.copies[0].id, borrowerId: S.classTeacher.id });
      const own = (await as(S.s2).post("/holds", { bookId: b.id })).body.data;
      notifyLog.length = 0;
      expect((await as(S.s2).del(`/holds/${own.id}`)).status).toBe(200);
      expect(notifyLog.some((n) => n.title === "Reservation cancelled")).toBe(false);
      const again = (await as(S.s2).post("/holds", { bookId: b.id })).body.data;
      expect((await as(S.admin).del(`/holds/${again.id}`)).status).toBe(200);
      const told = notifyLog.find((n) => n.title === "Reservation cancelled");
      expect(told?.userIds).toContain(S.s2.id);
      expect(told?.userIds).toContain(S.parent2.id);
    });

    it("another school can neither see nor touch this school's catalogue or loans", async () => {
      const loan = await prisma.libraryLoan.findFirstOrThrow({ where: { tenantId: S.tenantId } });
      const hold = await prisma.libraryHold.findFirst({ where: { tenantId: S.tenantId } });
      const copy = await prisma.libraryCopy.findFirstOrThrow({ where: { tenantId: S.tenantId } });
      for (const u of [O.principal, O.admin, O.s1, O.parent1]) {
        expect([403, 404]).toContain((await as(u).get(`/books/${bookId}`)).status);
        expect([403, 404]).toContain((await as(u).get(`/loans/${loan.id}`)).status);
        expect([403, 404]).toContain((await as(u).get(`/students/${S.s1.id}`)).status);
        if (hold) expect([403, 404]).toContain((await as(u).del(`/holds/${hold.id}`)).status);
      }
      expect((await as(O.admin).post(`/loans/${loan.id}/return`, {})).status).toBe(404);
      expect((await as(O.admin).put(`/copies/${copy.id}`, { notes: "x" })).status).toBe(404);
      expect((await as(O.admin).post("/loans", { copyId: copy.id, borrowerId: O.s1.id })).status).toBe(404);
      expect((await as(O.admin).post("/loans", { copyCode: "ACC-000001", borrowerId: S.s1.id })).status).toBe(404);
      expect((await as(O.admin).post("/holds", { bookId })).status).toBe(404);
      const search = await as(O.s1).get("/books?q=Iqbal");
      expect(search.body.data).toHaveLength(0);
      expect((await as(O.admin).get("/loans")).body.data).toHaveLength(0);
    });
  });
});

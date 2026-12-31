// ═══════════════════════════════════════════════
// Library Service — catalogue (books + numbered copies with accession numbers /
// barcodes), CSV/XLSX catalogue import, search, issue / return / renew to
// students and staff with per-role due dates and loan limits, late fines per day
// (PKR, optionally charged to the student's fee record through the fee service),
// reservations (hold queue) when every copy is out, overdue reminders (cron),
// and reports. Students see their own loans; parents see their children's.
//
// Who runs the library: PRINCIPAL / ADMIN always, plus any teacher given the
// LIBRARIAN duty (see modules/duties). Money (waive / charge to fee) stays with
// the principal / administration.
// ═══════════════════════════════════════════════

import { LibraryCopyStatus, LibraryFineStatus, LibraryLoanStatus, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { isHttpUrl } from "../../utils/safeUrl";
import { Actor, assertStudentAccess, fullName, getParentChildIds, getParentsByStudent, isStaff } from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { addDays, daysBetween, keyOf, toDateOnly, todayDateOnly } from "../academic-common/dates";
import { canRun, requireDuty, requireSchoolStaff } from "../duties/staff-duties.service";
import { parseImportInput, RawRow } from "../import/import.service";
import * as feeService from "../fee/fee.service";

// ── Helpers ──

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const money = (x: number) => Math.round(x * 100) / 100;
const pkr = (x: number) => `Rs. ${money(x).toLocaleString("en-PK")}`;

async function requireLibrarian(actor: Actor) {
  await requireDuty(actor, "LIBRARIAN", "Only the librarian, principal or administration can do this");
}

export async function canManageLibrary(actor: Actor) {
  return canRun(actor, "LIBRARIAN");
}

const BORROWER_ROLES: UserRole[] = ["STUDENT", "TEACHER", "ADMIN", "PRINCIPAL"];

// ═══════════════ Settings ═══════════════

export const DEFAULT_LIBRARY_SETTINGS = {
  loanDaysStudent: 14,
  loanDaysTeacher: 30,
  loanDaysStaff: 30,
  maxLoansStudent: 3,
  maxLoansTeacher: 10,
  maxLoansStaff: 10,
  maxRenewals: 2,
  finePerDay: 10,
  maxFinePerLoan: null as number | null,
  graceDays: 0,
  lostBookCharge: 1000,
  holdPickupDays: 3,
  chargeFinesToFee: false,
  reminderDaysBefore: 1,
};
export type LibrarySettingsView = typeof DEFAULT_LIBRARY_SETTINGS;

export async function loadSettings(tenantId: string): Promise<LibrarySettingsView> {
  const s = await prisma.librarySettings.findUnique({ where: { tenantId } });
  if (!s) return { ...DEFAULT_LIBRARY_SETTINGS };
  return {
    loanDaysStudent: s.loanDaysStudent,
    loanDaysTeacher: s.loanDaysTeacher,
    loanDaysStaff: s.loanDaysStaff,
    maxLoansStudent: s.maxLoansStudent,
    maxLoansTeacher: s.maxLoansTeacher,
    maxLoansStaff: s.maxLoansStaff,
    maxRenewals: s.maxRenewals,
    finePerDay: num(s.finePerDay),
    maxFinePerLoan: s.maxFinePerLoan == null ? null : num(s.maxFinePerLoan),
    graceDays: s.graceDays,
    lostBookCharge: num(s.lostBookCharge),
    holdPickupDays: s.holdPickupDays,
    chargeFinesToFee: s.chargeFinesToFee,
    reminderDaysBefore: s.reminderDaysBefore,
  };
}

export async function getSettings(actor: Actor) {
  return { ...(await loadSettings(actor.tenantId)), canManage: await canManageLibrary(actor), canAdminister: isStaff(actor) };
}

export async function updateSettings(actor: Actor, input: Partial<LibrarySettingsView>) {
  requireSchoolStaff(actor, "Only the principal or administration can change library rules");
  const data = { ...input, updatedBy: actor.userId } as Prisma.LibrarySettingsUncheckedCreateInput;
  delete (data as any).tenantId;
  await prisma.librarySettings.upsert({ where: { tenantId: actor.tenantId }, create: { ...data, tenantId: actor.tenantId }, update: data });
  return getSettings(actor);
}

function loanDaysFor(s: LibrarySettingsView, role: UserRole) {
  return role === "STUDENT" ? s.loanDaysStudent : role === "TEACHER" ? s.loanDaysTeacher : s.loanDaysStaff;
}
function maxLoansFor(s: LibrarySettingsView, role: UserRole) {
  return role === "STUDENT" ? s.maxLoansStudent : role === "TEACHER" ? s.maxLoansTeacher : s.maxLoansStaff;
}

/** Fine for returning on `on` a loan due `due` (date-only). */
export function computeFine(s: Pick<LibrarySettingsView, "finePerDay" | "graceDays" | "maxFinePerLoan">, due: Date, on: Date): { lateDays: number; fine: number } {
  const lateDays = Math.max(0, daysBetween(due, on));
  if (lateDays === 0 || lateDays <= s.graceDays) return { lateDays, fine: 0 };
  let fine = money(lateDays * s.finePerDay);
  if (s.maxFinePerLoan != null && fine > s.maxFinePerLoan) fine = money(s.maxFinePerLoan);
  return { lateDays, fine };
}

// ═══════════════ Catalogue ═══════════════

export interface BookInput {
  title: string;
  author?: string | null;
  isbn?: string | null;
  category?: string | null;
  language?: string;
  publisher?: string | null;
  publishYear?: number | null;
  edition?: string | null;
  description?: string | null;
  coverImageUrl?: string | null;
  shelfLocation?: string | null;
  copies?: number;
  accessionNumbers?: string[];
  copyPrice?: number | null;
}

const normIsbn = (v?: string | null) => (v ? v.replace(/[^0-9Xx]/g, "").toUpperCase() || null : null);

function formatBook(b: any, counts?: { total: number; available: number; onLoan: number; waitingHolds: number }) {
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    isbn: b.isbn,
    category: b.category,
    language: b.language,
    publisher: b.publisher,
    publishYear: b.publishYear,
    edition: b.edition,
    description: b.description,
    coverImageUrl: b.coverImageUrl,
    shelfLocation: b.shelfLocation,
    createdAt: b.createdAt,
    ...(counts ?? {}),
  };
}

function formatCopy(c: any) {
  return {
    id: c.id,
    bookId: c.bookId,
    accessionNumber: c.accessionNumber,
    barcode: c.barcode,
    status: c.status as LibraryCopyStatus,
    condition: c.condition,
    shelfLocation: c.shelfLocation,
    price: c.price == null ? null : num(c.price),
    acquiredAt: c.acquiredAt,
    notes: c.notes,
  };
}

async function bookCounts(tenantId: string, bookIds: string[]) {
  const map = new Map<string, { total: number; available: number; onLoan: number; waitingHolds: number }>();
  if (bookIds.length === 0) return map;
  for (const id of bookIds) map.set(id, { total: 0, available: 0, onLoan: 0, waitingHolds: 0 });
  const groups = await prisma.libraryCopy.groupBy({
    by: ["bookId", "status"],
    where: { tenantId, bookId: { in: bookIds }, isDeleted: false, status: { notIn: ["WITHDRAWN"] } },
    _count: { _all: true },
  });
  for (const g of groups) {
    const m = map.get(g.bookId)!;
    if (g.status !== "LOST") m.total += g._count._all;
    if (g.status === "AVAILABLE") m.available += g._count._all;
    if (g.status === "ON_LOAN") m.onLoan += g._count._all;
  }
  const holds = await prisma.libraryHold.groupBy({ by: ["bookId"], where: { tenantId, bookId: { in: bookIds }, status: "WAITING" }, _count: { _all: true } });
  for (const h of holds) map.get(h.bookId)!.waitingHolds = h._count._all;
  return map;
}

/** Next free accession numbers ACC-000123 for this school. */
async function nextAccessionNumbers(tx: Prisma.TransactionClient, tenantId: string, n: number): Promise<string[]> {
  const scope = `LIB:${tenantId}`;
  const counter = await tx.idCounter.upsert({
    where: { scope_prefix: { scope, prefix: "ACC" } },
    create: { scope, prefix: "ACC", lastValue: n },
    update: { lastValue: { increment: n } },
  });
  const first = counter.lastValue - n + 1;
  return Array.from({ length: n }, (_, i) => `ACC-${String(first + i).padStart(6, "0")}`);
}

async function addCopiesTx(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bookId: string,
  input: { count?: number; accessionNumbers?: string[]; barcodes?: string[]; shelfLocation?: string | null; price?: number | null; condition?: string | null }
) {
  const given = (input.accessionNumbers ?? []).map((a) => a.trim()).filter(Boolean);
  const count = Math.max(given.length, input.count ?? (given.length || 1));
  if (count > 500) throw ApiError.badRequest("At most 500 copies at a time", "TOO_MANY_COPIES");
  const generated = await nextAccessionNumbers(tx, tenantId, count - given.length);
  const numbers = [...given, ...generated];
  const barcodes = input.barcodes ?? [];
  const dupe = await tx.libraryCopy.findFirst({ where: { tenantId, OR: [{ accessionNumber: { in: numbers } }, ...(barcodes.length ? [{ barcode: { in: barcodes } }] : [])] }, select: { accessionNumber: true } });
  if (dupe) throw ApiError.conflict(`Accession number or barcode already used (${dupe.accessionNumber})`, "COPY_EXISTS");
  await tx.libraryCopy.createMany({
    data: numbers.map((accessionNumber, i) => ({
      tenantId,
      bookId,
      accessionNumber,
      barcode: barcodes[i] || null,
      shelfLocation: input.shelfLocation ?? null,
      price: input.price ?? null,
      condition: input.condition ?? "GOOD",
      acquiredAt: new Date(),
    })),
  });
  return numbers;
}

export async function createBook(actor: Actor, input: BookInput) {
  await requireLibrarian(actor);
  // One ISBN is one title: a second book with it would split the copies and
  // the waiting line between two cards. The import already merges on ISBN.
  const isbn = normIsbn(input.isbn);
  if (isbn) {
    const same = await prisma.libraryBook.findFirst({ where: { tenantId: actor.tenantId, isDeleted: false, isbn }, select: { id: true } });
    if (same) throw ApiError.conflict("A book with this ISBN is already in the catalogue. Open that book and add copies to it.", "ISBN_EXISTS");
  }
  const book = await prisma.$transaction(async (tx) => {
    const b = await tx.libraryBook.create({
      data: {
        tenantId: actor.tenantId,
        title: input.title.trim(),
        author: input.author ?? null,
        isbn: normIsbn(input.isbn),
        category: input.category ?? null,
        language: input.language ?? "English",
        publisher: input.publisher ?? null,
        publishYear: input.publishYear ?? null,
        edition: input.edition ?? null,
        description: input.description ?? null,
        coverImageUrl: input.coverImageUrl ?? null,
        shelfLocation: input.shelfLocation ?? null,
        createdBy: actor.userId,
      },
    });
    const copies = input.copies ?? (input.accessionNumbers?.length ? input.accessionNumbers.length : 1);
    if (copies > 0) await addCopiesTx(tx, actor.tenantId, b.id, { count: copies, accessionNumbers: input.accessionNumbers, shelfLocation: input.shelfLocation, price: input.copyPrice });
    return b;
  });
  return getBook(actor, book.id);
}

export interface BookFilters {
  q?: string;
  category?: string;
  language?: string;
  availableOnly?: boolean;
  page: number;
  limit: number;
}

export async function listBooks(actor: Actor, f: BookFilters) {
  const where: Prisma.LibraryBookWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.category) where.category = { equals: f.category, mode: "insensitive" };
  if (f.language) where.language = { equals: f.language, mode: "insensitive" };
  if (f.q) {
    const q = f.q.trim();
    const isbn = normIsbn(q);
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { author: { contains: q, mode: "insensitive" } },
      { publisher: { contains: q, mode: "insensitive" } },
      { category: { contains: q, mode: "insensitive" } },
      ...(isbn && isbn.length >= 4 ? [{ isbn: { contains: isbn } }] : []),
      { copies: { some: { isDeleted: false, OR: [{ accessionNumber: { equals: q, mode: "insensitive" as const } }, { barcode: q }] } } },
    ];
  }
  if (f.availableOnly) where.copies = { some: { isDeleted: false, status: "AVAILABLE" } };
  const [rows, total] = await Promise.all([
    prisma.libraryBook.findMany({ where, orderBy: { title: "asc" }, skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.libraryBook.count({ where }),
  ]);
  const counts = await bookCounts(actor.tenantId, rows.map((r) => r.id));
  return { items: rows.map((b) => formatBook(b, counts.get(b.id))), total };
}

export async function listCategories(actor: Actor) {
  const rows = await prisma.libraryBook.groupBy({ by: ["category"], where: { tenantId: actor.tenantId, isDeleted: false, category: { not: null } }, _count: { _all: true }, orderBy: { category: "asc" } });
  const langs = await prisma.libraryBook.groupBy({ by: ["language"], where: { tenantId: actor.tenantId, isDeleted: false }, _count: { _all: true }, orderBy: { language: "asc" } });
  return { categories: rows.map((r) => ({ name: r.category, count: r._count._all })), languages: langs.map((l) => ({ name: l.language, count: l._count._all })) };
}

async function loadBook(actor: Actor, id: string) {
  const b = await prisma.libraryBook.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!b) throw ApiError.notFound("Book not found", "BOOK_NOT_FOUND");
  return b;
}

export async function getBook(actor: Actor, id: string) {
  const b = await loadBook(actor, id);
  const counts = (await bookCounts(actor.tenantId, [b.id])).get(b.id);
  const manage = await canManageLibrary(actor);
  const copies = manage
    ? (await prisma.libraryCopy.findMany({ where: { tenantId: actor.tenantId, bookId: b.id, isDeleted: false }, orderBy: { accessionNumber: "asc" } })).map(formatCopy)
    : undefined;
  const myHold = await prisma.libraryHold.findFirst({ where: { tenantId: actor.tenantId, bookId: b.id, userId: actor.userId, status: { in: ["WAITING", "READY"] } } });
  return { ...formatBook(b, counts), copies, myHold: myHold ? formatHold(myHold) : null };
}

export async function updateBook(actor: Actor, id: string, input: Partial<BookInput>) {
  await requireLibrarian(actor);
  await loadBook(actor, id);
  const { copies: _c, accessionNumbers: _a, copyPrice: _p, ...rest } = input;
  await prisma.libraryBook.update({ where: { id }, data: { ...rest, ...(rest.isbn !== undefined ? { isbn: normIsbn(rest.isbn) } : {}) } });
  return getBook(actor, id);
}

export async function deleteBook(actor: Actor, id: string) {
  await requireLibrarian(actor);
  await loadBook(actor, id);
  const active = await prisma.libraryLoan.count({ where: { tenantId: actor.tenantId, bookId: id, status: "ACTIVE" } });
  if (active > 0) throw ApiError.conflict("Copies of this book are still on loan", "BOOK_ON_LOAN");
  await prisma.$transaction([
    prisma.libraryBook.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date() } }),
    prisma.libraryCopy.updateMany({ where: { tenantId: actor.tenantId, bookId: id }, data: { status: "WITHDRAWN", isDeleted: true } }),
    prisma.libraryHold.updateMany({ where: { tenantId: actor.tenantId, bookId: id, status: { in: ["WAITING", "READY"] } }, data: { status: "CANCELLED", cancelledAt: new Date() } }),
  ]);
  return { id, deleted: true };
}

export async function addCopies(actor: Actor, bookId: string, input: { count?: number; accessionNumbers?: string[]; barcodes?: string[]; shelfLocation?: string | null; price?: number | null; condition?: string | null }) {
  await requireLibrarian(actor);
  await loadBook(actor, bookId);
  // Copies added later cost the same and sit on the same shelf as the book's
  // newest copy unless the caller says otherwise, so the lost-book charge
  // does not silently fall back to the flat fee.
  if (input.price === undefined || input.shelfLocation === undefined) {
    const last = await prisma.libraryCopy.findFirst({ where: { tenantId: actor.tenantId, bookId, isDeleted: false }, orderBy: { createdAt: "desc" }, select: { price: true, shelfLocation: true } });
    if (last) {
      input = {
        ...input,
        price: input.price === undefined ? (last.price == null ? null : Number(last.price)) : input.price,
        shelfLocation: input.shelfLocation === undefined ? last.shelfLocation : input.shelfLocation,
      };
    }
  }
  const created = await prisma.$transaction((tx) => addCopiesTx(tx, actor.tenantId, bookId, input));
  // A new copy may serve the first person waiting.
  await serveWaitingHolds(actor.tenantId, bookId);
  return { created, book: await getBook(actor, bookId) };
}

async function loadCopy(actor: Actor, id: string) {
  const c = await prisma.libraryCopy.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: { book: true } });
  if (!c || c.book.isDeleted) throw ApiError.notFound("Copy not found", "COPY_NOT_FOUND");
  return c;
}

export async function findCopyByCode(actor: Actor, code: string) {
  await requireLibrarian(actor);
  const c = await prisma.libraryCopy.findFirst({
    where: { tenantId: actor.tenantId, isDeleted: false, OR: [{ barcode: code.trim() }, { accessionNumber: { equals: code.trim(), mode: "insensitive" } }] },
    include: { book: true },
  });
  if (!c) throw ApiError.notFound("No copy with this barcode / accession number", "COPY_NOT_FOUND");
  const loan = await prisma.libraryLoan.findFirst({ where: { tenantId: actor.tenantId, copyId: c.id, status: "ACTIVE" } });
  return { copy: formatCopy(c), book: formatBook(c.book), activeLoan: loan ? (await formatLoans(actor.tenantId, [loan]))[0] : null };
}

export async function updateCopy(actor: Actor, id: string, input: { status?: "AVAILABLE" | "DAMAGED" | "LOST" | "WITHDRAWN"; condition?: string | null; shelfLocation?: string | null; barcode?: string | null; price?: number | null; notes?: string | null }) {
  await requireLibrarian(actor);
  const c = await loadCopy(actor, id);
  if (input.status && c.status === "ON_LOAN") throw ApiError.conflict("This copy is on loan — return it first", "COPY_ON_LOAN");
  if (input.barcode) {
    const dupe = await prisma.libraryCopy.findFirst({ where: { tenantId: actor.tenantId, barcode: input.barcode, id: { not: id } } });
    if (dupe) throw ApiError.conflict("Barcode already used by another copy", "COPY_EXISTS");
  }
  if (input.status && input.status !== "AVAILABLE" && c.status === "ON_HOLD") {
    await prisma.libraryHold.updateMany({ where: { tenantId: actor.tenantId, copyId: id, status: "READY" }, data: { status: "WAITING", copyId: null, readyAt: null, expiresAt: null } });
  }
  const updated = await prisma.libraryCopy.update({ where: { id }, data: input });
  if (input.status === "AVAILABLE") await serveWaitingHolds(actor.tenantId, c.bookId);
  return formatCopy(updated);
}

export async function withdrawCopy(actor: Actor, id: string) {
  await requireLibrarian(actor);
  const c = await loadCopy(actor, id);
  if (c.status === "ON_LOAN") throw ApiError.conflict("This copy is on loan — return it first", "COPY_ON_LOAN");
  await prisma.libraryCopy.update({ where: { id }, data: { status: "WITHDRAWN", isDeleted: true } });
  return { id, withdrawn: true };
}

// ── Import (CSV / XLSX) ──

const IMPORT_KEYS: Record<string, keyof BookInput | "barcodes" | "price"> = {
  title: "title", booktitle: "title", name: "title", firstname: "title",
  author: "author", authors: "author", writer: "author",
  isbn: "isbn", isbn13: "isbn", isbn10: "isbn",
  category: "category", genre: "category", subject: "category", specialization: "category",
  language: "language", lang: "language",
  publisher: "publisher", year: "publishYear", publishyear: "publishYear", publishedyear: "publishYear",
  edition: "edition", description: "description",
  copies: "copies", quantity: "copies", qty: "copies",
  shelf: "shelfLocation", shelflocation: "shelfLocation", location: "shelfLocation", rack: "shelfLocation",
  accession: "accessionNumbers", accessionnumber: "accessionNumbers", accessionnumbers: "accessionNumbers", accno: "accessionNumbers",
  barcode: "barcodes", barcodes: "barcodes",
  cover: "coverImageUrl", coverimage: "coverImageUrl", coverimageurl: "coverImageUrl", coverurl: "coverImageUrl",
  price: "price", copyprice: "price",
};

export const IMPORT_TEMPLATE = {
  headers: ["Title", "Author", "ISBN", "Category", "Language", "Publisher", "Year", "Copies", "Shelf", "Accession", "Barcode", "Price", "Cover"],
  sample: ["Bang-e-Dra", "Allama Muhammad Iqbal", "9789694160016", "Poetry", "Urdu", "Iqbal Academy", "1924", "2", "U-3", "", "", "650", ""],
};

export function importTemplateCsv(): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return `\uFEFF${IMPORT_TEMPLATE.headers.join(",")}\n${IMPORT_TEMPLATE.sample.map(esc).join(",")}\n`;
}

const splitList = (v?: string) => (v ? v.split(/[;|]/).map((s) => s.trim()).filter(Boolean) : []);
const isHttp = (v: string) => isHttpUrl(v);

export async function importCatalogue(actor: Actor, input: { file?: { buffer: Buffer; originalname: string; mimetype: string }; csv?: string }) {
  await requireLibrarian(actor);
  const rows: RawRow[] = await parseImportInput(input);
  const errors: Array<{ row: number; message: string }> = [];
  let booksCreated = 0;
  let copiesAdded = 0;
  for (let i = 0; i < rows.length; i++) {
    const rowNo = i + 2;
    const r: Record<string, string> = {};
    for (const [k, v] of Object.entries(rows[i])) {
      const key = IMPORT_KEYS[k.toLowerCase().replace(/[^a-z0-9]/g, "")];
      if (key && v !== "") r[key] = v;
    }
    if (!r.title) {
      errors.push({ row: rowNo, message: "Title is required" });
      continue;
    }
    const copies = r.copies ? parseInt(r.copies, 10) : undefined;
    if (r.copies && (!Number.isFinite(copies) || copies! < 0 || copies! > 500)) {
      errors.push({ row: rowNo, message: "Copies must be a number between 0 and 500" });
      continue;
    }
    const year = r.publishYear ? parseInt(r.publishYear, 10) : null;
    if (r.publishYear && (!year || year < 1000 || year > 2100)) {
      errors.push({ row: rowNo, message: "Year must be a 4-digit year" });
      continue;
    }
    const price = r.price ? Number(r.price.replace(/[^0-9.]/g, "")) : null;
    if (r.coverImageUrl && !isHttp(r.coverImageUrl)) {
      errors.push({ row: rowNo, message: "Cover must be an http(s) link" });
      continue;
    }
    const accessionNumbers = splitList(r.accessionNumbers);
    const barcodes = splitList(r.barcodes);
    try {
      await prisma.$transaction(async (tx) => {
        const isbn = normIsbn(r.isbn);
        // Same ISBN (or same title + author) already catalogued → add copies to it.
        let book = await tx.libraryBook.findFirst({
          where: {
            tenantId: actor.tenantId,
            isDeleted: false,
            ...(isbn ? { isbn } : { title: { equals: r.title.trim(), mode: "insensitive" as const }, author: r.author ? { equals: r.author.trim(), mode: "insensitive" as const } : null }),
          },
        });
        if (!book) {
          book = await tx.libraryBook.create({
            data: {
              tenantId: actor.tenantId,
              title: r.title.trim().slice(0, 300),
              author: r.author?.slice(0, 200) ?? null,
              isbn,
              category: r.category?.slice(0, 100) ?? null,
              language: r.language?.slice(0, 50) || "English",
              publisher: r.publisher?.slice(0, 200) ?? null,
              publishYear: year,
              edition: r.edition?.slice(0, 50) ?? null,
              description: r.description?.slice(0, 5000) ?? null,
              coverImageUrl: r.coverImageUrl ?? null,
              shelfLocation: r.shelfLocation?.slice(0, 100) ?? null,
              createdBy: actor.userId,
            },
          });
          booksCreated++;
        }
        const n = Math.max(accessionNumbers.length, copies ?? (accessionNumbers.length || 1));
        if (n > 0) {
          const made = await addCopiesTx(tx, actor.tenantId, book.id, { count: n, accessionNumbers, barcodes, shelfLocation: r.shelfLocation ?? book.shelfLocation, price: price && Number.isFinite(price) ? price : null });
          copiesAdded += made.length;
        }
      });
    } catch (err: any) {
      errors.push({ row: rowNo, message: err instanceof ApiError ? err.message : "Could not save this row" });
    }
  }
  return { totalRows: rows.length, booksCreated, copiesAdded, failed: errors.length, errors };
}

// ═══════════════ Loans ═══════════════

async function formatLoans(tenantId: string, loans: any[]) {
  const userIds = [...new Set(loans.map((l) => l.borrowerId))];
  const users = userIds.length ? await prisma.user.findMany({ where: { tenantId, id: { in: userIds } }, select: { id: true, uniqueId: true, firstName: true, lastName: true } }) : [];
  const students = userIds.length
    ? await prisma.student.findMany({ where: { tenantId, userId: { in: userIds } }, select: { userId: true, class: { select: { name: true } }, section: { select: { name: true } } } })
    : [];
  const uById = new Map(users.map((u) => [u.id, u]));
  const sById = new Map(students.map((s) => [s.userId, s]));
  const bookIds = [...new Set(loans.map((l) => l.bookId))];
  const copyIds = [...new Set(loans.map((l) => l.copyId))];
  const [books, copies] = await Promise.all([
    prisma.libraryBook.findMany({ where: { id: { in: bookIds }, tenantId }, select: { id: true, title: true, author: true, coverImageUrl: true } }),
    prisma.libraryCopy.findMany({ where: { id: { in: copyIds }, tenantId }, select: { id: true, accessionNumber: true, barcode: true } }),
  ]);
  const bById = new Map(books.map((b) => [b.id, b]));
  const cById = new Map(copies.map((c) => [c.id, c]));
  const settings = await loadSettings(tenantId);
  const today = todayDateOnly();
  return loans.map((l) => {
    const u = uById.get(l.borrowerId);
    const st = sById.get(l.borrowerId);
    const overdueDays = l.status === "ACTIVE" ? Math.max(0, daysBetween(l.dueDate, today)) : 0;
    const accruing = l.status === "ACTIVE" ? computeFine(settings, l.dueDate, today).fine : 0;
    return {
      id: l.id,
      status: l.status as LibraryLoanStatus,
      book: bById.get(l.bookId) ?? { id: l.bookId, title: "—" },
      copy: cById.get(l.copyId) ?? { id: l.copyId },
      borrower: { id: l.borrowerId, role: l.borrowerRole, uniqueId: u?.uniqueId, name: fullName(u), className: st ? `${st.class.name}${st.section ? ` ${st.section.name}` : ""}` : null },
      issuedAt: l.issuedAt,
      dueDate: keyOf(l.dueDate),
      returnedAt: l.returnedAt,
      renewCount: l.renewCount,
      isOverdue: overdueDays > 0,
      overdueDays,
      accruingFine: accruing,
      fineAmount: num(l.fineAmount),
      fineStatus: l.fineStatus as LibraryFineStatus,
      feeRecordId: l.feeRecordId,
      returnCondition: l.returnCondition,
      remarks: l.remarks,
    };
  });
}

async function resolveBorrower(actor: Actor, input: { borrowerId?: string; borrowerCode?: string }) {
  if (!input.borrowerId && !input.borrowerCode) throw ApiError.badRequest("borrowerId or borrowerCode is required", "VALIDATION_ERROR");
  const user = await prisma.user.findFirst({
    where: { tenantId: actor.tenantId, isDeleted: false, ...(input.borrowerId ? { id: input.borrowerId } : { uniqueId: input.borrowerCode!.trim().toUpperCase() }) },
    select: { id: true, role: true, isActive: true, firstName: true, lastName: true, uniqueId: true },
  });
  if (!user) throw ApiError.notFound("Borrower not found in this school", "BORROWER_NOT_FOUND");
  if (!BORROWER_ROLES.includes(user.role)) throw ApiError.badRequest("Books can be issued to students and staff only", "INVALID_BORROWER");
  if (!user.isActive) throw ApiError.badRequest("This account is not active", "BORROWER_INACTIVE");
  if (user.role === "STUDENT") {
    const st = await prisma.student.findFirst({ where: { userId: user.id, tenantId: actor.tenantId, isDeleted: false }, select: { status: true } });
    if (!st || st.status !== "ACTIVE") throw ApiError.badRequest("This student is not active", "BORROWER_INACTIVE");
  }
  return user;
}

export interface IssueInput {
  copyId?: string;
  copyCode?: string;
  borrowerId?: string;
  borrowerCode?: string;
  dueDate?: string;
  remarks?: string | null;
}

export async function issueLoan(actor: Actor, input: IssueInput) {
  await requireLibrarian(actor);
  const settings = await loadSettings(actor.tenantId);
  const borrower = await resolveBorrower(actor, input);
  if (!input.copyId && !input.copyCode) throw ApiError.badRequest("copyId or copyCode is required", "VALIDATION_ERROR");
  const copy = await prisma.libraryCopy.findFirst({
    where: {
      tenantId: actor.tenantId,
      isDeleted: false,
      ...(input.copyId ? { id: input.copyId } : { OR: [{ barcode: input.copyCode!.trim() }, { accessionNumber: { equals: input.copyCode!.trim(), mode: "insensitive" as const } }] }),
    },
    include: { book: true },
  });
  if (!copy || copy.book.isDeleted) throw ApiError.notFound("Copy not found", "COPY_NOT_FOUND");

  const today = todayDateOnly();
  const due = input.dueDate ? toDateOnly(input.dueDate) : addDays(today, loanDaysFor(settings, borrower.role));
  if (due.getTime() < today.getTime()) throw ApiError.badRequest("Due date cannot be in the past", "INVALID_DUE_DATE");

  const loan = await prisma.$transaction(async (tx) => {
    // Serialise issues per borrower so two desks cannot exceed the limit together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lib:${actor.tenantId}:${borrower.id}`}))`;
    const fresh = await tx.libraryCopy.findUnique({ where: { id: copy.id } });
    if (!fresh) throw ApiError.notFound("Copy not found", "COPY_NOT_FOUND");
    let holdToFulfil: string | null = null;
    if (fresh.status === "ON_HOLD") {
      const hold = await tx.libraryHold.findFirst({ where: { tenantId: actor.tenantId, copyId: copy.id, status: "READY" } });
      if (!hold || hold.userId !== borrower.id) throw ApiError.conflict("This copy is kept aside for another reader", "COPY_ON_HOLD");
      holdToFulfil = hold.id;
    } else if (fresh.status !== "AVAILABLE") {
      throw ApiError.conflict(`This copy is not available (${fresh.status.replace("_", " ").toLowerCase()})`, "COPY_NOT_AVAILABLE");
    }
    const active = await tx.libraryLoan.count({ where: { tenantId: actor.tenantId, borrowerId: borrower.id, status: "ACTIVE" } });
    const limit = maxLoansFor(settings, borrower.role);
    if (active >= limit) throw ApiError.conflict(`Loan limit reached (${active}/${limit} books)`, "LOAN_LIMIT_REACHED");
    const sameBook = await tx.libraryLoan.findFirst({ where: { tenantId: actor.tenantId, borrowerId: borrower.id, bookId: copy.bookId, status: "ACTIVE" } });
    if (sameBook) throw ApiError.conflict("This reader already has a copy of this book", "ALREADY_BORROWED");
    const moved = await tx.libraryCopy.updateMany({ where: { id: copy.id, status: fresh.status }, data: { status: "ON_LOAN" } });
    if (moved.count !== 1) throw ApiError.conflict("This copy was just issued to someone else", "COPY_NOT_AVAILABLE");
    if (holdToFulfil) await tx.libraryHold.update({ where: { id: holdToFulfil }, data: { status: "FULFILLED", fulfilledAt: new Date() } });
    else {
      // A waiting reservation by this reader for this book is now fulfilled.
      await tx.libraryHold.updateMany({ where: { tenantId: actor.tenantId, bookId: copy.bookId, userId: borrower.id, status: "WAITING" }, data: { status: "FULFILLED", fulfilledAt: new Date() } });
    }
    return tx.libraryLoan.create({
      data: {
        tenantId: actor.tenantId,
        copyId: copy.id,
        bookId: copy.bookId,
        borrowerId: borrower.id,
        borrowerRole: borrower.role,
        dueDate: due,
        issuedBy: actor.userId,
        remarks: input.remarks ?? null,
      },
    });
  });
  await notifyBorrower(actor.tenantId, borrower.id, borrower.role, {
    template: tpl("library.issued", { book: copy.book.title, borrower: fullName(borrower), dueDate: keyOf(due) }),
    data: { kind: "library-loan", loanId: loan.id },
  });
  return (await formatLoans(actor.tenantId, [loan]))[0];
}

async function loadLoan(actor: Actor, id: string) {
  const l = await prisma.libraryLoan.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!l) throw ApiError.notFound("Loan not found", "LOAN_NOT_FOUND");
  return l;
}

/** Managers see every loan; others only their own (parents: their children's). */
async function assertLoanVisible(actor: Actor, loan: { borrowerId: string }) {
  if (await canManageLibrary(actor)) return;
  if (loan.borrowerId === actor.userId) return;
  if (actor.role === "PARENT") {
    const children = await getParentChildIds(actor.tenantId, actor.userId);
    if (children.includes(loan.borrowerId)) return;
  }
  throw ApiError.forbidden("You can only see your own library records", "NOT_OWNER");
}

export async function getLoan(actor: Actor, id: string) {
  const l = await loadLoan(actor, id);
  await assertLoanVisible(actor, l);
  return (await formatLoans(actor.tenantId, [l]))[0];
}

export interface LoanFilters {
  status?: "ACTIVE" | "RETURNED" | "LOST" | "OVERDUE";
  borrowerId?: string;
  studentId?: string;
  bookId?: string;
  q?: string;
  fineStatus?: LibraryFineStatus;
  page: number;
  limit: number;
}

export async function listLoans(actor: Actor, f: LoanFilters) {
  const where: Prisma.LibraryLoanWhereInput = { tenantId: actor.tenantId };
  const manage = await canManageLibrary(actor);
  if (!manage) {
    if (actor.role === "PARENT") {
      const children = await getParentChildIds(actor.tenantId, actor.userId);
      const wanted = f.studentId ?? f.borrowerId;
      if (wanted && !children.includes(wanted)) throw ApiError.forbidden("You can only see your own children's records", "NOT_OWNER");
      where.borrowerId = wanted ? wanted : { in: children };
    } else {
      const wanted = f.studentId ?? f.borrowerId;
      if (wanted && wanted !== actor.userId) throw ApiError.forbidden("You can only see your own library records", "NOT_OWNER");
      where.borrowerId = actor.userId;
    }
  } else if (f.studentId || f.borrowerId) {
    where.borrowerId = (f.studentId ?? f.borrowerId)!;
  }
  if (f.bookId) where.bookId = f.bookId;
  if (f.fineStatus) where.fineStatus = f.fineStatus;
  if (f.status === "OVERDUE") {
    where.status = "ACTIVE";
    where.dueDate = { lt: todayDateOnly() };
  } else if (f.status) where.status = f.status;
  if (f.q && manage) {
    const q = f.q.trim();
    const users = await prisma.user.findMany({
      where: { tenantId: actor.tenantId, OR: [{ uniqueId: { contains: q, mode: "insensitive" } }, { firstName: { contains: q, mode: "insensitive" } }, { lastName: { contains: q, mode: "insensitive" } }] },
      select: { id: true },
      take: 200,
    });
    where.OR = [
      { borrowerId: { in: users.map((u) => u.id) } },
      { book: { title: { contains: q, mode: "insensitive" } } },
      { copy: { OR: [{ accessionNumber: { equals: q, mode: "insensitive" } }, { barcode: q }] } },
    ];
  }
  const [rows, total] = await Promise.all([
    prisma.libraryLoan.findMany({ where, orderBy: [{ status: "asc" }, { dueDate: "asc" }], skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.libraryLoan.count({ where }),
  ]);
  return { items: await formatLoans(actor.tenantId, rows), total };
}

export async function returnLoan(actor: Actor, id: string, input: { condition?: "GOOD" | "DAMAGED"; remarks?: string | null; returnDate?: string }) {
  await requireLibrarian(actor);
  const settings = await loadSettings(actor.tenantId);
  const loan = await loadLoan(actor, id);
  if (loan.status !== "ACTIVE") throw ApiError.conflict("This book was already returned", "LOAN_CLOSED");
  const today = todayDateOnly();
  const on = input.returnDate ? toDateOnly(input.returnDate) : today;
  if (on.getTime() > today.getTime()) throw ApiError.badRequest("Return date cannot be in the future", "INVALID_DATE");
  if (on.getTime() < toDateOnly(loan.issuedAt).getTime()) throw ApiError.badRequest("Return date is before the issue date", "INVALID_DATE");
  const { fine, lateDays } = computeFine(settings, loan.dueDate, on);
  const damaged = input.condition === "DAMAGED";
  const updated = await prisma.$transaction(async (tx) => {
    const closed = await tx.libraryLoan.updateMany({
      where: { id, status: "ACTIVE" },
      data: {
        status: "RETURNED",
        returnedAt: input.returnDate ? new Date(on.getTime() + 12 * 3600000) : new Date(),
        returnedTo: actor.userId,
        returnCondition: input.condition ?? "GOOD",
        fineAmount: fine,
        fineStatus: fine > 0 ? "UNPAID" : "NONE",
        remarks: input.remarks ?? loan.remarks,
      },
    });
    if (closed.count !== 1) throw ApiError.conflict("This book was already returned", "LOAN_CLOSED");
    await tx.libraryCopy.update({ where: { id: loan.copyId }, data: { status: damaged ? "DAMAGED" : "AVAILABLE", ...(damaged ? { condition: "DAMAGED" } : {}) } });
    return tx.libraryLoan.findUniqueOrThrow({ where: { id } });
  });
  if (!damaged) await serveWaitingHolds(actor.tenantId, loan.bookId);
  let charged: string | null = null;
  if (fine > 0 && settings.chargeFinesToFee && loan.borrowerRole === "STUDENT") {
    try {
      charged = await chargeFineToFee(actor, updated.id);
    } catch (err: any) {
      logger.error(`[library] auto charge to fee failed for loan ${id}: ${err?.message}`);
    }
  }
  if (fine > 0) {
    const book = await prisma.libraryBook.findUnique({ where: { id: loan.bookId }, select: { title: true } });
    await notifyBorrower(actor.tenantId, loan.borrowerId, loan.borrowerRole, {
      template: tpl("library.fine", { book: book?.title ?? "", lateDays, fine, charged: !!charged }),
      data: { kind: "library-fine", loanId: id },
    });
  }
  return { ...(await formatLoans(actor.tenantId, [await prisma.libraryLoan.findUniqueOrThrow({ where: { id } })]))[0], lateDays };
}

export async function renewLoan(actor: Actor, id: string) {
  const settings = await loadSettings(actor.tenantId);
  const loan = await loadLoan(actor, id);
  const manage = await canManageLibrary(actor);
  if (!manage && loan.borrowerId !== actor.userId) throw ApiError.forbidden("You can only renew your own books", "NOT_OWNER");
  if (loan.status !== "ACTIVE") throw ApiError.conflict("This loan is closed", "LOAN_CLOSED");
  const today = todayDateOnly();
  if (loan.dueDate.getTime() < today.getTime()) throw ApiError.conflict("This book is overdue — return it to the library first", "LOAN_OVERDUE");
  if (loan.renewCount >= settings.maxRenewals) throw ApiError.conflict(`Renewal limit reached (${settings.maxRenewals})`, "RENEW_LIMIT_REACHED");
  const waiting = await prisma.libraryHold.count({ where: { tenantId: actor.tenantId, bookId: loan.bookId, status: "WAITING", userId: { not: loan.borrowerId } } });
  if (waiting > 0) throw ApiError.conflict("Another reader has reserved this book", "BOOK_RESERVED");
  const base = loan.dueDate.getTime() > today.getTime() ? loan.dueDate : today;
  const due = addDays(base, loanDaysFor(settings, loan.borrowerRole));
  const res = await prisma.libraryLoan.updateMany({ where: { id, status: "ACTIVE", renewCount: loan.renewCount }, data: { dueDate: due, renewCount: { increment: 1 }, lastReminderAt: null } });
  if (res.count !== 1) throw ApiError.conflict("This loan just changed, try again", "CONFLICT");
  return getLoan(actor, id);
}

export async function markLost(actor: Actor, id: string, input: { charge?: number; remarks?: string | null }) {
  await requireLibrarian(actor);
  const settings = await loadSettings(actor.tenantId);
  const loan = await loadLoan(actor, id);
  if (loan.status !== "ACTIVE") throw ApiError.conflict("This loan is closed", "LOAN_CLOSED");
  const copy = await prisma.libraryCopy.findUniqueOrThrow({ where: { id: loan.copyId } });
  const late = computeFine(settings, loan.dueDate, todayDateOnly()).fine;
  const replacement = input.charge ?? (copy.price != null ? num(copy.price) : settings.lostBookCharge);
  const total = money(late + replacement);
  await prisma.$transaction(async (tx) => {
    const res = await tx.libraryLoan.updateMany({
      where: { id, status: "ACTIVE" },
      data: { status: "LOST", returnedAt: new Date(), returnedTo: actor.userId, fineAmount: total, fineStatus: total > 0 ? "UNPAID" : "NONE", remarks: input.remarks ?? loan.remarks },
    });
    if (res.count !== 1) throw ApiError.conflict("This loan is closed", "LOAN_CLOSED");
    await tx.libraryCopy.update({ where: { id: loan.copyId }, data: { status: "LOST" } });
  });
  if (total > 0) {
    const book = await prisma.libraryBook.findUnique({ where: { id: loan.bookId }, select: { title: true } });
    await notifyBorrower(actor.tenantId, loan.borrowerId, loan.borrowerRole, {
      template: tpl("library.lost", { book: book?.title ?? "", amount: total }),
      data: { kind: "library-fine", loanId: id },
    });
  }
  return getLoan(actor, id);
}

/** Pay (cash at the desk), waive, or move a fine to the student's fee record. */
export async function settleFine(actor: Actor, id: string, input: { action: "PAY" | "WAIVE" | "CHARGE_TO_FEE"; remarks?: string | null }) {
  await requireLibrarian(actor);
  if (input.action !== "PAY") requireSchoolStaff(actor, "Only the principal or administration can waive a fine or add it to fees");
  const loan = await loadLoan(actor, id);
  if (loan.fineStatus !== "UNPAID" || num(loan.fineAmount) <= 0) throw ApiError.conflict("There is no unpaid fine on this loan", "NO_UNPAID_FINE");
  if (input.action === "CHARGE_TO_FEE") {
    await chargeFineToFee(actor, id);
    return getLoan(actor, id);
  }
  const res = await prisma.libraryLoan.updateMany({
    where: { id, fineStatus: "UNPAID" },
    data: { fineStatus: input.action === "PAY" ? "PAID" : "WAIVED", fineSettledAt: new Date(), fineSettledBy: actor.userId, ...(input.remarks ? { remarks: input.remarks } : {}) },
  });
  if (res.count !== 1) throw ApiError.conflict("There is no unpaid fine on this loan", "NO_UNPAID_FINE");
  return getLoan(actor, id);
}

/** Current academic year label (Pakistani session starts in April): 2026-2027. */
function academicYearOf(d: Date): string {
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 3 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

/** Creates a fee record (head: LIBRARY) for the fine through the fee service. Returns the record id. */
async function chargeFineToFee(actor: Actor, loanId: string): Promise<string> {
  const loan = await prisma.libraryLoan.findFirstOrThrow({ where: { id: loanId, tenantId: actor.tenantId } });
  if (loan.borrowerRole !== "STUDENT") throw ApiError.badRequest("Only a student's fine can be added to fees", "NOT_A_STUDENT");
  if (loan.fineStatus !== "UNPAID") throw ApiError.conflict("There is no unpaid fine on this loan", "NO_UNPAID_FINE");
  const today = todayDateOnly();
  let structure = await prisma.feeStructure.findFirst({ where: { tenantId: actor.tenantId, feeType: "LIBRARY", name: "Library fines", isDeleted: false } });
  if (!structure) {
    structure = await prisma.feeStructure.create({
      data: { tenantId: actor.tenantId, name: "Library fines", description: "Late-return and lost-book charges from the library", feeType: "LIBRARY", amount: 0, frequency: "ONE_TIME", academicYear: academicYearOf(today), createdBy: actor.userId },
    });
  }
  const book = await prisma.libraryBook.findUnique({ where: { id: loan.bookId }, select: { title: true } });
  // The library desk (a librarian teacher or staff) acts here; the fee module itself only lets
  // school staff create fee records, so the record is created as a school-staff action.
  const feeActor: Actor = isStaff(actor) ? actor : { ...actor, role: "ADMIN" };
  // Claim the fine first (security review W4-1): two desks / two clicks at once must never put
  // the same fine on the student's fee twice. Only the request that flips UNPAID wins.
  const claimed = await prisma.libraryLoan.updateMany({
    where: { id: loanId, tenantId: actor.tenantId, fineStatus: "UNPAID" },
    data: { fineStatus: "CHARGED_TO_FEE", feeRecordId: null, fineSettledAt: new Date(), fineSettledBy: actor.userId },
  });
  if (claimed.count !== 1) throw ApiError.conflict("There is no unpaid fine on this loan", "NO_UNPAID_FINE");
  let record: any;
  try {
    record = await feeService.createRecord(feeActor, {
      studentId: loan.borrowerId,
      feeStructureId: structure.id,
      amount: 0,
      fineAmount: num(loan.fineAmount),
      fineReason: `Library: ${book?.title ?? "book"}${loan.status === "LOST" ? " (lost)" : " (late return)"}`.slice(0, 190),
      dueDate: keyOf(addDays(today, 14)),
      period: `LIB-${loan.id.slice(0, 8).toUpperCase()}`,
      // Shown to the family as the bill's name: the book, never an internal id.
      remarks: `Library fine: ${book?.title ?? "book"}${loan.status === "LOST" ? " (lost book)" : " (late return)"}`.slice(0, 190),
    });
  } catch (err) {
    // The fee record was not created: the fine is unpaid again.
    await prisma.libraryLoan.updateMany({ where: { id: loanId, tenantId: actor.tenantId, fineStatus: "CHARGED_TO_FEE", feeRecordId: null }, data: { fineStatus: "UNPAID", fineSettledAt: null, fineSettledBy: null } });
    throw err;
  }
  await prisma.libraryLoan.update({ where: { id: loanId }, data: { feeRecordId: record.id } });
  return record.id;
}

// ═══════════════ Holds (reservations) ═══════════════

function formatHold(h: any, extra: Record<string, unknown> = {}) {
  return {
    id: h.id,
    bookId: h.bookId,
    userId: h.userId,
    status: h.status,
    readyAt: h.readyAt,
    expiresAt: h.expiresAt ? keyOf(h.expiresAt) : null,
    createdAt: h.createdAt,
    ...extra,
  };
}

/** Give free copies of a book to the readers waiting first (each gets one copy kept aside). */
export async function serveWaitingHolds(tenantId: string, bookId: string): Promise<number> {
  const settings = await loadSettings(tenantId);
  let served = 0;
  for (;;) {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`libhold:${tenantId}:${bookId}`}))`;
      const hold = await tx.libraryHold.findFirst({ where: { tenantId, bookId, status: "WAITING" }, orderBy: { createdAt: "asc" } });
      if (!hold) return null;
      const copy = await tx.libraryCopy.findFirst({ where: { tenantId, bookId, status: "AVAILABLE", isDeleted: false }, orderBy: { accessionNumber: "asc" } });
      if (!copy) return null;
      const ok = await tx.libraryCopy.updateMany({ where: { id: copy.id, status: "AVAILABLE" }, data: { status: "ON_HOLD" } });
      if (ok.count !== 1) return null;
      const expiresAt = addDays(todayDateOnly(), settings.holdPickupDays);
      await tx.libraryHold.update({ where: { id: hold.id }, data: { status: "READY", copyId: copy.id, readyAt: new Date(), expiresAt } });
      return { hold, copy, expiresAt };
    });
    if (!result) break;
    served++;
    const book = await prisma.libraryBook.findUnique({ where: { id: bookId }, select: { title: true } });
    await notifyBorrower(tenantId, result.hold.userId, result.hold.userRole, {
      template: tpl("library.holdReady", { book: book?.title ?? "", copy: result.copy.accessionNumber, collectBy: keyOf(result.expiresAt) }),
      data: { kind: "library-hold", holdId: result.hold.id, bookId },
    });
  }
  return served;
}

export async function placeHold(actor: Actor, input: { bookId: string; studentId?: string }) {
  // Students and staff reserve for themselves; a parent reserves for their child; the librarian for anyone.
  let userId = actor.userId;
  let role: UserRole = actor.role as UserRole;
  if (input.studentId && input.studentId !== actor.userId) {
    if (actor.role === "PARENT" || (await canManageLibrary(actor))) {
      await assertStudentAccess(actor, input.studentId);
      userId = input.studentId;
      role = "STUDENT";
    } else throw ApiError.forbidden("You can only reserve books for yourself", "NOT_OWNER");
  } else if (actor.role === "PARENT") {
    throw ApiError.badRequest("Choose which child the reservation is for (studentId)", "STUDENT_REQUIRED");
  }
  if (!BORROWER_ROLES.includes(role)) throw ApiError.forbidden("Only students and staff can reserve books", "RBAC_FORBIDDEN");
  const book = await loadBook(actor, input.bookId);
  const existing = await prisma.libraryHold.findFirst({ where: { tenantId: actor.tenantId, bookId: book.id, userId, status: { in: ["WAITING", "READY"] } } });
  if (existing) throw ApiError.conflict("This book is already reserved for this reader", "ALREADY_RESERVED");
  const onLoan = await prisma.libraryLoan.findFirst({ where: { tenantId: actor.tenantId, bookId: book.id, borrowerId: userId, status: "ACTIVE" } });
  if (onLoan) throw ApiError.conflict("This reader already has this book", "ALREADY_BORROWED");
  const total = await prisma.libraryCopy.count({ where: { tenantId: actor.tenantId, bookId: book.id, isDeleted: false, status: { notIn: ["LOST", "WITHDRAWN"] } } });
  if (total === 0) throw ApiError.conflict("The library has no copies of this book", "NO_COPIES");
  const activeHolds = await prisma.libraryHold.count({ where: { tenantId: actor.tenantId, userId, status: { in: ["WAITING", "READY"] } } });
  if (activeHolds >= 5) throw ApiError.conflict("At most 5 reservations at a time", "HOLD_LIMIT_REACHED");
  const hold = await prisma.libraryHold.create({ data: { tenantId: actor.tenantId, bookId: book.id, userId, userRole: role } });
  // If a copy is on the shelf right now, keep it aside straight away.
  await serveWaitingHolds(actor.tenantId, book.id);
  const fresh = await prisma.libraryHold.findUniqueOrThrow({ where: { id: hold.id } });
  const position = fresh.status === "WAITING" ? await prisma.libraryHold.count({ where: { tenantId: actor.tenantId, bookId: book.id, status: "WAITING", createdAt: { lte: fresh.createdAt } } }) : 0;
  return formatHold(fresh, { position, book: { id: book.id, title: book.title, author: book.author } });
}

export async function listHolds(actor: Actor, f: { status?: string; bookId?: string; studentId?: string; page: number; limit: number }) {
  const where: Prisma.LibraryHoldWhereInput = { tenantId: actor.tenantId };
  if (!(await canManageLibrary(actor))) {
    if (actor.role === "PARENT") {
      const children = await getParentChildIds(actor.tenantId, actor.userId);
      if (f.studentId && !children.includes(f.studentId)) throw ApiError.forbidden("You can only see your own children's records", "NOT_OWNER");
      where.userId = f.studentId ?? { in: children };
    } else {
      if (f.studentId && f.studentId !== actor.userId) throw ApiError.forbidden("You can only see your own library records", "NOT_OWNER");
      where.userId = actor.userId;
    }
  } else if (f.studentId) where.userId = f.studentId;
  if (f.bookId) where.bookId = f.bookId;
  if (f.status) where.status = f.status as any;
  else where.status = { in: ["WAITING", "READY"] };
  const [rows, total] = await Promise.all([
    prisma.libraryHold.findMany({ where, orderBy: { createdAt: "asc" }, skip: (f.page - 1) * f.limit, take: f.limit, include: { book: { select: { id: true, title: true, author: true, coverImageUrl: true } } } }),
    prisma.libraryHold.count({ where }),
  ]);
  const users = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, uniqueId: true, firstName: true, lastName: true } });
  const uById = new Map(users.map((u) => [u.id, u]));
  const copyIds = rows.map((r) => r.copyId).filter((x): x is string => !!x);
  const copies = copyIds.length ? await prisma.libraryCopy.findMany({ where: { id: { in: copyIds } }, select: { id: true, accessionNumber: true } }) : [];
  const cById = new Map(copies.map((c) => [c.id, c]));
  const items = [];
  for (const h of rows) {
    const position = h.status === "WAITING" ? await prisma.libraryHold.count({ where: { tenantId: actor.tenantId, bookId: h.bookId, status: "WAITING", createdAt: { lte: h.createdAt } } }) : 0;
    const u = uById.get(h.userId);
    items.push(formatHold(h, { position, book: h.book, reader: { id: h.userId, uniqueId: u?.uniqueId, name: fullName(u), role: h.userRole }, copy: h.copyId ? cById.get(h.copyId) ?? null : null }));
  }
  return { items, total };
}

export async function cancelHold(actor: Actor, id: string) {
  const h = await prisma.libraryHold.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!h) throw ApiError.notFound("Reservation not found", "HOLD_NOT_FOUND");
  let byFamily = h.userId === actor.userId;
  if (!byFamily && actor.role === "PARENT") byFamily = (await getParentChildIds(actor.tenantId, actor.userId)).includes(h.userId);
  if (!byFamily && !(await canManageLibrary(actor))) throw ApiError.forbidden("You can only cancel your own reservations", "NOT_OWNER");
  if (h.status !== "WAITING" && h.status !== "READY") throw ApiError.conflict("This reservation is already closed", "HOLD_CLOSED");
  await prisma.$transaction(async (tx) => {
    await tx.libraryHold.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    if (h.status === "READY" && h.copyId) await tx.libraryCopy.updateMany({ where: { id: h.copyId, status: "ON_HOLD" }, data: { status: "AVAILABLE" } });
  });
  if (h.status === "READY") await serveWaitingHolds(actor.tenantId, h.bookId);
  // The reader is told when the desk cancels their reservation; their own cancel needs no message.
  if (!byFamily) {
    const book = await prisma.libraryBook.findUnique({ where: { id: h.bookId }, select: { title: true } });
    await notifyBorrower(actor.tenantId, h.userId, h.userRole, {
      template: tpl("library.holdCancelled", { book: book?.title ?? "" }),
      data: { kind: "library-hold", holdId: h.id, bookId: h.bookId },
    }).catch(() => undefined);
  }
  return { id, cancelled: true };
}

// ═══════════════ My library (student / teacher / parent view) ═══════════════

async function summaryFor(actor: Actor, userId: string) {
  const [active, history, holds] = await Promise.all([
    prisma.libraryLoan.findMany({ where: { tenantId: actor.tenantId, borrowerId: userId, status: "ACTIVE" }, orderBy: { dueDate: "asc" } }),
    prisma.libraryLoan.findMany({ where: { tenantId: actor.tenantId, borrowerId: userId, status: { not: "ACTIVE" } }, orderBy: { returnedAt: "desc" }, take: 50 }),
    listHolds({ ...actor }, { studentId: userId, page: 1, limit: 50 }),
  ]);
  const unpaid = await prisma.libraryLoan.aggregate({ where: { tenantId: actor.tenantId, borrowerId: userId, fineStatus: "UNPAID" }, _sum: { fineAmount: true } });
  const activeF = await formatLoans(actor.tenantId, active);
  const settings = await loadSettings(actor.tenantId);
  const role = (await prisma.user.findFirst({ where: { id: userId, tenantId: actor.tenantId }, select: { role: true } }))?.role ?? "STUDENT";
  return {
    userId,
    active: activeF,
    history: await formatLoans(actor.tenantId, history),
    holds: holds.items,
    totals: {
      onLoan: activeF.length,
      overdue: activeF.filter((l) => l.isOverdue).length,
      limit: maxLoansFor(settings, role),
      unpaidFines: money(num(unpaid._sum.fineAmount)),
      accruingFines: money(activeF.reduce((a, l) => a + l.accruingFine, 0)),
    },
  };
}

export async function mySummary(actor: Actor) {
  if (!BORROWER_ROLES.includes(actor.role as UserRole)) throw ApiError.forbidden("Use the children view", "RBAC_FORBIDDEN");
  return summaryFor(actor, actor.userId);
}

export async function studentSummary(actor: Actor, studentId: string) {
  const manage = await canManageLibrary(actor);
  if (manage) {
    const st = await prisma.student.findFirst({ where: { userId: studentId, tenantId: actor.tenantId }, select: { userId: true } });
    if (!st) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  } else {
    if (actor.role === "TEACHER") throw ApiError.forbidden("Only the librarian can see a student's library record", "DUTY_REQUIRED");
    await assertStudentAccess(actor, studentId);
  }
  return summaryFor(actor, studentId);
}

/** Parent: each child's loans, overdue count and fines. */
export async function childrenSummary(actor: Actor) {
  if (actor.role !== "PARENT") throw ApiError.forbidden("For parents", "RBAC_FORBIDDEN");
  const children = await getParentChildIds(actor.tenantId, actor.userId);
  const users = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: children } }, select: { id: true, firstName: true, lastName: true, uniqueId: true } });
  const out = [];
  for (const u of users) out.push({ student: { id: u.id, name: fullName(u), uniqueId: u.uniqueId }, ...(await summaryFor(actor, u.id)) });
  return out;
}

// ═══════════════ Reports ═══════════════

export async function reportSummary(actor: Actor) {
  await requireLibrarian(actor);
  const t = actor.tenantId;
  const today = todayDateOnly();
  const [titles, copies, onLoan, overdue, lost, damaged, holds, fines, finesCollected, finesToFees, issuedMonth] = await Promise.all([
    prisma.libraryBook.count({ where: { tenantId: t, isDeleted: false } }),
    prisma.libraryCopy.count({ where: { tenantId: t, isDeleted: false, status: { notIn: ["WITHDRAWN"] } } }),
    prisma.libraryLoan.count({ where: { tenantId: t, status: "ACTIVE" } }),
    prisma.libraryLoan.count({ where: { tenantId: t, status: "ACTIVE", dueDate: { lt: today } } }),
    prisma.libraryCopy.count({ where: { tenantId: t, status: "LOST", isDeleted: false } }),
    prisma.libraryCopy.count({ where: { tenantId: t, status: "DAMAGED", isDeleted: false } }),
    prisma.libraryHold.count({ where: { tenantId: t, status: { in: ["WAITING", "READY"] } } }),
    prisma.libraryLoan.aggregate({ where: { tenantId: t, fineStatus: "UNPAID" }, _sum: { fineAmount: true } }),
    // Collected = money taken at the desk. A fine moved to the fee record is still owed there.
    prisma.libraryLoan.aggregate({ where: { tenantId: t, fineStatus: "PAID" }, _sum: { fineAmount: true } }),
    prisma.libraryLoan.aggregate({ where: { tenantId: t, fineStatus: "CHARGED_TO_FEE" }, _sum: { fineAmount: true } }),
    prisma.libraryLoan.count({ where: { tenantId: t, issuedAt: { gte: addDays(today, -30) } } }),
  ]);
  return { titles, copies, onLoan, overdue, lost, damaged, activeHolds: holds, unpaidFines: num(fines._sum.fineAmount), finesCollected: num(finesCollected._sum.fineAmount), finesAddedToFees: num(finesToFees._sum.fineAmount), issuedLast30Days: issuedMonth };
}

export async function reportMostBorrowed(actor: Actor, f: { from?: string; to?: string; limit: number }) {
  await requireLibrarian(actor);
  const where: Prisma.LibraryLoanWhereInput = { tenantId: actor.tenantId };
  if (f.from || f.to) where.issuedAt = { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T23:59:59Z`) } : {}) };
  const groups = await prisma.libraryLoan.groupBy({ by: ["bookId"], where, _count: { _all: true }, orderBy: { _count: { bookId: "desc" } }, take: f.limit });
  const books = await prisma.libraryBook.findMany({ where: { tenantId: actor.tenantId, id: { in: groups.map((g) => g.bookId) } }, select: { id: true, title: true, author: true, category: true, language: true } });
  const byId = new Map(books.map((b) => [b.id, b]));
  return groups.map((g, i) => ({ rank: i + 1, book: byId.get(g.bookId), loans: g._count._all }));
}

export async function reportOverdue(actor: Actor, f: { page: number; limit: number }) {
  await requireLibrarian(actor);
  return listLoans(actor, { status: "OVERDUE", page: f.page, limit: f.limit });
}

export async function reportInventory(actor: Actor) {
  await requireLibrarian(actor);
  const t = actor.tenantId;
  const byStatus = await prisma.libraryCopy.groupBy({ by: ["status"], where: { tenantId: t, isDeleted: false }, _count: { _all: true } });
  const books = await prisma.libraryBook.findMany({ where: { tenantId: t, isDeleted: false }, select: { id: true, category: true, language: true } });
  const counts = await bookCounts(t, books.map((b) => b.id));
  const byCategory = new Map<string, { titles: number; copies: number; available: number }>();
  const byLanguage = new Map<string, { titles: number; copies: number; available: number }>();
  for (const b of books) {
    const c = counts.get(b.id)!;
    for (const [map, key] of [[byCategory, b.category ?? "Uncategorised"], [byLanguage, b.language]] as const) {
      const row = map.get(key) ?? { titles: 0, copies: 0, available: 0 };
      row.titles++;
      row.copies += c.total;
      row.available += c.available;
      map.set(key, row);
    }
  }
  return {
    byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
    byCategory: [...byCategory.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.copies - a.copies),
    byLanguage: [...byLanguage.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.copies - a.copies),
  };
}

export async function reportLostDamaged(actor: Actor) {
  await requireLibrarian(actor);
  const copies = await prisma.libraryCopy.findMany({ where: { tenantId: actor.tenantId, isDeleted: false, status: { in: ["LOST", "DAMAGED"] } }, include: { book: { select: { id: true, title: true, author: true } } }, orderBy: { updatedAt: "desc" }, take: 500 });
  const lastLoans = await prisma.libraryLoan.findMany({ where: { tenantId: actor.tenantId, copyId: { in: copies.map((c) => c.id) } }, orderBy: { issuedAt: "desc" } });
  const latest = new Map<string, any>();
  for (const l of lastLoans) if (!latest.has(l.copyId)) latest.set(l.copyId, l);
  const formatted = await formatLoans(actor.tenantId, [...latest.values()]);
  const fById = new Map(formatted.map((f) => [f.copy.id, f]));
  return copies.map((c) => ({ ...formatCopy(c), book: c.book, lastLoan: fById.get(c.id) ?? null }));
}

// ═══════════════ Reminders (cron) ═══════════════

async function notifyBorrower(tenantId: string, userId: string, role: UserRole, msg: { template: TemplateRef; data: Record<string, unknown> }) {
  const recipients = [userId];
  if (role === "STUDENT") {
    const parents = await getParentsByStudent(tenantId, [userId]);
    recipients.push(...(parents.get(userId) ?? []));
  }
  await academicNotify({ tenantId, userIds: recipients, template: msg.template, type: "ANNOUNCEMENT", data: msg.data });
}

/**
 * Daily: remind borrowers (and parents of students) about books due soon and overdue books
 * (overdue: every 3 days), and expire uncollected reservations.
 */
export async function sendLibraryReminders(tenantId: string): Promise<{ dueSoon: number; overdue: number; holdsExpired: number }> {
  const settings = await loadSettings(tenantId);
  const today = todayDateOnly();
  const soon = addDays(today, settings.reminderDaysBefore);
  const loans = await prisma.libraryLoan.findMany({ where: { tenantId, status: "ACTIVE", dueDate: { lte: soon } }, include: { book: { select: { title: true } } } });
  let dueSoon = 0;
  let overdue = 0;
  for (const l of loans) {
    const late = daysBetween(l.dueDate, today);
    if (l.lastReminderAt) {
      const since = daysBetween(toDateOnly(l.lastReminderAt), today);
      if (late <= 0 || since < 3) continue;
    }
    const fine = computeFine(settings, l.dueDate, today).fine;
    await notifyBorrower(tenantId, l.borrowerId, l.borrowerRole, { template: tpl("library.dueReminder", { book: l.book.title, lateDays: late, fine, dueDate: keyOf(l.dueDate) }), data: { kind: "library-loan", loanId: l.id } });
    await prisma.libraryLoan.update({ where: { id: l.id }, data: { lastReminderAt: new Date() } });
    if (late > 0) overdue++;
    else dueSoon++;
  }
  // Uncollected reservations: release the copy to the next reader.
  const expired = await prisma.libraryHold.findMany({ where: { tenantId, status: "READY", expiresAt: { lt: today } } });
  for (const h of expired) {
    await prisma.$transaction(async (tx) => {
      await tx.libraryHold.update({ where: { id: h.id }, data: { status: "EXPIRED" } });
      if (h.copyId) await tx.libraryCopy.updateMany({ where: { id: h.copyId, status: "ON_HOLD" }, data: { status: "AVAILABLE" } });
    });
    await serveWaitingHolds(tenantId, h.bookId);
  }
  return { dueSoon, overdue, holdsExpired: expired.length };
}

export async function runRemindersNow(actor: Actor) {
  requireSchoolStaff(actor);
  return sendLibraryReminders(actor.tenantId);
}

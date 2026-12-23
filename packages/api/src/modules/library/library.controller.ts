// ═══════════════════════════════════════════════
// Library Controller — thin HTTP layer over library.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import { grantDuty, listDutyHolders, revokeDuty } from "../duties/staff-duties.service";
import * as S from "./library.service";

const q = (req: Request) => req.query as any;
const ok = (fn: (req: Request) => Promise<unknown>, message: string, status = 200) =>
  asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await fn(req), message, status));
const paged = (fn: (req: Request) => Promise<{ items: unknown[]; total: number }>, message: string) =>
  asyncHandler(async (req: Request, res: Response) => {
    const { items, total } = await fn(req);
    return ApiResponse.success(res, items, message, 200, pageMeta(q(req).page, q(req).limit, total));
  });

export const access = ok(async (req) => {
  const s = await S.getSettings(getActor(req));
  return { canManage: s.canManage, canAdminister: s.canAdminister };
}, "Library access");
export const getSettings = ok((req) => S.getSettings(getActor(req)), "Library settings");
export const updateSettings = ok((req) => S.updateSettings(getActor(req), req.body), "Library settings saved");

export const librarians = ok((req) => listDutyHolders(getActor(req), "LIBRARIAN"), "Librarians");
export const addLibrarian = ok((req) => grantDuty(getActor(req), "LIBRARIAN", req.body), "Librarian added", 201);
export const removeLibrarian = ok((req) => revokeDuty(getActor(req), "LIBRARIAN", req.params.userId), "Librarian removed");

export const listBooks = paged((req) => S.listBooks(getActor(req), { ...q(req), availableOnly: q(req).available === "true" }), "Books");
export const categories = ok((req) => S.listCategories(getActor(req)), "Categories");
export const createBook = ok((req) => S.createBook(getActor(req), req.body), "Book added", 201);
export const getBook = ok((req) => S.getBook(getActor(req), req.params.id), "Book");
export const updateBook = ok((req) => S.updateBook(getActor(req), req.params.id, req.body), "Book updated");
export const deleteBook = ok((req) => S.deleteBook(getActor(req), req.params.id), "Book removed");
export const addCopies = ok((req) => S.addCopies(getActor(req), req.params.id, req.body), "Copies added", 201);

export const lookupCopy = ok((req) => S.findCopyByCode(getActor(req), q(req).code), "Copy");
export const updateCopy = ok((req) => S.updateCopy(getActor(req), req.params.id, req.body), "Copy updated");
export const withdrawCopy = ok((req) => S.withdrawCopy(getActor(req), req.params.id), "Copy withdrawn");

export const importTemplate = asyncHandler(async (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="library-catalogue-template.csv"');
  res.send(S.importTemplateCsv());
});
export const importCatalogue = ok((req) => {
  const file = (req as any).file as { buffer: Buffer; originalname: string; mimetype: string } | undefined;
  return S.importCatalogue(getActor(req), { file, csv: typeof req.body?.csv === "string" ? req.body.csv : undefined });
}, "Catalogue imported");

export const listLoans = paged((req) => S.listLoans(getActor(req), q(req)), "Loans");
export const issue = ok((req) => S.issueLoan(getActor(req), req.body), "Book issued", 201);
export const getLoan = ok((req) => S.getLoan(getActor(req), req.params.id), "Loan");
export const returnLoan = ok((req) => S.returnLoan(getActor(req), req.params.id, req.body), "Book returned");
export const renewLoan = ok((req) => S.renewLoan(getActor(req), req.params.id), "Loan renewed");
export const markLost = ok((req) => S.markLost(getActor(req), req.params.id, req.body), "Marked lost");
export const settleFine = ok((req) => S.settleFine(getActor(req), req.params.id, req.body), "Fine updated");

export const listHolds = paged((req) => S.listHolds(getActor(req), q(req)), "Reservations");
export const placeHold = ok((req) => S.placeHold(getActor(req), req.body), "Book reserved", 201);
export const cancelHold = ok((req) => S.cancelHold(getActor(req), req.params.id), "Reservation cancelled");

export const me = ok((req) => S.mySummary(getActor(req)), "My library");
export const children = ok((req) => S.childrenSummary(getActor(req)), "Children's library");
export const student = ok((req) => S.studentSummary(getActor(req), req.params.studentId), "Student library");

export const reportSummary = ok((req) => S.reportSummary(getActor(req)), "Library summary");
export const reportMostBorrowed = ok((req) => S.reportMostBorrowed(getActor(req), q(req)), "Most borrowed");
export const reportOverdue = paged((req) => S.reportOverdue(getActor(req), q(req)), "Overdue books");
export const reportInventory = ok((req) => S.reportInventory(getActor(req)), "Inventory");
export const reportLostDamaged = ok((req) => S.reportLostDamaged(getActor(req)), "Lost and damaged");
export const runReminders = ok((req) => S.runRemindersNow(getActor(req)), "Reminders sent");

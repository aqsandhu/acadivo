// ═══════════════════════════════════════════════
// Fee Controller — thin HTTP layer over fee.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./fee.service";

const ok = (res: Response, data: unknown, message: string, status = 200) => ApiResponse.success(res, data, message, status);
const q = (req: Request) => req.query as any;

// Structures
export const listStructures = asyncHandler(async (req, res) => ok(res, await S.listStructures(getActor(req), q(req)), "Fee structures"));
export const getStructure = asyncHandler(async (req, res) => ok(res, await S.getStructure(getActor(req), req.params.id), "Fee structure"));
export const createStructure = asyncHandler(async (req, res) => ok(res, await S.createStructure(getActor(req), req.body), "Fee structure created", 201));
export const updateStructure = asyncHandler(async (req, res) => ok(res, await S.updateStructure(getActor(req), req.params.id, req.body), "Fee structure updated"));
export const deleteStructure = asyncHandler(async (req, res) => ok(res, await S.deleteStructure(getActor(req), req.params.id, { force: req.query.force === "true" }), "Fee structure removed"));

// Records
export const generate = asyncHandler(async (req, res) => ok(res, await S.generateRecords(getActor(req), req.body), "Fees generated", 201));
export const createRecord = asyncHandler(async (req, res) => ok(res, await S.createRecord(getActor(req), req.body), "Fee record created", 201));
export const listRecords = asyncHandler(async (req: Request, res: Response) => {
  const f = q(req);
  const data = await S.listRecords(getActor(req), f);
  return ApiResponse.success(res, data.items, "Fee records", 200, { ...pageMeta(f.page, f.limit, data.total), totals: data.totals } as any);
});
export const getRecord = asyncHandler(async (req, res) => ok(res, await S.getRecord(getActor(req), req.params.id), "Fee record"));
export const updateRecord = asyncHandler(async (req, res) => ok(res, await S.updateRecord(getActor(req), req.params.id, req.body), "Fee record updated"));
export const waive = asyncHandler(async (req, res) => ok(res, await S.waiveRecord(getActor(req), req.params.id, req.body.reason), "Fee waived"));
export const deleteRecord = asyncHandler(async (req, res) => ok(res, await S.deleteRecord(getActor(req), req.params.id), "Fee record deleted"));
export const remind = asyncHandler(async (req, res) => ok(res, await S.remindRecord(getActor(req), req.params.id, req.body?.message), "Reminder sent"));

// Instalments
export const createInstallments = asyncHandler(async (req, res) => ok(res, await S.createInstallments(getActor(req), req.params.id, req.body), "Instalment plan created", 201));
export const listInstallments = asyncHandler(async (req, res) => ok(res, await S.listInstallments(getActor(req), req.params.id), "Instalments"));

// Payments
export const recordPayment = asyncHandler(async (req, res) => ok(res, await S.recordPayment(getActor(req), req.params.id, req.body), "Payment recorded", 201));
export const listPayments = asyncHandler(async (req: Request, res: Response) => {
  const f = q(req);
  const data = await S.listPayments(getActor(req), f);
  return ApiResponse.success(res, data.items, "Payments", 200, { ...pageMeta(f.page, f.limit, data.total), totalAmount: data.totalAmount, counted: data.counted } as any);
});
export const receipt = asyncHandler(async (req, res) => ok(res, await S.getReceipt(getActor(req), req.params.paymentId), "Receipt"));
export const receiptPdf = asyncHandler(async (req: Request, res: Response) => {
  const { filename, buffer } = await S.getReceiptPdf(getActor(req), req.params.paymentId);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  return res.status(200).send(buffer);
});
export const payOnline = asyncHandler(async (req, res) => ok(res, await S.initiateOnlinePayment(getActor(req), req.params.id, req.body), "Payment started", 201));
export const confirmMock = asyncHandler(async (req, res) => ok(res, await S.confirmMockPayment(getActor(req), req.params.paymentId, req.body.success), "Payment processed"));
export const getOnline = asyncHandler(async (req, res) => ok(res, await S.getOnlinePayment(getActor(req), req.params.paymentId), "Payment"));

// Discounts
export const listDiscounts = asyncHandler(async (req, res) => ok(res, await S.listDiscounts(getActor(req), q(req)), "Discounts"));
export const createDiscount = asyncHandler(async (req, res) => ok(res, await S.createDiscount(getActor(req), req.body), "Discount added", 201));
export const siblingDiscount = asyncHandler(async (req, res) => ok(res, await S.applySiblingDiscount(getActor(req), req.body), "Sibling discount applied", 201));
export const updateDiscount = asyncHandler(async (req, res) => ok(res, await S.updateDiscount(getActor(req), req.params.id, req.body), "Discount updated"));
export const deleteDiscount = asyncHandler(async (req, res) => ok(res, await S.deleteDiscount(getActor(req), req.params.id), "Discount removed"));

// Pages & reports
export const my = asyncHandler(async (req, res) => ok(res, await S.getMyFees(getActor(req)), "My fees"));
export const studentFees = asyncHandler(async (req, res) => ok(res, await S.getStudentFees(getActor(req), req.params.studentId), "Student fees"));
export const defaulters = asyncHandler(async (req: Request, res: Response) => {
  const f = q(req);
  const data = await S.getDefaulters(getActor(req), f);
  return ApiResponse.success(res, data.items, "Fee defaulters", 200, { ...pageMeta(f.page, f.limit, data.total), totalOutstanding: data.totalOutstanding, asOf: data.asOf } as any);
});
export const summary = asyncHandler(async (req, res) => ok(res, await S.getFeeSummary(getActor(req), q(req)), "Fee summary"));
export const sendReminders = asyncHandler(async (req, res) => {
  const actor = getActor(req);
  // Pressed by hand on the "Not paid" list: every late family, own words, SMS when ticked.
  if (req.body.everyone || req.body.message || req.body.sms) {
    return ok(res, await S.remindDefaultersNow(actor, { classId: req.body.classId, message: req.body.message, sms: req.body.sms }), "Reminders sent");
  }
  return ok(res, await S.sendFeeDueReminders(actor.tenantId, req.body.date, { classId: req.body.classId, senderId: actor.userId }), "Reminders sent");
});

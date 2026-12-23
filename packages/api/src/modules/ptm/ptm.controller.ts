// Parent-teacher meetings — thin HTTP layer over ptm.service
import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./ptm.service";

/* eslint-disable @typescript-eslint/no-explicit-any */
const paged = (res: Response, r: { items: unknown[]; total: number; page: number; limit: number }, msg: string) => ApiResponse.success(res, r.items, msg, 200, pageMeta(r.page, r.limit, r.total));

export const listEvents = asyncHandler(async (req: Request, res: Response) => paged(res, await S.listEvents(getActor(req), req.query as any), "PTM days"));
export const createEvent = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createEvent(getActor(req), req.body), "PTM day created", 201));
export const getEvent = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getEvent(getActor(req), req.params.id), "PTM day"));
export const updateEvent = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateEvent(getActor(req), req.params.id, req.body), "PTM day updated"));
export const cancelEvent = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.cancelEvent(getActor(req), req.params.id, req.body?.reason), "PTM day cancelled"));
export const eventReport = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.eventReport(getActor(req), req.params.id), "PTM bookings report"));

export const listSlots = asyncHandler(async (req: Request, res: Response) => paged(res, await S.listSlots(getActor(req), req.query as any), "Meeting slots"));
export const createSlots = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createSlots(getActor(req), req.body), "Availability published", 201));
export const cancelSlot = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.cancelSlot(getActor(req), req.params.id, req.body?.reason), "Slot removed"));

export const childTeachers = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.childTeachers(getActor(req), String(req.query.studentId)), "Teachers"));

export const listBookings = asyncHandler(async (req: Request, res: Response) => paged(res, await S.listBookings(getActor(req), req.query as any), "Meetings"));
export const createBooking = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createBooking(getActor(req), req.body), "Meeting booked", 201));
export const getBooking = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getBooking(getActor(req), req.params.id), "Meeting"));
export const updateBooking = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateBooking(getActor(req), req.params.id, req.body), "Meeting updated"));
export const cancelBooking = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.cancelBooking(getActor(req), req.params.id, req.body?.reason), "Meeting cancelled"));
export const rescheduleBooking = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.rescheduleBooking(getActor(req), req.params.id, req.body), "Meeting moved"));
export const joinBooking = asyncHandler(async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  return ApiResponse.success(res, await S.joinBooking(getActor(req), req.params.id), "Join link");
});

// ═══════════════════════════════════════════════
// Canteen Controller — thin HTTP layer over canteen.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import { grantDuty, listDutyHolders, revokeDuty } from "../duties/staff-duties.service";
import * as S from "./canteen.service";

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
  return { canManage: s.canManage, canAdminister: s.canAdminister, onlineTopupAvailable: s.onlineTopupAvailable };
}, "Canteen access");
export const getSettings = ok((req) => S.getSettings(getActor(req)), "Canteen settings");
export const updateSettings = ok((req) => S.updateSettings(getActor(req), req.body), "Canteen settings saved");

export const managers = ok((req) => listDutyHolders(getActor(req), "CANTEEN_MANAGER"), "Canteen managers");
export const addManager = ok((req) => grantDuty(getActor(req), "CANTEEN_MANAGER", req.body), "Canteen manager added", 201);
export const removeManager = ok((req) => revokeDuty(getActor(req), "CANTEEN_MANAGER", req.params.userId), "Canteen manager removed");

export const listItems = ok((req) => S.listItems(getActor(req), { ...q(req), includeHidden: q(req).includeHidden === "true" }), "Menu items");
export const createItem = ok((req) => S.createItem(getActor(req), req.body), "Menu item added", 201);
export const updateItem = ok((req) => S.updateItem(getActor(req), req.params.id, req.body), "Menu item updated");
export const deleteItem = ok((req) => S.deleteItem(getActor(req), req.params.id), "Menu item removed");

export const menu = ok((req) => S.getMenu(getActor(req), q(req).date), "Menu");
export const setMenuDay = ok((req) => S.setMenuDay(getActor(req), req.params.date, req.body), "Menu saved");
export const clearMenuDay = ok((req) => S.clearMenuDay(getActor(req), req.params.date), "Menu reset to the weekly plan");

export const myWallets = ok((req) => S.myWallets(getActor(req)), "Wallets");
export const listWallets = paged((req) => S.listWallets(getActor(req), { ...q(req), lowOnly: q(req).lowOnly === "true" }), "Wallets");
export const getWallet = ok((req) => S.getWallet(getActor(req), req.params.studentId), "Wallet");
export const transactions = paged((req) => S.listTransactions(getActor(req), req.params.studentId, q(req)), "Wallet transactions");
export const setLimit = ok((req) => S.setDailyLimit(getActor(req), req.params.studentId, req.body.dailyLimit), "Daily limit saved");
export const topUp = ok((req) => S.topUpCash(getActor(req), req.params.studentId, req.body), "Top-up recorded", 201);
export const topUpOnline = ok((req) => S.topUpOnline(getActor(req), req.params.studentId, req.body), "Online top-up started", 201);
export const confirmTopup = ok((req) => S.confirmMockTopup(getActor(req), req.params.txnId, req.body.success !== false), "Top-up updated");

export const listOrders = paged((req) => S.listOrders(getActor(req), q(req)), "Orders");
export const placeOrder = ok((req) => S.placeOrder(getActor(req), req.body), "Order placed", 201);
export const getOrder = ok((req) => S.getOrder(getActor(req), req.params.id), "Order");
export const cancelOrder = ok((req) => S.cancelOrder(getActor(req), req.params.id, req.body?.reason), "Order cancelled");
export const setStatus = ok((req) => S.updateOrderStatus(getActor(req), req.params.id, req.body.status), "Order updated");
export const bulkStatus = ok((req) => S.bulkStatus(getActor(req), req.body), "Orders updated");
export const prep = ok((req) => S.prepView(getActor(req), q(req).date), "Preparation list");

export const sales = ok((req) => S.salesReport(getActor(req), q(req)), "Sales");
export const topItems = ok((req) => S.topItemsReport(getActor(req), q(req)), "Top items");
export const walletReport = ok((req) => S.walletReport(getActor(req)), "Wallet balances");

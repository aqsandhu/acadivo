/**
 * Shared pieces of the cash office suites (docs/CASH_OFFICE_CONTRACT.md). Import FIRST.
 * Everything goes through the real app (routing, role guards, tenant guard); only the accounts
 * and the fee to pay are prepared directly.
 */
import "../setup/env";
import { randomUUID } from "crypto";
import { app, request } from "../helpers";
import { makeSchool, School, prisma, notificationsFor } from "../communication.fixtures";
import { getPlatform } from "../platform.fixtures";
import { signToken } from "../../src/utils/jwt";

export { app, request, prisma, makeSchool, notificationsFor };
export type { School };

export interface U {
  id: string;
  uniqueId: string;
  token: string;
  tenantId?: string;
}

export const rnd = (n = 6) => randomUUID().replace(/-/g, "").slice(0, n).toUpperCase();
export const ref = () => `TID${rnd(12)}`;
const V1 = "/api/v1";

/** Requests as one person, paths below /api/v1. */
export const as = (u: { token: string }) => {
  const h = { Authorization: `Bearer ${u.token}` };
  return {
    get: (p: string) => request(app).get(`${V1}${p}`).set(h),
    post: (p: string, b?: object) => request(app).post(`${V1}${p}`).set(h).send(b ?? {}),
    put: (p: string, b?: object) => request(app).put(`${V1}${p}`).set(h).send(b ?? {}),
    patch: (p: string, b?: object) => request(app).patch(`${V1}${p}`).set(h).send(b ?? {}),
    del: (p: string) => request(app).delete(`${V1}${p}`).set(h),
  };
};

async function account(tenantId: string, role: "CASHIER" | "SUPER_CASHIER", uniqueId: string, first: string): Promise<U> {
  const u = await prisma.user.create({
    data: { uniqueId, email: `${uniqueId.toLowerCase()}@test.pk`, passwordHash: "x", role, tenantId, firstName: first, lastName: "Cashier", phone: "03001234567", isActive: true, isVerified: true },
  });
  return { id: u.id, uniqueId, tenantId, token: signToken({ userId: u.id, role, tenantId, uniqueId, type: "access" }) };
}

/** A school cashier (CSH-…) of this school. */
export const makeCashier = (school: { tenantId: string; code: string }, first = "Kashif") => account(school.tenantId, "CASHIER", `CSH-${school.code}-${rnd(4)}`, first);

/** A platform super cashier (SC-…) in the SYSTEM tenant. */
export async function makeSuperCashier(first = "Sana"): Promise<U> {
  const p = await getPlatform();
  return account(p.tenantId, "SUPER_CASHIER", `SC-T${rnd(6)}`, first);
}

/** YYYY-MM-DD in Pakistan, n days from today (negative = past). */
export const pkDay = (n = 0) => new Date(Date.now() + 5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

/** One fee structure per school for the suites. */
export async function makeStructure(S: School, name = "Tuition Fee", amount = 5000): Promise<string> {
  const res = await as(S.admin).post("/fee/structures", { name, feeType: "TUITION", amount, frequency: "MONTHLY", academicYear: S.academicYear });
  if (res.status !== 201) throw new Error(`structure: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.id;
}

/** A fee of `amount` for one student, due in `dueIn` days (negative = overdue). Returns the record id. */
export async function makeFee(S: School, structureId: string, studentId: string, amount: number, dueIn = 5): Promise<string> {
  const res = await as(S.admin).post("/fee/records", { studentId, feeStructureId: structureId, amount, dueDate: pkDay(dueIn), period: `P-${rnd(8)}` });
  if (res.status !== 201) throw new Error(`fee: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.id;
}

export const feeRecord = (id: string) => prisma.feeRecord.findUniqueOrThrow({ where: { id } });

/** float + in − out of a drawer, straight from the ledger. */
export async function ledgerBalance(sessionId: string): Promise<number> {
  const s = await prisma.cashSession.findUniqueOrThrow({ where: { id: sessionId }, include: { entries: true } });
  const sum = s.entries.reduce((x, e) => x + (e.direction === "IN" ? 1 : -1) * Number(e.amount), 0);
  return Math.round((Number(s.openingFloat) + sum) * 100) / 100;
}

/** Open the drawer and return the session. */
export async function openDrawer(u: U, openingFloat = 0) {
  const res = await as(u).post("/cash/session/open", { openingFloat });
  if (res.status !== 201) throw new Error(`open: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/** Count exactly what is expected and close. */
export async function closeDrawer(u: U) {
  const cur = await as(u).get("/cash/session/current");
  const res = await as(u).post("/cash/session/close", { countedAmount: cur.body.data.session.expected });
  if (res.status !== 200) throw new Error(`close: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

export const isPdf = (res: { headers: Record<string, string>; body: unknown }) =>
  /application\/pdf/.test(res.headers["content-type"]) && Buffer.isBuffer(res.body) && (res.body as Buffer).subarray(0, 5).toString() === "%PDF-";
/** supertest: read a binary answer into a Buffer. */
export const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

/**
 * Realtime against the real database (acadivo_test): default Prisma directory,
 * default interaction policy, read receipts and last-seen persistence.
 */
import { accessToken, closeServer, connect, emitAck, listen, sleep, waitFor } from "./realtime.helpers";
import http from "http";
import { randomUUID } from "crypto";
import { prisma } from "../src/lib/prisma";
import { closeRealtime, initRealtime, SOCKET_EVENTS } from "../src/realtime";
import { clearDirectoryCache } from "../src/realtime/directory";
import { clearPolicyCache } from "../src/realtime/policy";

const run = Date.now().toString(36).toUpperCase();
const tenantId = randomUUID();
const ids = {
  principal: randomUUID(),
  student: randomUUID(),
  student2: randomUUID(),
  inactive: randomUUID(),
};
const message1 = randomUUID();
const message2 = randomUUID();

function userRow(id: string, role: string, code: string, isActive = true) {
  return {
    id,
    uniqueId: `${code}-RT${run}-${id.slice(0, 4)}`,
    passwordHash: "x",
    role: role as any,
    tenantId,
    firstName: "Realtime",
    lastName: code,
    phone: "03000000000",
    isActive,
  };
}

const tokenFor = (id: string, role: string) => accessToken({ id, role, tenantId, uniqueId: "x" });

describe("realtime with the Prisma directory (acadivo_test)", () => {
  let server: http.Server;
  let url: string;
  let dbUp = true;

  beforeAll(async () => {
    try {
      await prisma.$connect();
      // Tenant.createdBy → User and User.tenantId → Tenant are circular; insert both in one
      // transaction with FK triggers deferred (test-only; needs the local superuser).
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.user.createMany({
          data: [
            userRow(ids.principal, "PRINCIPAL", "PRN"),
            userRow(ids.student, "STUDENT", "STD"),
            userRow(ids.student2, "STUDENT", "STD"),
            userRow(ids.inactive, "TEACHER", "TCH", false),
          ],
        });
        await tx.tenant.create({
          data: {
            id: tenantId,
            name: "Realtime Test School",
            code: `RT${run}`,
            type: "SCHOOL" as any,
            city: "Lahore",
            address: "Test address",
            phone: "0420000000",
            email: `rt-${run.toLowerCase()}@example.com`,
            status: "ACTIVE" as any,
            createdBy: ids.principal,
          },
        });
        await tx.message.createMany({
          data: [
            { id: message1, tenantId, senderId: ids.principal, receiverId: ids.student, content: "Hello" },
            { id: message2, tenantId, senderId: ids.principal, receiverId: ids.student2, content: "Hi" },
          ],
        });
      });
    } catch (err) {
      dbUp = false;
      process.stdout.write(`[realtime.db.test] database not available, skipping: ${(err as Error).message}\n`);
      return;
    }
    clearDirectoryCache();
    clearPolicyCache();
    server = http.createServer();
    initRealtime(server, { redisUrl: null, corsOrigins: "*" });
    url = await listen(server);
  });

  afterAll(async () => {
    if (dbUp) {
      await closeRealtime();
      await closeServer(server);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.message.deleteMany({ where: { tenantId } });
        await tx.$executeRawUnsafe(`DELETE FROM "User" WHERE "tenantId" = $1`, tenantId);
        await tx.$executeRawUnsafe(`DELETE FROM "Tenant" WHERE "id" = $1`, tenantId);
      });
    }
    await prisma.$disconnect();
  });

  it("authenticates active users and rejects inactive ones", async () => {
    if (!dbUp) return;
    const s = await connect(url, { token: tokenFor(ids.student, "STUDENT") });
    expect(s.connected).toBe(true);
    s.close();
    await expect(connect(url, { token: tokenFor(ids.inactive, "TEACHER") })).rejects.toMatchObject({
      data: { code: "AUTH_USER_INVALID" },
    });
  });

  it("persists read receipts and only for the reader's own messages", async () => {
    if (!dbUp) return;
    const p = await connect(url, { token: tokenFor(ids.principal, "PRINCIPAL") });
    const s = await connect(url, { token: tokenFor(ids.student, "STUDENT") });
    const receipt = waitFor(p, SOCKET_EVENTS.MESSAGE_READ);
    const ack = await emitAck(s, SOCKET_EVENTS.MESSAGE_READ, { messageIds: [message1, message2] });
    expect(ack).toMatchObject({ ok: true, count: 1 });
    await expect(receipt).resolves.toMatchObject({ messageIds: [message1], readerId: ids.student });
    const rows = await prisma.message.findMany({ where: { id: { in: [message1, message2] } }, orderBy: { content: "asc" } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(message1)?.isRead).toBe(true);
    expect(byId.get(message1)?.readAt).toBeInstanceOf(Date);
    expect(byId.get(message2)?.isRead).toBe(false);
    p.close();
    s.close();
    await sleep(100);
  });

  it("applies the default chat policy to typing (principal→student yes, student→student no)", async () => {
    if (!dbUp) return;
    const p = await connect(url, { token: tokenFor(ids.principal, "PRINCIPAL") });
    const s = await connect(url, { token: tokenFor(ids.student, "STUDENT") });
    const got = waitFor(s, SOCKET_EVENTS.TYPING);
    expect(await emitAck(p, SOCKET_EVENTS.TYPING, { to: ids.student, isTyping: true })).toEqual({ ok: true });
    await got;
    expect(await emitAck(s, SOCKET_EVENTS.TYPING, { to: ids.student2, isTyping: true })).toEqual({ ok: false, error: "FORBIDDEN" });
    p.close();
    s.close();
    await sleep(100);
  });

  it("stores lastSeenAt when the user's last device disconnects", async () => {
    if (!dbUp) return;
    const s = await connect(url, { token: tokenFor(ids.student2, "STUDENT") });
    await sleep(50);
    const before = Date.now();
    s.close();
    await sleep(300);
    const row = await prisma.user.findUnique({ where: { id: ids.student2 }, select: { lastSeenAt: true } });
    expect(row?.lastSeenAt).toBeInstanceOf(Date);
    expect(row!.lastSeenAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });
});

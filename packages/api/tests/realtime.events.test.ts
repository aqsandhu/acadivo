import {
  accessToken,
  closeServer,
  connect,
  emitAck,
  expectNoEvent,
  fakeDirectory,
  fakeUser,
  listen,
  sleep,
  waitFor,
} from "./realtime.helpers";
import http from "http";
import type { Socket as ClientSocket } from "socket.io-client";
import {
  closeRealtime,
  disconnectUser,
  emitMessagesRead,
  emitToRole,
  emitToTenant,
  emitToUser,
  emitToUsers,
  getIO,
  getPresence,
  initRealtime,
  isUserOnline,
  SOCKET_EVENTS,
} from "../src/realtime";
import { rolesMayInteract } from "../src/realtime/policy";
import type { RealtimeOptions } from "../src/realtime";

const T1 = "tenant-1";
const T2 = "tenant-2";
const principal = fakeUser("p1", "PRINCIPAL", T1);
const teacher = fakeUser("t1", "TEACHER", T1);
const student = fakeUser("s1", "STUDENT", T1);
const student2 = fakeUser("s2", "STUDENT", T1);
const parent = fakeUser("pa1", "PARENT", T1);
const otherTeacher = fakeUser("t2", "TEACHER", T2);
const superAdmin = fakeUser("sa1", "SUPER_ADMIN", "system");
const users = [principal, teacher, student, student2, parent, otherTeacher, superAdmin];

const messages = [
  { id: "m1", senderId: teacher.id, receiverId: student.id, tenantId: T1, conversationId: "c1" },
  { id: "m2", senderId: teacher.id, receiverId: student.id, tenantId: T1, conversationId: "c1" },
  { id: "m3", senderId: principal.id, receiverId: student.id, tenantId: T1, conversationId: null },
  { id: "m4", senderId: teacher.id, receiverId: student2.id, tenantId: T1, conversationId: "c2" },
];

describe("realtime events (single node, in-memory)", () => {
  let server: http.Server;
  let url: string;
  let dir: ReturnType<typeof fakeDirectory>;
  const open: ClientSocket[] = [];

  const start = async (opts: Partial<RealtimeOptions> = {}) => {
    server = http.createServer();
    dir = fakeDirectory(users, messages);
    initRealtime(server, {
      redisUrl: null,
      corsOrigins: "*",
      directory: dir,
      canInteract: (a, b) => b.isActive && rolesMayInteract(a, b),
      ...opts,
    });
    url = await listen(server);
  };

  const join = async (u: (typeof users)[number]) => {
    const s = await connect(url, { token: accessToken(u) });
    open.push(s);
    return s;
  };

  afterEach(async () => {
    open.splice(0).forEach((s) => s.close());
    await closeRealtime();
    if (server) await closeServer(server);
  });

  describe("rooms and emit helpers", () => {
    beforeEach(() => start());

    it("getIO() returns the server after init", () => {
      expect(getIO()).not.toBeNull();
    });

    it("emitToUser reaches every device of that user and nobody else", async () => {
      const phone = await join(student);
      const laptop = await join(student);
      const other = await join(student2);
      const payload = { id: "n1", title: "Fee due" };
      const a = waitFor(phone, SOCKET_EVENTS.NOTIFICATION_NEW);
      const b = waitFor(laptop, SOCKET_EVENTS.NOTIFICATION_NEW);
      const none = expectNoEvent(other, SOCKET_EVENTS.NOTIFICATION_NEW);
      emitToUser(student.id, SOCKET_EVENTS.NOTIFICATION_NEW, payload);
      await expect(a).resolves.toEqual(payload);
      await expect(b).resolves.toEqual(payload);
      await expect(none).resolves.toBe(true);
    });

    it("emitToUsers delivers once per user", async () => {
      const s1 = await join(student);
      let count = 0;
      s1.on(SOCKET_EVENTS.MESSAGE_NEW, () => count++);
      const p = await join(parent);
      const got = waitFor(p, SOCKET_EVENTS.MESSAGE_NEW);
      emitToUsers([student.id, student.id, parent.id, ""], SOCKET_EVENTS.MESSAGE_NEW, { id: "msg" });
      await got;
      await sleep(150);
      expect(count).toBe(1);
    });

    it("emitToTenant stays inside one school; emitToRole targets one role", async () => {
      const t1 = await join(teacher);
      const s1 = await join(student);
      const t2 = await join(otherTeacher);

      const inSchool = Promise.all([waitFor(t1, "announcement:new"), waitFor(s1, "announcement:new")]);
      const otherSchool = expectNoEvent(t2, "announcement:new");
      emitToTenant(T1, "announcement:new", { id: "a1" });
      await inSchool;
      await expect(otherSchool).resolves.toBe(true);

      const teacherGot = waitFor(t1, "notification:new");
      const studentNot = expectNoEvent(s1, "notification:new");
      const otherSchoolTeacherNot = expectNoEvent(t2, "notification:new");
      emitToRole(T1, "TEACHER", "notification:new", { id: "n2" });
      await teacherGot;
      await expect(studentNot).resolves.toBe(true);
      await expect(otherSchoolTeacherNot).resolves.toBe(true);
    });

    it("disconnectUser sends session:revoked and closes all of that user's sockets", async () => {
      const a = await join(teacher);
      const b = await join(teacher);
      const keep = await join(student);
      const revoked = waitFor(a, SOCKET_EVENTS.SESSION_REVOKED);
      const da = waitFor(a, "disconnect");
      const db = waitFor(b, "disconnect");
      disconnectUser(teacher.id, "deactivated");
      await expect(revoked).resolves.toEqual({ reason: "deactivated" });
      await da;
      await db;
      expect(keep.connected).toBe(true);
    });
  });

  describe("typing", () => {
    beforeEach(() => start());

    it("relays typing between users allowed to chat", async () => {
      const t = await join(teacher);
      const s = await join(student);
      const got = waitFor(s, SOCKET_EVENTS.TYPING);
      const ack = await emitAck(t, SOCKET_EVENTS.TYPING, { to: student.id, isTyping: true, conversationId: "c1" });
      expect(ack).toEqual({ ok: true });
      await expect(got).resolves.toEqual({ from: teacher.id, isTyping: true, conversationId: "c1" });
    });

    it("refuses student↔student, cross-school and super-admin typing", async () => {
      const s1 = await join(student);
      const s2 = await join(student2);
      const t2 = await join(otherTeacher);
      const sa = await join(superAdmin);
      const none = expectNoEvent(s2, SOCKET_EVENTS.TYPING, 400);
      expect(await emitAck(s1, SOCKET_EVENTS.TYPING, { to: student2.id, isTyping: true })).toEqual({ ok: false, error: "FORBIDDEN" });
      expect(await emitAck(t2, SOCKET_EVENTS.TYPING, { to: student.id, isTyping: true })).toEqual({ ok: false, error: "FORBIDDEN" });
      expect(await emitAck(sa, SOCKET_EVENTS.TYPING, { to: principal.id, isTyping: true })).toEqual({ ok: false, error: "FORBIDDEN" });
      expect(await emitAck(s1, SOCKET_EVENTS.TYPING, { to: "nobody", isTyping: true })).toEqual({ ok: false, error: "FORBIDDEN" });
      await expect(none).resolves.toBe(true);
    });

    it("validates the payload", async () => {
      const t = await join(teacher);
      expect(await emitAck(t, SOCKET_EVENTS.TYPING, { to: student.id })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
      expect(await emitAck(t, SOCKET_EVENTS.TYPING, { to: 42, isTyping: true })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
      expect(await emitAck(t, SOCKET_EVENTS.TYPING, null)).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
      expect(await emitAck(t, SOCKET_EVENTS.TYPING, { to: "x".repeat(100), isTyping: true })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
    });
  });

  describe("message:read", () => {
    beforeEach(() => start());

    it("marks the reader's messages read and notifies senders and the reader's other devices", async () => {
      const t = await join(teacher);
      const p = await join(principal);
      const readerPhone = await join(student);
      const readerLaptop = await join(student);

      const teacherGot = waitFor(t, SOCKET_EVENTS.MESSAGE_READ);
      const principalGot = waitFor(p, SOCKET_EVENTS.MESSAGE_READ);
      const syncGot = waitFor(readerLaptop, SOCKET_EVENTS.MESSAGE_READ);
      const selfNot = expectNoEvent(readerPhone, SOCKET_EVENTS.MESSAGE_READ);

      // m4 belongs to another student: must be ignored.
      const ack = await emitAck(readerPhone, SOCKET_EVENTS.MESSAGE_READ, { messageIds: ["m1", "m2", "m3", "m4"] });
      expect(ack.ok).toBe(true);
      expect(ack.count).toBe(3);

      const tp = await teacherGot;
      expect(tp).toMatchObject({ messageIds: ["m1", "m2"], readerId: student.id, conversationId: "c1" });
      expect(typeof tp.readAt).toBe("string");
      await expect(principalGot).resolves.toMatchObject({ messageIds: ["m3"], readerId: student.id, conversationId: null });
      await syncGot;
      await expect(selfNot).resolves.toBe(true);
      expect(Array.from(dir.read).sort()).toEqual(["m1", "m2", "m3"]);
    });

    it("rejects bad payloads", async () => {
      const s = await join(student);
      expect(await emitAck(s, SOCKET_EVENTS.MESSAGE_READ, { messageIds: [] })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
      expect(await emitAck(s, SOCKET_EVENTS.MESSAGE_READ, { messageIds: "m1" })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
      const tooMany = Array.from({ length: 201 }, (_, i) => `m${i}`);
      expect(await emitAck(s, SOCKET_EVENTS.MESSAGE_READ, { messageIds: tooMany })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
    });

    it("emitMessagesRead (used by REST) sends the same payload shape", async () => {
      const t = await join(teacher);
      const got = waitFor(t, SOCKET_EVENTS.MESSAGE_READ);
      const at = new Date("2026-12-22T10:00:00.000Z");
      emitMessagesRead(student.id, [{ id: "m9", senderId: teacher.id, conversationId: "c1" }], at);
      await expect(got).resolves.toEqual({ messageIds: ["m9"], readerId: student.id, readAt: at.toISOString(), conversationId: "c1" });
    });
  });

  describe("presence", () => {
    beforeEach(() => start());

    it("subscribe returns a snapshot and then live online/offline updates (multi-device aware)", async () => {
      const t = await join(teacher);
      const first = await emitAck(t, SOCKET_EVENTS.PRESENCE_SUBSCRIBE, { userIds: [student.id] });
      expect(first).toEqual({ ok: true, presence: [{ userId: student.id, online: false, lastSeen: null }] });

      const online = waitFor(t, SOCKET_EVENTS.PRESENCE);
      const phone = await join(student);
      await expect(online).resolves.toEqual({ userId: student.id, online: true, lastSeen: null });

      // Second device: no duplicate "online"; closing one device keeps the user online.
      const noEvent = expectNoEvent(t, SOCKET_EVENTS.PRESENCE, 400);
      const laptop = await join(student);
      laptop.close();
      await expect(noEvent).resolves.toBe(true);
      expect(await isUserOnline(student.id)).toBe(true);

      const offline = waitFor(t, SOCKET_EVENTS.PRESENCE);
      phone.close();
      const off = await offline;
      expect(off).toMatchObject({ userId: student.id, online: false });
      expect(typeof off.lastSeen).toBe("string");
      await sleep(50);
      expect(dir.lastSeen.get(student.id)?.toISOString()).toBe(off.lastSeen);

      const [p] = await getPresence([student.id]);
      expect(p).toEqual({ userId: student.id, online: false, lastSeen: off.lastSeen });
    });

    it("only reveals presence of users one may chat with", async () => {
      const s1 = await join(student);
      await join(student2);
      await join(teacher);
      const res = await emitAck(s1, SOCKET_EVENTS.PRESENCE_QUERY, { userIds: [student2.id, teacher.id, otherTeacher.id, student.id] });
      expect(res.ok).toBe(true);
      expect(res.presence).toEqual([{ userId: teacher.id, online: true, lastSeen: null }]);
    });

    it("unsubscribe stops updates", async () => {
      const t = await join(teacher);
      await emitAck(t, SOCKET_EVENTS.PRESENCE_SUBSCRIBE, { userIds: [parent.id] });
      expect(await emitAck(t, SOCKET_EVENTS.PRESENCE_UNSUBSCRIBE, { userIds: [parent.id] })).toEqual({ ok: true });
      const none = expectNoEvent(t, SOCKET_EVENTS.PRESENCE, 400);
      await join(parent);
      await expect(none).resolves.toBe(true);
    });
  });

  describe("rate limiting", () => {
    beforeEach(() => start({ rateLimit: { points: 3, windowMs: 60_000 } }));

    it("refuses client events beyond the per-socket budget", async () => {
      const t = await join(teacher);
      for (let i = 0; i < 3; i++) {
        expect((await emitAck(t, SOCKET_EVENTS.TYPING, { to: student.id, isTyping: true })).ok).toBe(true);
      }
      expect(await emitAck(t, SOCKET_EVENTS.TYPING, { to: student.id, isTyping: false })).toEqual({ ok: false, error: "RATE_LIMITED" });
    });
  });

  describe("lifecycle", () => {
    it("initRealtime is idempotent for the same server and refuses a second server", async () => {
      await start();
      expect(initRealtime(server)).toBe(getIO());
      expect(() => initRealtime(http.createServer())).toThrow(/already attached/);
    });

    it("after closeRealtime emit helpers are no-ops again", async () => {
      await start();
      await closeRealtime();
      expect(getIO()).toBeNull();
      expect(() => emitToTenant(T1, "x", {})).not.toThrow();
      expect(await getPresence([teacher.id])).toEqual([]);
    });
  });
});

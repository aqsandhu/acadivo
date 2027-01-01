/**
 * Parent-teacher meetings (/api/v1/ptm): PTM day generation, teacher availability, booking
 * rules (one per slot, one per child+teacher+event, only own child, only that child's teacher),
 * race safety, cancel / reschedule cutoff, teacher agenda + notes, online join, reminders cron,
 * admin report, cross-tenant isolation. Free feature: works on the FREE plan.
 */
import { makeSchool, School, auth, prisma } from "../communication.fixtures";
import { app, request } from "../helpers";
import { sendPtmReminders } from "../../src/modules/ptm/ptm.service";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { schoolDateKey } from "../../src/modules/academic-common/dates";

const API = "/api/v1/ptm";
const DAY = 86400000;
const MIN = 60000;
const dayKey = (n: number) => schoolDateKey(new Date(Date.now() + n * DAY));

let sc: School;
let other: School;
let eventId: string;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});

describe("PTM day (admin / principal)", () => {
  it("principal creates a school-wide PTM day: slots for every teacher, parents + teachers notified", async () => {
    notifyLog.length = 0;
    const res = await request(app)
      .post(`${API}/events`)
      .set(auth(sc.principal))
      .send({ title: "Term 1 PTM", date: dayKey(3), startTime: "09:00", endTime: "10:00", slotMinutes: 10, breakMinutes: 5, mode: "IN_PERSON", location: "Main hall", cancelCutoffHours: 12 });
    expect(res.status).toBe(201);
    eventId = res.body.data.id;
    // 09:00, 09:15, 09:30, 09:45 → 4 slots × 3 teachers
    expect(res.body.data.slotsCreated).toBe(12);
    expect(res.body.data.teachers).toBe(3);
    expect(res.body.data.cancelCutoffHours).toBe(12);
    const n = notifyLog.find((x) => x.data?.eventId === eventId)!;
    expect(n.userIds).toEqual(expect.arrayContaining([sc.parent1.id, sc.mathTeacher.id]));
    expect(n.userIds).not.toContain(sc.s1.id);
  });

  it("validation and roles: past date, bad times, teachers/parents cannot create, unknown teacher", async () => {
    const body = { title: "X PTM", date: dayKey(2), startTime: "09:00", endTime: "10:00", slotMinutes: 15 };
    expect((await request(app).post(`${API}/events`).set(auth(sc.admin)).send({ ...body, date: dayKey(-2) })).status).toBe(400);
    expect((await request(app).post(`${API}/events`).set(auth(sc.admin)).send({ ...body, startTime: "11:00" })).status).toBe(400);
    expect((await request(app).post(`${API}/events`).set(auth(sc.admin)).send({ ...body, startTime: "9am" })).status).toBe(400);
    expect((await request(app).post(`${API}/events`).set(auth(sc.mathTeacher)).send(body)).body.error.code).toBe("RBAC_FORBIDDEN");
    expect((await request(app).post(`${API}/events`).set(auth(sc.parent1)).send(body)).body.error.code).toBe("RBAC_FORBIDDEN");
    expect((await request(app).post(`${API}/events`).set(auth(sc.admin)).send({ ...body, teacherIds: [other.mathTeacher.id] })).status).toBe(400);
  });

  it("everyone in the school (not students) sees upcoming PTM days", async () => {
    const p = await request(app).get(`${API}/events`).set(auth(sc.parent1));
    expect(p.status).toBe(200);
    expect(p.body.data.map((e: any) => e.id)).toContain(eventId);
    expect((await request(app).get(`${API}/events`).set(auth(sc.s1))).body.error.code).toBe("RBAC_FORBIDDEN");
    expect((await request(app).get(`${API}/events`).set(auth(other.parent1))).body.data.map((e: any) => e.id)).not.toContain(eventId);
  });
});

describe("teacher availability", () => {
  it("teacher publishes own slots (online gets a Jitsi room); overlapping slots refused; cannot publish for others", async () => {
    const res = await request(app).post(`${API}/slots`).set(auth(sc.mathTeacher)).send({ date: dayKey(5), startTime: "14:00", durationMinutes: 15, count: 3, mode: "ONLINE" });
    expect(res.status).toBe(201);
    expect(res.body.data).toHaveLength(3);
    const row = await prisma.ptmSlot.findUniqueOrThrow({ where: { id: res.body.data[0].id } });
    expect(row.roomName).toMatch(/^AcadivoPTM[0-9a-f]{32}$/);
    const clash = await request(app).post(`${API}/slots`).set(auth(sc.mathTeacher)).send({ date: dayKey(5), startTime: "14:20", durationMinutes: 15 });
    expect(clash.status).toBe(409);
    expect((await request(app).post(`${API}/slots`).set(auth(sc.mathTeacher)).send({ teacherId: sc.classTeacher.id, date: dayKey(5), startTime: "16:00", durationMinutes: 15 })).status).toBe(403);
    expect((await request(app).post(`${API}/slots`).set(auth(sc.mathTeacher)).send({ date: dayKey(5), startTime: "16:00", durationMinutes: 15, mode: "ONLINE", externalUrl: "http://zoom.us/x" })).status).toBe(400);
    // admin adds a slot for a teacher on the PTM day
    const adm = await request(app).post(`${API}/slots`).set(auth(sc.admin)).send({ eventId, teacherId: sc.classTeacher.id, date: dayKey(3), startTime: "10:30", durationMinutes: 10 });
    expect(adm.status).toBe(201);
    expect(adm.body.data[0].eventId).toBe(eventId);
  });

  it("parent sees the teachers of their child and only those teachers' open slots", async () => {
    const t = await request(app).get(`${API}/teachers`).query({ studentId: sc.s1.id }).set(auth(sc.parent1));
    expect(t.status).toBe(200);
    const ids = t.body.data.map((x: any) => x.teacherId);
    expect(new Set(ids)).toEqual(new Set([sc.classTeacher.id, sc.mathTeacher.id]));
    expect(t.body.data[0].isClassTeacher).toBe(true);
    expect((await request(app).get(`${API}/teachers`).query({ studentId: sc.s3.id }).set(auth(sc.parent1))).status).toBe(403);

    const slots = await request(app).get(`${API}/slots`).query({ studentId: sc.s1.id }).set(auth(sc.parent1));
    expect(slots.status).toBe(200);
    expect(slots.body.data.every((s: any) => [sc.classTeacher.id, sc.mathTeacher.id].includes(s.teacherId))).toBe(true);
    expect(slots.body.data.some((s: any) => s.teacherId === sc.otherTeacher.id)).toBe(false);
    expect(slots.body.data[0].booking).toBeUndefined();
    expect((await request(app).get(`${API}/slots`).query({ studentId: sc.s1.id, teacherId: sc.otherTeacher.id }).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`${API}/slots`).set(auth(sc.parent1))).status).toBe(400);
  });
});

describe("booking", () => {
  let slotA: string; // class teacher, PTM day
  let slotB: string; // class teacher, PTM day (another time)
  let bookingId: string;

  beforeAll(async () => {
    const slots = await prisma.ptmSlot.findMany({ where: { tenantId: sc.tenantId, eventId, teacherId: sc.classTeacher.id }, orderBy: { startAt: "asc" } });
    slotA = slots[0].id;
    slotB = slots[1].id;
  });

  it("parent books a slot for own child; teacher is notified", async () => {
    notifyLog.length = 0;
    const res = await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: slotA, studentId: sc.s1.id, agenda: "Reading progress" });
    expect(res.status).toBe(201);
    bookingId = res.body.data.id;
    expect(res.body.data).toMatchObject({ status: "BOOKED", teacherId: sc.classTeacher.id, studentId: sc.s1.id, canChange: true });
    expect(notifyLog.some((n) => n.userIds.includes(sc.classTeacher.id) && n.data?.bookingId === bookingId)).toBe(true);
  });

  it("enforces: slot already taken, one booking per child+teacher+PTM, own child only, child's teacher only, students refused", async () => {
    const taken = await request(app).post(`${API}/bookings`).set(auth(sc.parent2)).send({ slotId: slotA, studentId: sc.s2.id });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("PTM_SLOT_TAKEN");
    const twice = await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: slotB, studentId: sc.s1.id });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("PTM_ALREADY_BOOKED");
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: slotB, studentId: sc.s2.id })).status).toBe(403);
    const ot = await prisma.ptmSlot.findFirstOrThrow({ where: { tenantId: sc.tenantId, eventId, teacherId: sc.otherTeacher.id } });
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: ot.id, studentId: sc.s1.id })).status).toBe(403);
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.s1)).send({ slotId: slotB, studentId: sc.s1.id })).body.error.code).toBe("RBAC_FORBIDDEN");
    // the sibling (s4, class 2) cannot book the class-1 teacher, but can book the math teacher who teaches class 2
    const mathSlots = await prisma.ptmSlot.findMany({ where: { tenantId: sc.tenantId, eventId, teacherId: sc.mathTeacher.id }, orderBy: { startAt: "asc" } });
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: slotB, studentId: sc.s4.id })).status).toBe(403);
    // a parent cannot be in two meetings at once: the math teacher's 09:00 clashes with the booked 09:00 (fault P15)
    const clash = await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: mathSlots[0].id, studentId: sc.s4.id });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe("PTM_PARENT_BUSY");
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: mathSlots[2].id, studentId: sc.s4.id })).status).toBe(201);
  });

  it("two parents racing for the same slot: exactly one wins", async () => {
    const free = await prisma.ptmSlot.findMany({ where: { tenantId: sc.tenantId, eventId, teacherId: sc.mathTeacher.id }, orderBy: { startAt: "desc" }, take: 1 });
    const [a, b] = await Promise.all([
      request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: free[0].id, studentId: sc.s1.id }),
      request(app).post(`${API}/bookings`).set(auth(sc.parent2)).send({ slotId: free[0].id, studentId: sc.s2.id }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await prisma.ptmBooking.count({ where: { slotId: free[0].id, status: "BOOKED" } })).toBe(1);
  });

  it("parent reschedules to another slot of the same teacher; old slot becomes free", async () => {
    const res = await request(app).post(`${API}/bookings/${bookingId}/reschedule`).set(auth(sc.parent1)).send({ slotId: slotB });
    expect(res.status).toBe(200);
    expect(res.body.data.slotId).toBe(slotB);
    const ok = await request(app).post(`${API}/bookings`).set(auth(sc.parent2)).send({ slotId: slotA, studentId: sc.s2.id });
    expect(ok.status).toBe(201);
    const m = await prisma.ptmSlot.findFirstOrThrow({ where: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, eventId: null } });
    expect((await request(app).post(`${API}/bookings/${bookingId}/reschedule`).set(auth(sc.parent1)).send({ slotId: m.id })).body.error.code).toBe("DIFFERENT_TEACHER");
    expect((await request(app).post(`${API}/bookings/${bookingId}/reschedule`).set(auth(sc.parent2)).send({ slotId: slotA })).status).toBe(403);
  });

  it("teacher sees agenda with parent + child; parent sees own bookings only; other teachers cannot open it", async () => {
    const t = await request(app).get(`${API}/bookings`).set(auth(sc.classTeacher));
    expect(t.status).toBe(200);
    const mine = t.body.data.find((b: any) => b.id === bookingId);
    expect(mine).toMatchObject({ parentName: "Khalid Khan", studentName: "Sara Khan", agenda: "Reading progress" });
    const p2 = await request(app).get(`${API}/bookings`).set(auth(sc.parent2));
    expect(p2.body.data.every((b: any) => b.parentId === sc.parent2.id)).toBe(true);
    expect((await request(app).get(`${API}/bookings/${bookingId}`).set(auth(sc.parent2))).status).toBe(403);
    expect((await request(app).get(`${API}/bookings/${bookingId}`).set(auth(sc.otherTeacher))).status).toBe(403);
    expect((await request(app).patch(`${API}/bookings/${bookingId}`).set(auth(sc.otherTeacher)).send({ status: "COMPLETED" })).status).toBe(403);
    // outcome only after the meeting started
    expect((await request(app).patch(`${API}/bookings/${bookingId}`).set(auth(sc.classTeacher)).send({ status: "COMPLETED" })).body.error.code).toBe("PTM_NOT_STARTED");
  });

  it("cancel cutoff: parent cannot cancel inside the cutoff, teacher still can (parent notified)", async () => {
    // move the booked slot to 3 hours from now (inside the 12h cutoff)
    await prisma.ptmSlot.update({ where: { id: slotB }, data: { startAt: new Date(Date.now() + 3 * 3600000), endAt: new Date(Date.now() + 3 * 3600000 + 10 * MIN) } });
    const p = await request(app).post(`${API}/bookings/${bookingId}/cancel`).set(auth(sc.parent1)).send({});
    expect(p.status).toBe(409);
    expect(p.body.error.code).toBe("PTM_CUTOFF_PASSED");
    const view = await request(app).get(`${API}/bookings/${bookingId}`).set(auth(sc.parent1));
    expect(view.body.data.canChange).toBe(false);
    notifyLog.length = 0;
    const t = await request(app).post(`${API}/bookings/${bookingId}/cancel`).set(auth(sc.classTeacher)).send({ reason: "Sick leave" });
    expect(t.status).toBe(200);
    expect(t.body.data.status).toBe("CANCELLED");
    expect(notifyLog.some((n) => n.userIds.includes(sc.parent1.id))).toBe(true);
    // after cancelling, the child may book the teacher again in the same PTM
    const again = await prisma.ptmSlot.findMany({ where: { tenantId: sc.tenantId, eventId, teacherId: sc.classTeacher.id }, orderBy: { startAt: "asc" } });
    // (a time that clashes with the parent's other meetings is refused, so take the first free one that fits)
    let status = 0;
    for (const free of [...again.filter((s) => s.id !== slotA && s.id !== slotB), ...again.filter((s) => s.id === slotB)]) {
      status = (await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: free.id, studentId: sc.s1.id })).status;
      if (status === 201) break;
    }
    expect(status).toBe(201);
  });
});

describe("after the meeting, online join, reminders", () => {
  let onlineBooking: string;
  beforeAll(async () => {
    const slot = await prisma.ptmSlot.create({ data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, startAt: new Date(Date.now() - 5 * MIN), endAt: new Date(Date.now() + 10 * MIN), mode: "ONLINE", roomName: `AcadivoPTMtest${sc.code}`, createdBy: sc.mathTeacher.id } });
    const b = await prisma.ptmBooking.create({ data: { tenantId: sc.tenantId, slotId: slot.id, teacherId: sc.mathTeacher.id, parentId: sc.parent2.id, studentId: sc.s2.id, activeSlotKey: slot.id, activeChildKey: `test:${slot.id}`, createdAt: new Date(Date.now() - 3 * DAY) } });
    onlineBooking = b.id;
  });

  it("only the parent and teacher of an online meeting get the join link, inside the window", async () => {
    const p = await request(app).post(`${API}/bookings/${onlineBooking}/join`).set(auth(sc.parent2)).send({});
    expect(p.status).toBe(200);
    expect(p.body.data.url).toMatch(/^https:\/\/meet\.jit\.si\/AcadivoPTMtest/);
    expect(p.body.data.moderator).toBe(false);
    const t = await request(app).post(`${API}/bookings/${onlineBooking}/join`).set(auth(sc.mathTeacher)).send({});
    expect(t.body.data.moderator).toBe(true);
    expect((await request(app).post(`${API}/bookings/${onlineBooking}/join`).set(auth(sc.parent1)).send({})).status).toBe(403);
    expect((await request(app).post(`${API}/bookings/${onlineBooking}/join`).set(auth(sc.classTeacher)).send({})).status).toBe(403);
  });

  it("teacher records the outcome with notes; parent sees notes only when shared", async () => {
    const r = await request(app).patch(`${API}/bookings/${onlineBooking}`).set(auth(sc.mathTeacher)).send({ status: "COMPLETED", teacherNotes: "Needs practice with fractions" });
    expect(r.status).toBe(200);
    expect((await request(app).get(`${API}/bookings/${onlineBooking}`).set(auth(sc.parent2))).body.data.teacherNotes).toBeNull();
    notifyLog.length = 0;
    await request(app).patch(`${API}/bookings/${onlineBooking}`).set(auth(sc.mathTeacher)).send({ notesVisibleToParent: true });
    expect((await request(app).get(`${API}/bookings/${onlineBooking}`).set(auth(sc.parent2))).body.data.teacherNotes).toBe("Needs practice with fractions");
    expect(notifyLog.some((n) => n.userIds.includes(sc.parent2.id))).toBe(true);
  });

  it("a meeting that is over never blocks the next one with the same teacher", async () => {
    // an earlier test may have left a coming meeting with this teacher: take it away first
    await prisma.ptmBooking.updateMany({ where: { studentId: sc.s1.id, teacherId: sc.mathTeacher.id, status: "BOOKED" }, data: { status: "CANCELLED", activeSlotKey: null, activeChildKey: null } });
    const start = new Date(Date.now() - DAY);
    const old = await prisma.ptmSlot.create({ data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, startAt: start, endAt: new Date(start.getTime() + 10 * MIN), createdBy: sc.admin.id } });
    await prisma.ptmBooking.create({ data: { tenantId: sc.tenantId, slotId: old.id, teacherId: sc.mathTeacher.id, parentId: sc.parent1.id, studentId: sc.s1.id, activeSlotKey: old.id, activeChildKey: `open:${sc.s1.id}:${sc.mathTeacher.id}` } });
    const mine = async () => (await request(app).get(`${API}/teachers`).query({ studentId: sc.s1.id }).set(auth(sc.parent1))).body.data.find((t: any) => t.teacherId === sc.mathTeacher.id);
    expect((await mine()).activeBooking).toBeNull(); // the page offers "Choose a time" again
    const slot = await request(app).post(`${API}/slots`).set(auth(sc.mathTeacher)).send({ date: dayKey(6), startTime: "15:00", durationMinutes: 10 });
    const booked = await request(app).post(`${API}/bookings`).set(auth(sc.parent1)).send({ slotId: slot.body.data[0].id, studentId: sc.s1.id });
    expect(booked.status).toBe(201);
    expect((await mine()).activeBooking.id).toBe(booked.body.data.id);
    await request(app).post(`${API}/bookings/${booked.body.data.id}/cancel`).set(auth(sc.parent1)).send({});
  });

  it("reminders: a day before (if booked earlier) and an hour before, each once, to parent and teacher", async () => {
    const mk = async (inMs: number, createdAgo: number) => {
      const slot = await prisma.ptmSlot.create({ data: { tenantId: sc.tenantId, teacherId: sc.otherTeacher.id, startAt: new Date(Date.now() + inMs), endAt: new Date(Date.now() + inMs + 10 * MIN), createdBy: sc.admin.id } });
      return prisma.ptmBooking.create({ data: { tenantId: sc.tenantId, slotId: slot.id, teacherId: sc.otherTeacher.id, parentId: sc.parent3.id, studentId: sc.s3.id, activeSlotKey: slot.id, activeChildKey: `r:${slot.id}`, createdAt: new Date(Date.now() - createdAgo) } });
    };
    const tomorrow = await mk(20 * 3600000, 3 * DAY);
    const soon = await mk(40 * MIN, 3 * DAY);
    const bookedToday = await mk(10 * 3600000, 2 * 3600000);
    notifyLog.length = 0;
    await sendPtmReminders();
    const forB = (id: string) => notifyLog.filter((n) => n.data?.bookingId === id);
    expect(forB(tomorrow.id)).toHaveLength(2); // parent + teacher
    expect(forB(soon.id)).toHaveLength(2);
    expect(forB(soon.id)[0].title).toMatch(/1 hour/);
    expect(forB(bookedToday.id)).toHaveLength(0);
    notifyLog.length = 0;
    await sendPtmReminders();
    expect(forB(tomorrow.id).length + forB(soon.id).length).toBe(0);
  });
});

describe("admin report, cancellation, cross-tenant", () => {
  it("report per teacher with utilisation; teachers and parents refused", async () => {
    const r = await request(app).get(`${API}/events/${eventId}/report`).set(auth(sc.admin));
    expect(r.status).toBe(200);
    expect(r.body.data.totals.teachers).toBe(3);
    expect(r.body.data.totals.booked).toBeGreaterThanOrEqual(3);
    expect(r.body.data.bookings[0]).toHaveProperty("parentName");
    expect((await request(app).get(`${API}/events/${eventId}/report`).set(auth(sc.classTeacher))).body.error.code).toBe("RBAC_FORBIDDEN");
    const ev = await request(app).get(`${API}/events/${eventId}`).set(auth(sc.parent1));
    expect(ev.status).toBe(200);
    expect(ev.body.data.report).toBeUndefined();
  });

  it("another school cannot see or touch anything", async () => {
    const b = await prisma.ptmBooking.findFirstOrThrow({ where: { tenantId: sc.tenantId, status: "BOOKED" } });
    const s = await prisma.ptmSlot.findFirstOrThrow({ where: { tenantId: sc.tenantId, status: "OPEN" } });
    for (const u of [other.principal, other.admin]) {
      expect((await request(app).get(`${API}/events/${eventId}`).set(auth(u))).status).toBe(404);
      expect((await request(app).post(`${API}/events/${eventId}/cancel`).set(auth(u)).send({})).status).toBe(404);
      expect((await request(app).get(`${API}/bookings/${b.id}`).set(auth(u))).status).toBe(404);
      expect((await request(app).post(`${API}/slots/${s.id}/cancel`).set(auth(u)).send({})).status).toBe(404);
    }
    expect((await request(app).post(`${API}/bookings`).set(auth(other.parent1)).send({ slotId: s.id, studentId: other.s1.id })).status).toBe(404);
    expect((await request(app).post(`${API}/bookings/${b.id}/cancel`).set(auth(other.parent1)).send({})).status).toBe(404);
    expect((await request(app).get(`${API}/bookings`).query({ when: "all" }).set(auth(other.principal))).body.data).toHaveLength(0);
    expect((await request(app).post(`${API}/slots`).set(auth(other.admin)).send({ teacherId: sc.mathTeacher.id, date: dayKey(6), startTime: "09:00", durationMinutes: 10 })).status).toBe(404);
  });

  it("teacher removes an open slot; principal cancels the whole PTM day and booked parents are told", async () => {
    const own = await prisma.ptmSlot.findFirstOrThrow({ where: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, eventId: null, status: "OPEN", startAt: { gt: new Date() } } });
    expect((await request(app).post(`${API}/slots/${own.id}/cancel`).set(auth(sc.classTeacher)).send({})).status).toBe(403);
    expect((await request(app).post(`${API}/slots/${own.id}/cancel`).set(auth(sc.mathTeacher)).send({})).status).toBe(200);
    notifyLog.length = 0;
    const c = await request(app).post(`${API}/events/${eventId}/cancel`).set(auth(sc.principal)).send({ reason: "Weather" });
    expect(c.status).toBe(200);
    expect(c.body.data.cancelledBookings).toBeGreaterThanOrEqual(2);
    expect(notifyLog.some((n) => n.userIds.includes(sc.parent1.id))).toBe(true);
    // everyone who was told about the day is told it is off, each person once (fault P16)
    const told = notifyLog.filter((n) => n.data?.eventId === eventId).flatMap((n) => n.userIds);
    expect(told).toContain(sc.otherTeacher.id);
    expect(new Set(told).size).toBe(told.length);
    expect(await prisma.ptmBooking.count({ where: { eventId, status: "BOOKED" } })).toBe(0);
    expect((await request(app).post(`${API}/bookings`).set(auth(sc.parent3)).send({ slotId: (await prisma.ptmSlot.findFirstOrThrow({ where: { eventId } })).id, studentId: sc.s3.id })).status).toBe(409);
  });
});

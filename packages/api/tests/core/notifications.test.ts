import { app, request, prisma, loginAs, createUser, createTenant, createClassWithSection, Session } from "../helpers";
import { notify, resolveAudience, categoryForType } from "../../src/services/notification.service";
import { getPushProvider, MockPushProvider } from "../../src/services/providers/push.provider";
import { getSmsProvider, MockSmsProvider } from "../../src/services/providers/sms.provider";
import { getEmailProvider, MockEmailProvider } from "../../src/services/providers/email.provider";
import * as realtime from "../../src/realtime";

const API = "/api/v1/notifications";
const push = () => getPushProvider() as MockPushProvider;
const sms = () => getSmsProvider() as MockSmsProvider;
const email = () => getEmailProvider() as MockEmailProvider;

describe("notifications API", () => {
  let parent: Session;
  let other: Session;

  beforeAll(async () => {
    parent = await loginAs("PARENT");
    other = await loginAs("PARENT", { tenant: parent.tenant });
  });

  beforeEach(() => {
    push().reset();
    sms().reset();
    email().reset();
  });

  it("requires authentication", async () => {
    const res = await request(app).get(API);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("AUTH_NO_TOKEN");
  });

  it("lists my notifications newest first with pagination meta and unread count", async () => {
    for (let i = 1; i <= 3; i++) {
      await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: `Notice ${i}`, body: "Body", type: "ANNOUNCEMENT" });
    }
    await notify({ tenantId: parent.tenant.id, recipientIds: [other.user.id], title: "Not mine", body: "x", type: "ANNOUNCEMENT" });

    const res = await request(app).get(`${API}?page=1&limit=2`).set(parent.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0].title).toBe("Notice 3");
    expect(res.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2, unreadCount: 3 });
    expect(res.body.data.every((n: any) => n.userId === parent.user.id)).toBe(true);
  });

  it("filters unread only and by type; rejects bad query values with details", async () => {
    await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Fee", body: "Due", type: "FEE_DUE" });
    const fee = await request(app).get(`${API}?type=FEE_DUE&unreadOnly=true`).set(parent.auth);
    expect(fee.body.data.length).toBeGreaterThanOrEqual(1);
    expect(fee.body.data.every((n: any) => n.type === "FEE_DUE" && n.isRead === false)).toBe(true);

    const bad = await request(app).get(`${API}?limit=5000&type=NOPE`).set(parent.auth);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(bad.body.error.details)).toEqual(expect.arrayContaining(["limit", "type"]));
  });

  it("returns the unread count", async () => {
    const res = await request(app).get(`${API}/unread-count`).set(parent.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBeGreaterThanOrEqual(4);
  });

  it("marks one notification read — only its owner can", async () => {
    const { notifications } = await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Read me", body: "b", type: "HOMEWORK" });
    const id = notifications[0].id;

    const foreign = await request(app).patch(`${API}/${id}/read`).set(other.auth);
    expect(foreign.status).toBe(404);

    const res = await request(app).patch(`${API}/${id}/read`).set(parent.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.isRead).toBe(true);
    expect(res.body.data.readAt).toBeTruthy();

    const invalid = await request(app).patch(`${API}/not-a-uuid/read`).set(parent.auth);
    expect(invalid.status).toBe(400);
  });

  it("marks all read", async () => {
    const res = await request(app).patch(`${API}/read-all`).set(parent.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.updated).toBeGreaterThanOrEqual(1);
    const count = await request(app).get(`${API}/unread-count`).set(parent.auth);
    expect(count.body.data.count).toBe(0);
    // the other user's notifications are untouched
    expect(await prisma.notification.count({ where: { userId: other.user.id, isRead: false } })).toBe(1);
  });

  it("deletes one of my notifications", async () => {
    const { notifications } = await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Delete me", body: "b", type: "MESSAGE" });
    expect((await request(app).delete(`${API}/${notifications[0].id}`).set(other.auth)).status).toBe(404);
    expect((await request(app).delete(`${API}/${notifications[0].id}`).set(parent.auth)).status).toBe(200);
    expect(await prisma.notification.findUnique({ where: { id: notifications[0].id } })).toBeNull();
  });

  describe("device tokens", () => {
    const token = "fcm-token-" + "a".repeat(40);

    it("registers a device token and stores it in the database", async () => {
      const res = await request(app).post(`${API}/device-token`).set(parent.auth).send({ token, platform: "android", deviceName: "Pixel 8" });
      expect(res.status).toBe(201);
      const row = await prisma.deviceToken.findUnique({ where: { token } });
      expect(row).toMatchObject({ userId: parent.user.id, tenantId: parent.tenant.id, platform: "android", deviceName: "Pixel 8" });
    });

    it("is idempotent and moves the token when another user signs in on the device", async () => {
      await request(app).post(`${API}/device-token`).set(parent.auth).send({ token, platform: "android" });
      expect(await prisma.deviceToken.count({ where: { token } })).toBe(1);
      await request(app).post(`${API}/device-token`).set(other.auth).send({ token, platform: "ios" });
      const row = await prisma.deviceToken.findUnique({ where: { token } });
      expect(row).toMatchObject({ userId: other.user.id, platform: "ios" });
      await request(app).post(`${API}/device-token`).set(parent.auth).send({ token, platform: "android" });
    });

    it("validates the body", async () => {
      const res = await request(app).post(`${API}/device-token`).set(parent.auth).send({ token: "x", platform: "symbian" });
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.error.details)).toEqual(expect.arrayContaining(["token", "platform"]));
    });

    it("lists my devices without exposing tokens", async () => {
      const res = await request(app).get(`${API}/devices`).set(parent.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].token).toBeUndefined();
    });

    it("push reaches registered devices; invalid tokens are pruned", async () => {
      await request(app).post(`${API}/device-token`).set(parent.auth).send({ token: "invalid-token-" + "z".repeat(30), platform: "web" });
      const result = await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Push", body: "Hello", type: "ANNOUNCEMENT", data: { announcementId: "a1" } });
      expect(result.push).toEqual({ sent: 1, failed: 1 });
      const sent = push().sent[0];
      expect(sent.tokens).toContain(token);
      expect(sent.message).toMatchObject({ title: "Push", body: "Hello", sound: true });
      expect(sent.message.data).toMatchObject({ type: "ANNOUNCEMENT", announcementId: "a1", notificationId: result.notifications[0].id });
      expect(await prisma.deviceToken.count({ where: { userId: parent.user.id } })).toBe(1);
    });

    it("a chat push carries the sender so the app can open that chat (W5 review)", async () => {
      push().reset();
      await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "New message", body: "Hi", type: "MESSAGE", senderId: other.user.id, skipTenantCheck: true, data: { kind: "MESSAGE", conversationId: "c1" } });
      expect(push().sent[0].message.data).toMatchObject({ type: "MESSAGE", kind: "MESSAGE", senderId: other.user.id });
    });

    it("removes a device token (logout) — only my own", async () => {
      const foreign = await request(app).delete(`${API}/device-token`).set(other.auth).send({ token });
      expect(foreign.body.data.removed).toBe(0);
      const res = await request(app).delete(`${API}/device-token`).set(parent.auth).send({ token });
      expect(res.status).toBe(200);
      expect(res.body.data.removed).toBe(1);
      expect(await prisma.deviceToken.findUnique({ where: { token } })).toBeNull();
    });
  });

  describe("preferences (sound on/off per type)", () => {
    it("returns defaults for every category", async () => {
      const res = await request(app).get(`${API}/preferences`).set(parent.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.soundEnabled).toBe(true);
      expect(res.body.data.categories).toHaveLength(8);
      expect(res.body.data.categories.find((c: any) => c.category === "FEE")).toMatchObject({ pushEnabled: true, soundEnabled: true, inAppEnabled: true, smsEnabled: false });
    });

    it("turning sound off for one type makes that push silent, others keep sound", async () => {
      await request(app).post(`${API}/device-token`).set(parent.auth).send({ token: "sound-token-" + "s".repeat(30), platform: "android" });
      const res = await request(app).put(`${API}/preferences`).set(parent.auth).send({ categories: [{ category: "HOMEWORK", soundEnabled: false }] });
      expect(res.status).toBe(200);
      expect(res.body.data.categories.find((c: any) => c.category === "HOMEWORK").soundEnabled).toBe(false);

      await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "HW", body: "b", type: "HOMEWORK" });
      await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Fee", body: "b", type: "FEE_DUE" });
      expect(push().sent.map((s) => [s.message.title, s.message.sound])).toEqual([["HW", false], ["Fee", true]]);
    });

    it("global sound switch silences everything; push can be disabled per type", async () => {
      await request(app).put(`${API}/preferences`).set(parent.auth).send({ soundEnabled: false, categories: [{ category: "MESSAGE", pushEnabled: false }] });
      await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Fee 2", body: "b", type: "FEE_DUE" });
      const muted = await notify({ tenantId: parent.tenant.id, recipientIds: [parent.user.id], title: "Msg", body: "b", type: "MESSAGE" });
      expect(push().sent).toHaveLength(1);
      expect(push().sent[0].message.sound).toBe(false);
      expect(muted.count).toBe(1); // still stored in history
      await request(app).put(`${API}/preferences`).set(parent.auth).send({ soundEnabled: true });
    });

    it("rejects an empty or invalid update", async () => {
      expect((await request(app).put(`${API}/preferences`).set(parent.auth).send({})).status).toBe(400);
      const bad = await request(app).put(`${API}/preferences`).set(parent.auth).send({ categories: [{ category: "FEE", quietHoursStart: "25:99" }] });
      expect(bad.status).toBe(400);
    });
  });
});

describe("notify() service", () => {
  it("stores history, emits realtime notification:new, and skips users outside the tenant", async () => {
    const teacher = await createUser("TEACHER");
    const outsider = await createUser("TEACHER");
    const emit = jest.spyOn(realtime, "emitToUser").mockImplementation(() => undefined);

    const res = await notify({ tenantId: teacher.tenantId, recipientIds: [teacher.id, outsider.id, teacher.id], title: "T", body: "B", type: "TIMETABLE_CHANGE", priority: "HIGH", data: { day: 1 } });

    expect(res.count).toBe(1);
    expect(res.notifications[0]).toMatchObject({ userId: teacher.id, tenantId: teacher.tenantId, type: "TIMETABLE_CHANGE", priority: "HIGH", isRead: false });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(teacher.id, "notification:new", expect.objectContaining({ id: res.notifications[0].id, title: "T" }));
    expect(await prisma.notification.count({ where: { userId: outsider.id } })).toBe(0);
    emit.mockRestore();
  });

  it("sends SMS and email only when those channels are requested", async () => {
    const parent = await createUser("PARENT", { phone: "03001234567", email: "parent@example.test" });
    (getSmsProvider() as MockSmsProvider).reset();
    (getEmailProvider() as MockEmailProvider).reset();

    await notify({ tenantId: parent.tenantId, recipientIds: [parent.id], title: "Quiet", body: "b", type: "ANNOUNCEMENT" });
    expect(sms().sent).toHaveLength(0);
    expect(email().sent).toHaveLength(0);

    const res = await notify({ tenantId: parent.tenantId, recipientIds: [parent.id], title: "Alert", body: "Absent 3 days", type: "ATTENDANCE_ALERT", channels: ["inApp", "sms", "email"] });
    expect(res.sms.sent).toBe(1);
    expect(res.email.sent).toBe(1);
    expect(sms().sent[0]).toMatchObject({ to: "+923001234567", body: "Alert: Absent 3 days" });
    expect(email().sent[0]).toMatchObject({ to: "parent@example.test", subject: "Alert" });
    expect(res.push.sent).toBe(0);
  });

  it("returns an empty result when nobody matches and maps types to categories", async () => {
    const tenant = await createTenant();
    const res = await notify({ tenantId: tenant.id, recipientIds: [], title: "x", body: "y", type: "RESULT" });
    expect(res.count).toBe(0);
    expect(categoryForType("FEE_DUE")).toBe("FEE");
    expect(categoryForType("ATTENDANCE_ALERT")).toBe("ATTENDANCE");
    expect(categoryForType("SOMETHING_NEW")).toBe("SYSTEM");
  });

  describe("audience resolution", () => {
    let tenantId: string;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      const tenant = await createTenant();
      tenantId = tenant.id;
      const a = await createClassWithSection(tenantId, { className: "Class 5", sectionName: "A" });
      const b = await prisma.section.create({ data: { tenantId, classId: a.class.id, name: "B" } });
      const other = await createClassWithSection(tenantId, { className: "Class 6" });
      ids.classId = a.class.id;
      ids.sectionA = a.section.id;
      ids.sectionB = b.id;

      ids.principal = (await createUser("PRINCIPAL", { tenant })).id;
      ids.admin = (await createUser("ADMIN", { tenant })).id;
      ids.teacher = (await createUser("TEACHER", { tenant })).id;
      ids.teacher2 = (await createUser("TEACHER", { tenant })).id;
      ids.s1 = (await createUser("STUDENT", { tenant, classId: a.class.id, sectionId: a.section.id })).id;
      ids.s2 = (await createUser("STUDENT", { tenant, classId: a.class.id, sectionId: b.id })).id;
      ids.s3 = (await createUser("STUDENT", { tenant, classId: other.class.id, sectionId: other.section.id })).id;
      ids.p1 = (await createUser("PARENT", { tenant, childId: ids.s1 })).id;
      ids.p2 = (await createUser("PARENT", { tenant, childId: ids.s2 })).id;
      ids.p3 = (await createUser("PARENT", { tenant, childId: ids.s3 })).id;
      ids.inactive = (await createUser("TEACHER", { tenant, isActive: false })).id;

      const subject = await prisma.subject.create({ data: { tenantId, name: "Maths", code: "M" } });
      await prisma.teacherSubject.create({ data: { tenantId, teacherId: ids.teacher, subjectId: subject.id, classId: a.class.id, sectionId: a.section.id, academicYear: "2026-2027" } });
    });

    const sorted = (xs: string[]) => [...xs].sort();

    it("by role(s) — inactive users are excluded", async () => {
      expect(sorted(await resolveAudience(tenantId, { roles: ["TEACHER"] }))).toEqual(sorted([ids.teacher, ids.teacher2]));
      expect(sorted(await resolveAudience(tenantId, { roles: ["PRINCIPAL", "ADMIN"] }))).toEqual(sorted([ids.principal, ids.admin]));
    });

    it("by class / section (students)", async () => {
      expect(sorted(await resolveAudience(tenantId, { classId: ids.classId }))).toEqual(sorted([ids.s1, ids.s2]));
      expect(await resolveAudience(tenantId, { classId: ids.classId, sectionId: ids.sectionB })).toEqual([ids.s2]);
    });

    it("parents of the students in a class", async () => {
      expect(sorted(await resolveAudience(tenantId, { roles: ["PARENT"], classId: ids.classId }))).toEqual(sorted([ids.p1, ids.p2]));
      expect(sorted(await resolveAudience(tenantId, { classId: ids.classId, sectionId: ids.sectionA, includeParents: true }))).toEqual(sorted([ids.s1, ids.p1]));
      expect(await resolveAudience(tenantId, { parentsOfStudentIds: [ids.s3] })).toEqual([ids.p3]);
    });

    it("teachers of a class, specific users, and the whole tenant", async () => {
      expect(await resolveAudience(tenantId, { roles: ["TEACHER"], classId: ids.classId })).toEqual([ids.teacher]);
      expect(sorted(await resolveAudience(tenantId, { userIds: [ids.p1, ids.p1, ids.admin] }))).toEqual(sorted([ids.p1, ids.admin]));
      const all = await resolveAudience(tenantId, { all: true });
      expect(all).toHaveLength(10);
      expect(all).not.toContain(ids.inactive);
    });

    it("notify() with an audience stores one row per recipient and honours excludeUserIds", async () => {
      const res = await notify({ tenantId, audience: { roles: ["PARENT"], classId: ids.classId }, excludeUserIds: [ids.p2], title: "PTM", body: "Saturday 10am", type: "ANNOUNCEMENT", senderId: ids.principal });
      expect(res.recipientIds).toEqual([ids.p1]);
      const row = await prisma.notification.findFirstOrThrow({ where: { userId: ids.p1, title: "PTM" } });
      expect(row.senderId).toBe(ids.principal);
    });
  });
});

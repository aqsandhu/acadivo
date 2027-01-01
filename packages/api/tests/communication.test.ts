import { buildApp, makeSchool, School, auth, prisma, notificationsFor } from "./communication.fixtures";
import request from "supertest";
import * as realtime from "../src/realtime";

const app = buildApp();
let sc: School;
let other: School;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const ids = (res: request.Response) => (res.body.data as any[]).map((x) => x.id);

describe("Messaging — contacts", () => {
  it("student sees own teachers and school staff only", async () => {
    const res = await request(app).get("/api/v1/communication/contacts").set(auth(sc.s1));
    expect(res.status).toBe(200);
    const list = ids(res);
    expect(list).toEqual(expect.arrayContaining([sc.mathTeacher.id, sc.classTeacher.id, sc.principal.id, sc.admin.id]));
    expect(list).not.toContain(sc.otherTeacher.id);
    expect(list).not.toContain(sc.s2.id);
    expect(list).not.toContain(sc.parent1.id);
    expect(res.body.meta).toMatchObject({ page: 1, total: list.length });
  });

  it("teacher sees own students and their parents, not other sections", async () => {
    const res = await request(app).get("/api/v1/communication/contacts?limit=100").set(auth(sc.classTeacher));
    const list = ids(res);
    expect(list).toEqual(expect.arrayContaining([sc.s1.id, sc.s2.id, sc.parent1.id, sc.parent2.id, sc.mathTeacher.id]));
    expect(list).not.toContain(sc.s3.id);
    expect(list).not.toContain(sc.parent3.id);
  });

  it("teacher finds a parent by the child's name and sees only own students as their children", async () => {
    const res = await request(app).get("/api/v1/communication/contacts?role=PARENT&search=sara").set(auth(sc.classTeacher));
    expect(ids(res)).toEqual([sc.parent1.id]);
    const kids = (res.body.data[0].children as Array<{ id: string }>).map((c) => c.id);
    expect(kids).toEqual([sc.s1.id]); // parent1's other child (another class) is not revealed
  });

  it("parent sees the teachers of their children; role and search filters work", async () => {
    const res = await request(app).get("/api/v1/communication/contacts?role=TEACHER").set(auth(sc.parent1));
    expect(ids(res).sort()).toEqual([sc.classTeacher.id, sc.mathTeacher.id].sort());
    const search = await request(app).get("/api/v1/communication/contacts?search=maryam").set(auth(sc.parent1));
    expect(ids(search)).toEqual([sc.mathTeacher.id]);
    // A full name ("first last") matches too — every word must match some name part.
    const full = await request(app).get("/api/v1/communication/contacts?search=maryam%20khan").set(auth(sc.parent1));
    expect(ids(full)).toEqual([sc.mathTeacher.id]);
  });
});

describe("Messaging — allowed pairs", () => {
  const start = (from: any, to: string) =>
    request(app).post("/api/v1/communication/conversations").set(auth(from)).send({ participantId: to });

  it("enforces role + relationship rules", async () => {
    expect((await start(sc.mathTeacher, sc.parent1.id)).status).toBe(201); // teaches s1
    expect((await start(sc.otherTeacher, sc.s1.id)).status).toBe(403);
    expect((await start(sc.s1, sc.s2.id)).status).toBe(403);
    expect((await start(sc.parent1, sc.parent2.id)).status).toBe(403);
    expect((await start(sc.s1, sc.parent1.id)).status).toBe(403);
    expect((await start(sc.parent3, sc.mathTeacher.id)).status).toBe(403); // s3 is in section B
    expect((await start(sc.principal, sc.s3.id)).status).toBe(201);
    expect((await start(sc.admin, sc.parent3.id)).status).toBe(201);
    expect((await start(sc.classTeacher, sc.principal.id)).status).toBe(201);
  });

  it("never crosses tenants and rejects self", async () => {
    const cross = await start(sc.principal, other.s1.id);
    expect(cross.status).toBe(404);
    expect((await start(sc.principal, sc.principal.id)).status).toBe(400);
  });

  it("returns the same conversation when started twice", async () => {
    const a = await start(sc.s1, sc.mathTeacher.id);
    const b = await start(sc.mathTeacher, sc.s1.id);
    expect([200, 201]).toContain(a.status);
    expect(b.status).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(b.body.data.participant.id).toBe(sc.s1.id);
  });
});

describe("Messaging — send, history, read receipts", () => {
  let conversationId: string;
  let firstMessageId: string;

  it("parent messages a child's teacher directly (conversation created) and realtime fires", async () => {
    const spy = jest.spyOn(realtime, "emitToUsers");
    const res = await request(app)
      .post("/api/v1/communication/messages")
      .set(auth(sc.parent2))
      .send({ receiverId: sc.mathTeacher.id, content: "Assalam o Alaikum, how is Bilal doing?" });
    expect(res.status).toBe(201);
    conversationId = res.body.data.conversationId;
    firstMessageId = res.body.data.message.id;
    expect(res.body.data.message).toMatchObject({ isRead: false, readAt: null, receiverId: sc.mathTeacher.id });
    expect(spy).toHaveBeenCalledWith([sc.mathTeacher.id], "message:new", expect.objectContaining({ id: firstMessageId, conversationId }));
    spy.mockRestore();

    const notes = await notificationsFor(sc.mathTeacher.id);
    expect(notes.find((n) => (n.data as any)?.conversationId === conversationId)).toBeTruthy();
  });

  it("only one notification per unread burst", async () => {
    await request(app)
      .post(`/api/v1/communication/conversations/${conversationId}/messages`)
      .set(auth(sc.parent2))
      .send({ content: "Second message" });
    const notes = (await notificationsFor(sc.mathTeacher.id)).filter((n) => (n.data as any)?.conversationId === conversationId);
    expect(notes).toHaveLength(1);
  });

  it("recipient sees unread counts in the list and in unread-count", async () => {
    const list = await request(app).get("/api/v1/communication/conversations").set(auth(sc.mathTeacher));
    expect(list.status).toBe(200);
    const conv = list.body.data.find((c: any) => c.id === conversationId);
    expect(conv.unreadCount).toBe(2);
    expect(conv.participant.id).toBe(sc.parent2.id);
    expect(conv.lastMessagePreview).toBe("Second message");

    const count = await request(app).get("/api/v1/communication/messages/unread-count").set(auth(sc.mathTeacher));
    expect(count.body.data).toEqual({ messages: 2, conversations: 1 });
  });

  it("history is paginated newest first and only for members", async () => {
    const page1 = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages?limit=1`).set(auth(sc.mathTeacher));
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.data[0].content).toBe("Second message");
    expect(page1.body.meta).toMatchObject({ total: 2, totalPages: 2 });
    const page2 = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages?limit=1&page=2`).set(auth(sc.mathTeacher));
    expect(page2.body.data[0].id).toBe(firstMessageId);

    const outsider = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages`).set(auth(sc.parent1));
    expect(outsider.status).toBe(404);
    const otherTenant = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages`).set(auth(other.principal));
    expect(otherTenant.status).toBe(404);
  });

  it("mark conversation read sets readAt and emits message:read to the sender", async () => {
    const spy = jest.spyOn(realtime, "emitMessagesRead");
    const res = await request(app).put(`/api/v1/communication/conversations/${conversationId}/read`).set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    expect(res.body.data.markedRead).toBe(2);
    expect(spy).toHaveBeenCalledWith(sc.mathTeacher.id, expect.arrayContaining([expect.objectContaining({ senderId: sc.parent2.id })]), expect.any(Date));
    spy.mockRestore();

    const hist = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages`).set(auth(sc.parent2));
    for (const m of hist.body.data) {
      expect(m.isRead).toBe(true);
      expect(m.readAt).toBeTruthy();
    }
    const count = await request(app).get("/api/v1/communication/messages/unread-count").set(auth(sc.mathTeacher));
    expect(count.body.data.messages).toBe(0);
  });

  it("single message read: only the recipient may mark it", async () => {
    const sent = await request(app)
      .post(`/api/v1/communication/conversations/${conversationId}/messages`)
      .set(auth(sc.mathTeacher))
      .send({ content: "Bilal is doing well", attachments: [{ url: "https://cdn.example.com/a.pdf", name: "progress.pdf", mimeType: "application/pdf", size: 1200 }] });
    expect(sent.status).toBe(201);
    expect(sent.body.data.messageType).toBe("FILE");
    const id = sent.body.data.id;
    expect((await request(app).put(`/api/v1/communication/messages/${id}/read`).set(auth(sc.mathTeacher))).status).toBe(400);
    const ok = await request(app).put(`/api/v1/communication/messages/${id}/read`).set(auth(sc.parent2));
    expect(ok.status).toBe(200);
    expect(ok.body.data.readAt).toBeTruthy();
  });

  it("member may reply in a conversation they could not start (principal → student)", async () => {
    const conv = await request(app).post("/api/v1/communication/conversations").set(auth(sc.principal)).send({ participantId: sc.s3.id });
    const reply = await request(app)
      .post(`/api/v1/communication/conversations/${conv.body.data.id}/messages`)
      .set(auth(sc.s3))
      .send({ content: "Thank you sir" });
    expect(reply.status).toBe(201);
  });

  it("sender can delete own message; others cannot", async () => {
    const sent = await request(app)
      .post(`/api/v1/communication/conversations/${conversationId}/messages`)
      .set(auth(sc.parent2))
      .send({ content: "oops" });
    const id = sent.body.data.id;
    expect((await request(app).delete(`/api/v1/communication/messages/${id}`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).delete(`/api/v1/communication/messages/${id}`).set(auth(sc.parent2))).status).toBe(200);
    const hist = await request(app).get(`/api/v1/communication/conversations/${conversationId}/messages?limit=1`).set(auth(sc.mathTeacher));
    expect(hist.body.data[0]).toMatchObject({ id, isDeleted: true, content: "" });
    // the conversation list no longer shows the deleted words as its preview line
    const convs = await request(app).get("/api/v1/communication/conversations?limit=50").set(auth(sc.mathTeacher));
    const row = (convs.body.data.conversations ?? convs.body.data).find((c: { id: string }) => c.id === conversationId);
    expect(row.lastMessagePreview).not.toBe("oops");
  });

  it("the notification of a deleted message no longer shows its words (M10)", async () => {
    await prisma.message.updateMany({ where: { conversationId }, data: { isRead: true } }); // a fresh burst rings again
    const sent = await request(app).post(`/api/v1/communication/conversations/${conversationId}/messages`).set(auth(sc.parent2)).send({ content: "secret words" });
    const id = sent.body.data.id;
    const notice = () => prisma.notification.findFirstOrThrow({ where: { userId: sc.mathTeacher.id, data: { path: ["messageId"], equals: id } } });
    expect((await notice()).body).toBe("secret words");
    expect((await request(app).delete(`/api/v1/communication/messages/${id}`).set(auth(sc.parent2))).status).toBe(200);
    const after = await notice();
    expect(after.body).toBe("This message was deleted");
    expect(JSON.stringify(after.data)).not.toContain("secret words");
    expect(after.data).toMatchObject({ kind: "MESSAGE", conversationId, templateKey: "message.deleted" });
  });

  it("validates input", async () => {
    expect((await request(app).post("/api/v1/communication/messages").set(auth(sc.parent2)).send({ receiverId: sc.mathTeacher.id, content: "" })).status).toBe(400);
    expect((await request(app).post("/api/v1/communication/messages").set(auth(sc.parent2)).send({ receiverId: "nope", content: "hi" })).status).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/v1/communication/messages")
          .set(auth(sc.parent2))
          .send({ receiverId: sc.mathTeacher.id, content: "x", attachments: [{ url: "javascript:alert(1)", name: "x" }] })
      ).status
    ).toBe(400);
    expect((await request(app).get("/api/v1/communication/conversations/not-a-uuid").set(auth(sc.parent2))).status).toBe(400);
    expect((await request(app).get("/api/v1/communication/conversations")).status).toBe(401);
  });
});

describe("Announcements (noticeboard)", () => {
  let classNoticeId: string;

  it("principal posts a school-wide notice; everyone is notified", async () => {
    const res = await request(app)
      .post("/api/v1/communication/announcements")
      .set(auth(sc.principal))
      .send({ title: "Winter vacation", content: "School will remain closed from 25 Dec to 5 Jan.", priority: "HIGH", targetAudience: "ALL", isPinned: true });
    expect(res.status).toBe(201);
    expect(res.body.data.notifiedCount).toBe(12); // admin + 3 teachers + 5 students + 3 parents (sender excluded)
    const notes = await notificationsFor(sc.s3.id);
    expect(notes.some((n) => n.type === "ANNOUNCEMENT" && n.title === "Winter vacation")).toBe(true);
  });

  it("teacher may post only to own class", async () => {
    const ok = await request(app)
      .post("/api/v1/communication/announcements")
      .set(auth(sc.classTeacher))
      .send({ title: "Class test", content: "English test on Monday", targetAudience: "CLASS", targetClassId: sc.class1.id, targetSectionId: sc.sectionA.id });
    expect(ok.status).toBe(201);
    classNoticeId = ok.body.data.id;
    const notified = await notificationsFor(sc.parent1.id);
    expect(notified.some((n) => n.title === "Class test")).toBe(true);
    expect((await notificationsFor(sc.s3.id)).some((n) => n.title === "Class test")).toBe(false);

    const wrongClass = await request(app)
      .post("/api/v1/communication/announcements")
      .set(auth(sc.classTeacher))
      .send({ title: "Hello", content: "x", targetAudience: "CLASS", targetClassId: sc.class2.id });
    expect(wrongClass.status).toBe(403);
    const schoolWide = await request(app)
      .post("/api/v1/communication/announcements")
      .set(auth(sc.classTeacher))
      .send({ title: "Hello", content: "x", targetAudience: "ALL" });
    expect(schoolWide.status).toBe(403);
    expect((await request(app).post("/api/v1/communication/announcements").set(auth(sc.s1)).send({ title: "Hack", content: "x" })).status).toBe(403);
  });

  it("audience filtering: section B student does not see section A class notice", async () => {
    const s1 = await request(app).get("/api/v1/communication/announcements").set(auth(sc.s1));
    expect(s1.status).toBe(200);
    expect(ids(s1)).toContain(classNoticeId);
    expect(s1.body.data[0].isPinned).toBe(true); // pinned first
    const s3 = await request(app).get("/api/v1/communication/announcements").set(auth(sc.s3));
    expect(ids(s3)).not.toContain(classNoticeId);
    const p1 = await request(app).get(`/api/v1/communication/announcements?studentId=${sc.s4.id}`).set(auth(sc.parent1));
    expect(ids(p1)).not.toContain(classNoticeId); // s4 is in class 6
    const notMine = await request(app).get(`/api/v1/communication/announcements?studentId=${sc.s2.id}`).set(auth(sc.parent1));
    expect(notMine.status).toBe(403);
    const otherSchool = await request(app).get("/api/v1/communication/announcements").set(auth(other.principal));
    expect(ids(otherSchool)).not.toContain(classNoticeId);
  });

  it("expired notices go to the archive", async () => {
    const res = await request(app)
      .post("/api/v1/communication/announcements")
      .set(auth(sc.admin))
      .send({ title: "Old event", content: "Sports day", expiresAt: new Date(Date.now() - 86400000).toISOString(), notify: false });
    expect(res.status).toBe(201);
    const active = await request(app).get("/api/v1/communication/announcements").set(auth(sc.s1));
    expect(ids(active)).not.toContain(res.body.data.id);
    const archive = await request(app).get("/api/v1/communication/announcements?archived=true").set(auth(sc.s1));
    expect(ids(archive)).toContain(res.body.data.id);
  });

  it("pin / update / delete permissions", async () => {
    expect((await request(app).put(`/api/v1/communication/announcements/${classNoticeId}/pin`).set(auth(sc.classTeacher)).send({ isPinned: true })).status).toBe(403);
    const pin = await request(app).put(`/api/v1/communication/announcements/${classNoticeId}/pin`).set(auth(sc.principal)).send({ isPinned: true });
    expect(pin.status).toBe(200);
    expect(pin.body.data.isPinned).toBe(true);
    expect((await request(app).put(`/api/v1/communication/announcements/${classNoticeId}`).set(auth(sc.mathTeacher)).send({ title: "Changed" })).status).toBe(403);
    const upd = await request(app).put(`/api/v1/communication/announcements/${classNoticeId}`).set(auth(sc.classTeacher)).send({ title: "English test moved" });
    expect(upd.body.data.title).toBe("English test moved");
    expect((await request(app).delete(`/api/v1/communication/announcements/${classNoticeId}`).set(auth(sc.classTeacher))).status).toBe(200);
    expect((await request(app).get(`/api/v1/communication/announcements/${classNoticeId}`).set(auth(sc.s1))).status).toBe(404);
  });
});

describe("Broadcast notifications", () => {
  it("teacher notifies parents of own class collectively", async () => {
    const res = await request(app)
      .post("/api/v1/communication/notify")
      .set(auth(sc.classTeacher))
      .send({ title: "PTM on Saturday", body: "Please attend at 10am", roles: ["PARENT"], classId: sc.class1.id, sectionId: sc.sectionA.id });
    expect(res.status).toBe(201);
    expect(res.body.data.recipients).toBe(2); // parent1, parent2 (s5 has none)
    expect((await notificationsFor(sc.parent3.id)).some((n) => n.title === "PTM on Saturday")).toBe(false);
  });

  it("teacher cannot target outsiders or staff roles", async () => {
    const outsider = await request(app)
      .post("/api/v1/communication/notify")
      .set(auth(sc.classTeacher))
      .send({ title: "x", body: "y", userIds: [sc.s3.id] });
    expect(outsider.status).toBe(403);
    expect(outsider.body.error?.details?.userIds ?? outsider.body.errors ?? outsider.body).toBeTruthy();
    const staff = await request(app).post("/api/v1/communication/notify").set(auth(sc.classTeacher)).send({ title: "x", body: "y", roles: ["TEACHER"] });
    expect(staff.status).toBe(403);
  });

  it("principal notifies all teachers, and one parent individually", async () => {
    const res = await request(app).post("/api/v1/communication/notify").set(auth(sc.principal)).send({ title: "Staff meeting", body: "2pm", roles: ["TEACHER"] });
    expect(res.body.data.recipients).toBe(3);
    const one = await request(app).post("/api/v1/communication/notify").set(auth(sc.principal)).send({ title: "Fee", body: "Please visit", userIds: [sc.parent3.id], priority: "HIGH" });
    expect(one.body.data.recipients).toBe(1);
    const cross = await request(app).post("/api/v1/communication/notify").set(auth(sc.principal)).send({ title: "x", body: "y", userIds: [other.parent1.id] });
    expect(cross.status).toBe(404);
    expect((await request(app).post("/api/v1/communication/notify").set(auth(sc.s1)).send({ title: "x", body: "y", roles: ["STUDENT"] })).status).toBe(403);
    expect((await request(app).post("/api/v1/communication/notify").set(auth(sc.principal)).send({ title: "x", body: "y" })).status).toBe(400);
  });
});

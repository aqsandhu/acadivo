/**
 * One noticeboard for every entry point: notices posted by the principal (/principal/notices),
 * the administration (/school-admin/announcements) or through /communication/announcements share
 * the same fields and show the same way to every viewer — pinned first, archived hidden.
 */
import { app, request, prisma, createTenant, createUser, createClassWithSection, loginAs, Session } from "./helpers";
import { listVisibleAnnouncements } from "../src/modules/school-admin/noticeboard.service";

let principal: Session, admin: Session, studentA: Session, parentA: Session, studentB: Session, teacher: Session;
const idOf: Record<string, string> = {};
const titles = (res: request.Response) => (res.body.data as any[]).map((n) => n.title);

beforeAll(async () => {
  const tenant = await createTenant();
  const a = await createClassWithSection(tenant.id, { className: "Class 7", sectionName: "A" });
  const b = await createClassWithSection(tenant.id, { className: "Class 8", sectionName: "B" });
  principal = await loginAs("PRINCIPAL", { tenant });
  admin = await loginAs("ADMIN", { tenant });
  teacher = await loginAs("TEACHER", { tenant });
  studentA = await loginAs("STUDENT", { tenant, classId: a.class.id, sectionId: a.section.id });
  studentB = await loginAs("STUDENT", { tenant, classId: b.class.id, sectionId: b.section.id });
  parentA = await loginAs("PARENT", { tenant, childId: studentA.user.id });

  const P = (body: object) => request(app).post("/api/v1/principal/notices").set(principal.auth).send({ notify: false, ...body });
  const A = (body: object) => request(app).post("/api/v1/school-admin/announcements").set(admin.auth).send({ notify: false, ...body });
  const post = async (key: string, res: request.Test) => {
    const r = await res;
    expect([key, r.status]).toEqual([key, 201]);
    idOf[key] = r.body.data.id;
  };
  await post("P general", P({ title: "P general", content: "Uniform check on Monday" }));
  await post("P pinned", P({ title: "P pinned", content: "Mid-terms from 10 March", category: "EXAM", isPinned: true }));
  await post("P archived", P({ title: "P archived", content: "Old" }));
  await post("A notice", A({ title: "A notice", content: "Holiday on Friday", category: "HOLIDAY", audience: ["STUDENT", "PARENT"] }));
  await post("A pinned", A({ title: "A pinned", content: "Fee deadline", isPinned: true }));
  await post("A archived", A({ title: "A archived", content: "Old too" }));
  await post("A teachers", A({ title: "A teachers", content: "Staff meeting", audience: ["TEACHER"] }));
  await post("A class B", A({ title: "A class B", content: "Class 8 trip", classId: b.class.id, sectionId: b.section.id }));
  await post("C admin", request(app).post("/api/v1/communication/announcements").set(admin.auth).send({ title: "C admin", content: "Sports day", category: "EVENT", notify: false }));

  expect((await request(app).post(`/api/v1/principal/notices/${idOf["P archived"]}/archive`).set(principal.auth)).status).toBe(200);
  expect((await request(app).post(`/api/v1/school-admin/announcements/${idOf["A archived"]}/archive`).set(admin.auth)).status).toBe(200);
});

describe("unified noticeboard", () => {
  const visibleToA = ["P general", "P pinned", "A notice", "A pinned", "C admin"];

  it("students see principal- and admin-posted notices alike: pinned first, archived and other audiences hidden", async () => {
    const res = await request(app).get("/api/v1/communication/announcements").set(studentA.auth);
    expect(res.status).toBe(200);
    expect(titles(res).sort()).toEqual([...visibleToA].sort());
    const pinnedFlags = (res.body.data as any[]).map((n) => n.isPinned);
    expect(pinnedFlags.slice(0, 2)).toEqual([true, true]); // both pinned notices first
    expect(pinnedFlags.slice(2).every((p) => p === false)).toBe(true);

    // Same shape whoever posted it
    for (const n of res.body.data as any[]) {
      expect(n).toMatchObject({ status: "active", isArchived: false });
      expect(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).toContain(n.category);
      expect(n.author.fullName).toBeTruthy();
      expect(n.postedByUser.id).toBe(n.postedBy);
    }
    const byTitle = Object.fromEntries((res.body.data as any[]).map((n) => [n.title, n]));
    expect(byTitle["P pinned"]).toMatchObject({ category: "EXAM", isPinned: true, postedBy: principal.user.id });
    expect(byTitle["A notice"]).toMatchObject({ category: "HOLIDAY", audience: ["STUDENT", "PARENT"], postedBy: admin.user.id });
    expect(byTitle["C admin"]).toMatchObject({ category: "EVENT" });
    expect(byTitle["P pinned"].pinnedAt).toBeTruthy();
  });

  it("parents see the same notices (also when filtered to their child) and never another child's class notice", async () => {
    const all = await request(app).get("/api/v1/communication/announcements").set(parentA.auth);
    expect(titles(all).sort()).toEqual([...visibleToA].sort());
    expect((all.body.data as any[])[0].isPinned).toBe(true);
    const child = await request(app).get(`/api/v1/communication/announcements?studentId=${studentA.user.id}`).set(parentA.auth);
    expect(titles(child).sort()).toEqual([...visibleToA].sort());
    expect((await request(app).get(`/api/v1/communication/announcements?studentId=${studentB.user.id}`).set(parentA.auth)).status).toBe(403);
  });

  it("class targeting and role audiences apply to every entry point", async () => {
    const b = await request(app).get("/api/v1/communication/announcements").set(studentB.auth);
    expect(titles(b)).toContain("A class B");
    expect(titles(b)).toContain("P pinned");
    const t = await request(app).get("/api/v1/communication/announcements").set(teacher.auth);
    expect(titles(t)).toContain("A teachers");
    expect(titles(t)).not.toContain("A notice"); // students + parents only
  });

  it("archived notices (by principal or admin) appear only in the archive", async () => {
    const arch = await request(app).get("/api/v1/communication/announcements?archived=true").set(studentA.auth);
    expect(titles(arch).sort()).toEqual(["A archived", "P archived"]);
    expect((arch.body.data as any[]).every((n) => n.status === "archived")).toBe(true);
  });

  it("the school-admin feed function and the communication feed agree", async () => {
    const feed = await listVisibleAnnouncements({ id: studentA.user.id, role: "STUDENT", tenantId: studentA.tenant.id }, { page: 1, limit: 50 });
    const viaApi = await request(app).get("/api/v1/communication/announcements").set(studentA.auth);
    expect(feed.items.map((n) => n.id)).toEqual((viaApi.body.data as any[]).map((n) => n.id));
  });

  it("management lists (principal and administration) show every notice of the school, from any author", async () => {
    const p = await request(app).get("/api/v1/principal/notices").set(principal.auth);
    const a = await request(app).get("/api/v1/school-admin/announcements").set(admin.auth);
    const active = ["P general", "P pinned", "A notice", "A pinned", "A teachers", "A class B", "C admin"].sort();
    expect(titles(p).sort()).toEqual(active);
    expect(titles(a).sort()).toEqual(active);
    expect(titles(p).slice(0, 2).sort()).toEqual(["A pinned", "P pinned"]);
  });

  it("a pin or unpin from any entry point is seen everywhere", async () => {
    // Admin pins the principal's notice through the communication endpoint
    const pin = await request(app).put(`/api/v1/communication/announcements/${idOf["P general"]}/pin`).set(admin.auth).send({ isPinned: true });
    expect(pin.status).toBe(200);
    expect(pin.body.data.pinnedAt).toBeTruthy();
    const feed = await request(app).get("/api/v1/communication/announcements").set(studentA.auth);
    expect((feed.body.data as any[]).filter((n) => n.isPinned).map((n) => n.title).sort()).toEqual(["A pinned", "P general", "P pinned"]);
    // Principal unpins it from /principal/notices
    await request(app).patch(`/api/v1/principal/notices/${idOf["P general"]}/pin`).set(principal.auth).send({ isPinned: false }).expect(200);
    const row = await prisma.announcement.findUnique({ where: { id: idOf["P general"] } });
    expect(row).toMatchObject({ isPinned: false, pinnedAt: null });
  });
});

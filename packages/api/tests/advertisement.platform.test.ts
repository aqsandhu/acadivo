import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, notificationsOf, prisma, rnd } from "./platform.fixtures";
import request from "supertest";
import { dispatchScheduledAdNotifications, expireEndedAds } from "../src/modules/advertisement/advertisement.service";

const app = buildApp();
const ADMIN = "/api/v1/advertisement/admin";
const AD = "/api/v1/advertisement";

const day = 86400000;
const adBody = (over: Record<string, unknown> = {}) => ({
  title: "50% off admission at Beaconhouse Summer Camp",
  description: "Register before 31 January and save half on summer camp fees.",
  mediaType: "IMAGE",
  imageUrl: "https://cdn.test/ads/camp.jpg",
  linkUrl: "https://camp.test/register",
  ctaLabel: "Register now",
  advertiserName: "Summer Camp PK",
  startDate: new Date(Date.now() - day).toISOString(),
  endDate: new Date(Date.now() + 30 * day).toISOString(),
  priority: 10,
  ...over,
});

describe("advertisements: admin CRUD, targeting, notification, feed and tracking", () => {
  let owner: Awaited<ReturnType<typeof getPlatform>>["owner"];

  beforeAll(async () => {
    owner = (await getPlatform()).owner;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("restricts admin endpoints to super admins with ADS_MANAGE", async () => {
    const s = await createSchool();
    await request(app).get(ADMIN).set(auth(s.principal)).expect(403);
    const noAds = await makeSuperAdmin(["ANALYTICS_VIEW"]);
    await request(app).post(ADMIN).set(auth(noAds)).send(adBody()).expect(403);
    await request(app).get(ADMIN).expect(401);
  });

  it("validates ads (dates, media URLs, roles, provinces)", async () => {
    const r = await request(app)
      .post(ADMIN)
      .set(auth(owner))
      .send(adBody({ endDate: new Date(Date.now() - 2 * day).toISOString(), mediaType: "VIDEO", targetRoles: ["SUPER_ADMIN"], targetProvinces: ["Narnia"] }))
      .expect(400);
    expect(Object.keys(r.body.error.details)).toEqual(expect.arrayContaining(["targetRoles.0", "targetProvinces.0"]));
    await request(app).post(ADMIN).set(auth(owner)).send(adBody({ endDate: new Date(Date.now() - 2 * day).toISOString() })).expect(400);
    await request(app).post(ADMIN).set(auth(owner)).send(adBody({ mediaType: "VIDEO" })).expect(400);
    await request(app).post(ADMIN).set(auth(owner)).send(adBody({ targetTenantIds: ["00000000-0000-4000-8000-000000000000"] })).expect(400);
  });

  it("creates a draft (no notification, not in feeds), then publishes to the targeted area + roles only", async () => {
    const province = "Khyber Pakhtunkhwa";
    const city = `Mardan${rnd(3)}`;
    const target = await createSchool({ city, province });
    const sameProvinceOtherCity = await createSchool({ city: `Kohat${rnd(3)}`, province });
    const elsewhere = await createSchool({ city: `Hyd${rnd(3)}`, province: "Sindh" });
    const manager = await makeSuperAdmin(["ADS_MANAGE"]);

    const created = await request(app)
      .post(ADMIN)
      .set(auth(manager))
      .send(adBody({ targetCities: [city], targetRoles: ["PARENT", "STUDENT"] }))
      .expect(201);
    const ad = created.body.data.ad;
    expect(ad.status).toBe("DRAFT");
    expect(created.body.data.notification).toBeNull();
    expect(ad.targetCities).toEqual([city]);
    expect(ad.targetAudience).toBe("ALL"); // two roles → legacy field ALL
    let feed = await request(app).get(`${AD}/feed`).set(auth(target.parents[0])).expect(200);
    expect(feed.body.data.find((x: any) => x.id === ad.id)).toBeUndefined();

    const preview = await request(app).post(`${ADMIN}/audience-preview`).set(auth(manager)).send({ targetCities: [city], targetRoles: ["PARENT", "STUDENT"] }).expect(200);
    expect(preview.body.data.recipients).toBe(6);

    const pub = await request(app).post(`${ADMIN}/${ad.id}/publish`).set(auth(manager)).send({}).expect(200);
    expect(pub.body.data.ad.status).toBe("ACTIVE");
    expect(pub.body.data.ad.isLive).toBe(true);
    expect(pub.body.data.notification.recipientCount).toBe(6);

    // the parent got an ADVERTISEMENT notification that deep-links to the Ads page
    const n = (await notificationsOf(target.parents[1].id)).find((x) => x.type === "ADVERTISEMENT");
    expect(n).toBeTruthy();
    expect(n!.tenantId).toBe(target.tenantId);
    expect(n!.data).toMatchObject({ kind: "ad", adId: ad.id, screen: "ads" });
    expect((await notificationsOf(target.teacher.id)).some((x) => x.type === "ADVERTISEMENT")).toBe(false);
    expect((await notificationsOf(sameProvinceOtherCity.parents[0].id)).some((x) => x.type === "ADVERTISEMENT")).toBe(false);

    // feeds
    feed = await request(app).get(`${AD}/feed`).set(auth(target.students[0])).expect(200);
    const item = feed.body.data.find((x: any) => x.id === ad.id);
    expect(item).toMatchObject({ title: ad.title, ctaLabel: "Register now", linkUrl: "https://camp.test/register", clicked: false });
    expect(item).not.toHaveProperty("targetRoles");
    expect(item).not.toHaveProperty("clickCount");
    for (const u of [target.teacher, target.principal, sameProvinceOtherCity.parents[0], elsewhere.students[0]]) {
      const f = await request(app).get(`${AD}/feed`).set(auth(u)).expect(200);
      expect(f.body.data.find((x: any) => x.id === ad.id)).toBeUndefined();
      await request(app).get(`${AD}/feed/${ad.id}`).set(auth(u)).expect(404);
    }
    await request(app).get(`${AD}/feed/${ad.id}`).set(auth(target.parents[0])).expect(200);

    // re-publishing does not notify again unless asked
    const again = await request(app).post(`${ADMIN}/${ad.id}/publish`).set(auth(manager)).send({}).expect(200);
    expect(again.body.data.notification).toBeNull();
    const re = await request(app).post(`${ADMIN}/${ad.id}/publish`).set(auth(manager)).send({ renotify: true }).expect(200);
    expect(re.body.data.notification.recipientCount).toBe(6);
  });

  it("targets by province, specific schools and institution type; publish on create", async () => {
    const province = "Azad Jammu and Kashmir";
    const ajk = await createSchool({ city: `Mirpur${rnd(3)}`, province, type: "COLLEGE" });
    const ajkSchool = await createSchool({ city: `Muzaffarabad${rnd(3)}`, province, type: "SCHOOL" });
    const picked = await createSchool({ city: `Quetta${rnd(3)}`, province: "Balochistan", type: "COLLEGE" });

    const res = await request(app)
      .post(ADMIN)
      .set(auth(owner))
      .send(adBody({ title: "University fair", targetProvinces: [province], targetTenantIds: [picked.tenantId], targetSchoolTypes: ["COLLEGE"], targetRoles: ["STUDENT"], publish: true }))
      .expect(201);
    // every active student of an AJK college (earlier runs may have left some) + the picked college
    const expected = await prisma.user.count({
      where: {
        role: "STUDENT",
        isActive: true,
        tenant: { status: "ACTIVE", isDeleted: false, type: "COLLEGE", OR: [{ province }, { id: picked.tenantId }] },
      },
    });
    expect(expected).toBeGreaterThanOrEqual(6);
    expect(res.body.data.notification.recipientCount).toBe(expected);
    const id = res.body.data.ad.id;
    expect(res.body.data.ad.targetAudience).toBe("STUDENTS");
    const see = async (u: any) => (await request(app).get(`${AD}/feed`).set(auth(u))).body.data.some((x: any) => x.id === id);
    expect(await see(ajk.students[0])).toBe(true);
    expect(await see(picked.students[2])).toBe(true);
    expect(await see(ajkSchool.students[0])).toBe(false); // SCHOOL, not COLLEGE
    expect(await see(ajk.parents[0])).toBe(false); // role
  });

  it("tracks impressions and clicks, returns the link, and reports stats", async () => {
    const s = await createSchool({ city: `Sialkot${rnd(3)}` });
    const res = await request(app).post(ADMIN).set(auth(owner)).send(adBody({ targetTenantIds: [s.tenantId], publish: true })).expect(201);
    const id = res.body.data.ad.id;

    await request(app).post(`${AD}/${id}/impression`).set(auth(s.parents[0])).send({}).expect(200);
    await request(app).post(`${AD}/${id}/impression`).set(auth(s.parents[0])).send({ source: "NOTIFICATION" }).expect(200);
    await request(app).post(`${AD}/${id}/impression`).set(auth(s.teacher)).send({}).expect(200);
    const click = await request(app).post(`${AD}/${id}/click`).set(auth(s.parents[0])).send({}).expect(200);
    expect(click.body.data).toMatchObject({ recorded: true, linkUrl: "https://camp.test/register" });
    await request(app).post(`${AD}/${id}/click`).set(auth(s.parents[0])).send({ source: "BOGUS" }).expect(400);

    // owner preview is not counted
    const preview = await request(app).post(`${AD}/${id}/click`).set(auth(owner)).send({}).expect(200);
    expect(preview.body.data.recorded).toBe(false);

    // a user outside the target cannot inflate stats
    const outsider = await createSchool();
    await request(app).post(`${AD}/${id}/impression`).set(auth(outsider.parents[0])).send({}).expect(404);

    const feed = await request(app).get(`${AD}/feed`).set(auth(s.parents[0])).expect(200);
    expect(feed.body.data.find((x: any) => x.id === id).clicked).toBe(true);

    const stats = await request(app).get(`${ADMIN}/${id}/stats`).set(auth(owner)).expect(200);
    expect(stats.body.data).toMatchObject({ impressions: 3, clicks: 1, uniqueViewers: 2, uniqueClickers: 1, ctr: 33.33, notifiedCount: 10 });
    expect(stats.body.data.byRole).toEqual(expect.arrayContaining([{ role: "PARENT", views: 2, clicks: 1 }, { role: "TEACHER", views: 1, clicks: 0 }]));
    expect(stats.body.data.byCity[0]).toMatchObject({ city: s.city, views: 3, clicks: 1 });
    expect(stats.body.data.daily).toHaveLength(1);

    const one = await request(app).get(`${ADMIN}/${id}`).set(auth(owner)).expect(200);
    expect(one.body.data).toMatchObject({ impressionCount: 3, clickCount: 1, ctr: 33.33 });
    expect(one.body.data.creator.id).toBe(owner.id);
  });

  it("updates, pauses, archives, deletes; lists with filters", async () => {
    const s = await createSchool();
    const res = await request(app).post(ADMIN).set(auth(owner)).send(adBody({ title: `Pause me ${rnd()}`, targetTenantIds: [s.tenantId], publish: true })).expect(201);
    const id = res.body.data.ad.id;

    const upd = await request(app).patch(`${ADMIN}/${id}`).set(auth(owner)).send({ title: "Updated offer", targetRoles: ["TEACHER"] }).expect(200);
    expect(upd.body.data).toMatchObject({ title: "Updated offer", targetAudience: "TEACHERS" });
    await request(app).patch(`${ADMIN}/${id}`).set(auth(owner)).send({ startDate: new Date(Date.now() + 90 * day).toISOString() }).expect(400);

    await request(app).patch(`${ADMIN}/${id}/status`).set(auth(owner)).send({ status: "PAUSED" }).expect(200);
    let feed = await request(app).get(`${AD}/feed`).set(auth(s.teacher)).expect(200);
    expect(feed.body.data.find((x: any) => x.id === id)).toBeUndefined();
    await request(app).patch(`${ADMIN}/${id}/status`).set(auth(owner)).send({ status: "ACTIVE" }).expect(200);
    feed = await request(app).get(`${AD}/feed`).set(auth(s.teacher)).expect(200);
    expect(feed.body.data.find((x: any) => x.id === id)).toBeTruthy();
    await request(app).patch(`${ADMIN}/${id}/status`).set(auth(owner)).send({ status: "EXPIRED" }).expect(400);

    const list = await request(app).get(ADMIN).query({ search: "Updated offer", status: "ACTIVE" }).set(auth(owner)).expect(200);
    expect(list.body.data.some((x: any) => x.id === id)).toBe(true);
    expect(list.body.meta.page).toBe(1);

    await request(app).delete(`${ADMIN}/${id}`).set(auth(owner)).expect(200);
    await request(app).delete(`${ADMIN}/${id}`).set(auth(owner)).expect(404);
    const after = await request(app).get(ADMIN).query({ search: "Updated offer" }).set(auth(owner)).expect(200);
    expect(after.body.data.some((x: any) => x.id === id)).toBe(false);
    const withDeleted = await request(app).get(ADMIN).query({ search: "Updated offer", includeDeleted: "true" }).set(auth(owner)).expect(200);
    expect(withDeleted.body.data.find((x: any) => x.id === id).status).toBe("ARCHIVED");
    await request(app).post(`${ADMIN}/${id}/publish`).set(auth(owner)).send({}).expect(400);
  });

  it("future ads notify when they start (cron) and expire after the end date", async () => {
    const s = await createSchool();
    const res = await request(app)
      .post(ADMIN)
      .set(auth(owner))
      .send(adBody({ startDate: new Date(Date.now() + 2 * day).toISOString(), targetTenantIds: [s.tenantId], targetRoles: ["PRINCIPAL"], publish: true }))
      .expect(201);
    const id = res.body.data.ad.id;
    expect(res.body.data.notification).toBeNull();
    expect((await request(app).get(`${AD}/feed`).set(auth(s.principal))).body.data.some((x: any) => x.id === id)).toBe(false);

    await prisma.advertisement.update({ where: { id }, data: { startDate: new Date(Date.now() - 1000) } });
    const out = await dispatchScheduledAdNotifications();
    expect(out.notified).toBeGreaterThanOrEqual(1);
    expect((await notificationsOf(s.principal.id)).some((n) => n.type === "ADVERTISEMENT")).toBe(true);
    expect((await dispatchScheduledAdNotifications()).ads).toBe(0); // only once

    await prisma.advertisement.update({ where: { id }, data: { endDate: new Date(Date.now() - 1000) } });
    // Over by its dates: listed under "Ended" and no longer under "Running", even before the nightly job runs.
    const ended = await request(app).get(`${ADMIN}?status=EXPIRED&limit=100`).set(auth(owner)).expect(200);
    expect(ended.body.data.some((x: any) => x.id === id)).toBe(true);
    const running = await request(app).get(`${ADMIN}?status=ACTIVE&limit=100`).set(auth(owner)).expect(200);
    expect(running.body.data.some((x: any) => x.id === id)).toBe(false);
    expect((await expireEndedAds()).expired).toBeGreaterThanOrEqual(1);
    expect((await prisma.advertisement.findUniqueOrThrow({ where: { id } })).status).toBe("EXPIRED");
  });

  it("is also reachable under /super-admin/advertisements and never leaks into other routes", async () => {
    const r = await request(app).get(`/api/v1/super-admin/advertisements`).set(auth(owner)).expect(200);
    expect(Array.isArray(r.body.data)).toBe(true);
    const s = await createSchool();
    const dash = await request(app).get(`/api/v1/principal/dashboard`).set(auth(s.principal)).expect(200);
    expect(JSON.stringify(dash.body)).not.toMatch(/advert/i);
  });
});

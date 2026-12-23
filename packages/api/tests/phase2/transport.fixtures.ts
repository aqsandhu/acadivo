/**
 * A school with a van: principal, admin, teacher, three students with a parent each,
 * a driver, one vehicle and one route with three stops (Lahore, ~1.5 km apart).
 */
import { createTenant, createUser, createClassWithSection, loginAs, prisma, request, app, Session } from "../helpers";

export const STOPS = [
  { name: "Model Town C Block", lat: 31.4805, lng: 74.3239, pickupTime: "07:00", dropTime: "14:30" },
  { name: "Faisal Town Chowk", lat: 31.4699, lng: 74.3061, pickupTime: "07:10", dropTime: "14:20" },
  { name: "Johar Town G1", lat: 31.4697, lng: 74.2728, pickupTime: "07:25", dropTime: "14:05" },
];
/** Far from every stop (≈ 9 km north). */
export const FAR = { lat: 31.5604, lng: 74.3287 };

export interface VanSchool {
  tenantId: string;
  code: string;
  principal: Session;
  admin: Session;
  teacher: Session;
  students: Session[];
  parents: Session[];
  driver: Session;
  vehicleId: string;
  routeId: string;
  stopIds: string[];
}

export async function makeVanSchool(opts: { assign?: number; capacity?: number } = {}): Promise<VanSchool> {
  const tenant = await createTenant();
  const { class: cls, section } = await createClassWithSection(tenant.id);
  const principal = await loginAs("PRINCIPAL", { tenant });
  const admin = await loginAs("ADMIN", { tenant });
  const teacher = await loginAs("TEACHER", { tenant });
  const students: Session[] = [];
  const parents: Session[] = [];
  for (let i = 0; i < 3; i++) {
    const s = await loginAs("STUDENT", { tenant, classId: cls.id, sectionId: section.id, firstName: ["Ali", "Sara", "Hamza"][i], lastName: "Raza" });
    students.push(s);
    parents.push(await loginAs("PARENT", { tenant, childId: s.user.id }));
  }
  const driver = await loginAs("DRIVER", { tenant, firstName: "Rashid", lastName: "Driver" });
  const v = await request(app).post("/api/v1/transport/vehicles").set(admin.auth).send({ plateNumber: `LEA ${Math.floor(1000 + Math.random() * 8999)}`, name: "Van 1", capacity: opts.capacity ?? 12, driverId: driver.user.id, helperName: "Bashir" });
  if (v.status !== 201) throw new Error(`vehicle: ${v.status} ${JSON.stringify(v.body)}`);
  const r = await request(app).post("/api/v1/transport/routes").set(admin.auth).send({ name: "Model Town route", vehicleId: v.body.data.id, stops: STOPS });
  if (r.status !== 201) throw new Error(`route: ${r.status} ${JSON.stringify(r.body)}`);
  const stopIds: string[] = r.body.data.stops.map((s: { id: string }) => s.id);
  for (let i = 0; i < (opts.assign ?? 2); i++) {
    const a = await request(app).post("/api/v1/transport/assignments").set(admin.auth).send({ studentId: students[i].user.id, routeId: r.body.data.id, stopId: stopIds[i] });
    if (a.status !== 201) throw new Error(`assignment: ${a.status} ${JSON.stringify(a.body)}`);
  }
  return { tenantId: tenant.id, code: tenant.code, principal, admin, teacher, students, parents, driver, vehicleId: v.body.data.id, routeId: r.body.data.id, stopIds };
}

export { prisma };

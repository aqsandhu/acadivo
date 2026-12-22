import bcrypt from "bcryptjs";
import { prisma, createTenant, createUser } from "../helpers";
import { createUser as createUserService, findUserByUniqueId, generateUniqueId, listUsers, setUserActive, updateUser } from "../../src/services/user.service";

describe("user service", () => {
  it("generates IDs as ROLE-SCHOOLCODE-NNNN with a per-role sequence", async () => {
    const tenant = await createTenant({ code: `LHR${Math.floor(Math.random() * 90000 + 10000)}` });
    const t1 = await generateUniqueId(prisma, "TEACHER", tenant.id);
    const t2 = await generateUniqueId(prisma, "TEACHER", tenant.id, tenant.code);
    const s1 = await generateUniqueId(prisma, "STUDENT", tenant.id);
    expect(t1).toBe(`TCH-${tenant.code}-0001`);
    expect(t2).toBe(`TCH-${tenant.code}-0002`);
    expect(s1).toBe(`STD-${tenant.code}-0001`);
    expect(await generateUniqueId(prisma, "PRINCIPAL", tenant.id)).toBe(`PRN-${tenant.code}-0001`);
    expect(await generateUniqueId(prisma, "ADMIN", tenant.id)).toBe(`ADM-${tenant.code}-0001`);
  });

  it("concurrent ID requests never collide", async () => {
    const tenant = await createTenant();
    const ids = await Promise.all(Array.from({ length: 12 }, () => generateUniqueId(prisma, "STUDENT", tenant.id, tenant.code)));
    expect(new Set(ids).size).toBe(12);
  });

  it("creates, finds, updates, lists and (de)activates users inside one tenant", async () => {
    const tenant = await createTenant();
    const other = await createTenant();
    const passwordHash = await bcrypt.hash("x", 4);
    const user = await createUserService(prisma, { email: "t@example.test", passwordHash, role: "TEACHER", firstName: "Sadia", lastName: "Malik", phone: "+923001112223", tenantId: tenant.id }, tenant.code);
    expect(user.uniqueId).toBe(`TCH-${tenant.code}-0001`);

    expect((await findUserByUniqueId(prisma, user.uniqueId, tenant.id))?.id).toBe(user.id);
    expect(await findUserByUniqueId(prisma, user.uniqueId, other.id)).toBeNull();

    expect((await updateUser(prisma, user.id, { city: "Lahore" })).city).toBe("Lahore");

    await createUser("STUDENT", { tenant, firstName: "Sadiq" });
    const search = await listUsers(prisma, { tenantId: tenant.id, search: "sadi" });
    expect(search.total).toBe(2);
    expect((await listUsers(prisma, { tenantId: tenant.id, role: "TEACHER" })).users.map((u) => u.id)).toEqual([user.id]);
    expect((await listUsers(prisma, { tenantId: other.id })).total).toBe(0);

    expect((await setUserActive(prisma, user.id, false)).isActive).toBe(false);
    expect((await listUsers(prisma, { tenantId: tenant.id, isActive: true })).total).toBe(1);
  });
});

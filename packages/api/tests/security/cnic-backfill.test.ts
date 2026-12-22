/**
 * scripts/backfill-cnic.ts — encrypts clear-text CNIC / B-Form values and fills cnicHash.
 */
import { prisma, createUser, createTenant } from "../helpers";
import { backfillCnic } from "../../scripts/backfill-cnic";
import { encrypt, decrypt, isEncrypted } from "../../src/utils/crypto";
import { cnicLookupHash } from "../../src/modules/auth/identity.utils";

describe("CNIC backfill", () => {
  it("encrypts clear text, fills missing hashes, leaves good rows alone, and is idempotent", async () => {
    const tenant = await createTenant();
    const clearDashed = await createUser("TEACHER", { tenant, cnic: "35202-1234567-1" });
    const clearDigits = await createUser("PARENT", { tenant, cnic: "6110198765432" });
    const junk = await createUser("ADMIN", { tenant, cnic: "passport AB123" });
    const encNoHash = await createUser("PRINCIPAL", { tenant, cnic: encrypt("42101-7654321-9"), cnicHash: null });
    const good = await createUser("TEACHER", { tenant, cnic: encrypt("35201-1111111-3"), cnicHash: cnicLookupHash("3520111111113") });
    const none = await createUser("STUDENT", { tenant });
    const deleted = await createUser("TEACHER", { tenant, cnic: "35202-2222222-5" });
    await prisma.user.update({ where: { id: deleted.id }, data: { isDeleted: true, deletedAt: new Date(), isActive: false } });
    const row = (id: string) => prisma.user.findFirstOrThrow({ where: { id, isDeleted: {} } });
    const goodBefore = await row(good.id);

    // dry run reports but changes nothing
    const dry = await backfillCnic(prisma, { dryRun: true, tenantId: tenant.id });
    expect(dry).toMatchObject({ dryRun: true, encrypted: 3, hashed: 1, unparseable: 1, undecryptable: 0 });
    expect((await row(clearDashed.id)).cnic).toBe("35202-1234567-1");

    const first = await backfillCnic(prisma, { batchSize: 2, tenantId: tenant.id });
    expect(first).toMatchObject({ dryRun: false, encrypted: 3, hashed: 1, unparseable: 1, undecryptable: 0 });

    const a = await row(clearDashed.id);
    expect(isEncrypted(a.cnic)).toBe(true);
    expect(decrypt(a.cnic!)).toBe("35202-1234567-1");
    expect(a.cnicHash).toBe(cnicLookupHash("35202-1234567-1"));
    const b = await row(clearDigits.id);
    expect(decrypt(b.cnic!)).toBe("61101-9876543-2"); // normalised to the canonical written form
    expect(b.cnicHash).toBe(cnicLookupHash("6110198765432"));
    const j = await row(junk.id);
    expect([isEncrypted(j.cnic), decrypt(j.cnic!), j.cnicHash]).toEqual([true, "passport AB123", null]);
    const e = await row(encNoHash.id);
    expect(e.cnic).toBe(encNoHash.cnic); // ciphertext untouched
    expect(e.cnicHash).toBe(cnicLookupHash("4210176543219"));
    const g = await row(good.id);
    expect([g.cnic, g.cnicHash, g.updatedAt.getTime()]).toEqual([goodBefore.cnic, goodBefore.cnicHash, goodBefore.updatedAt.getTime()]);
    expect((await row(none.id)).cnic).toBeNull();
    const d = await row(deleted.id);
    expect([isEncrypted(d.cnic), d.isDeleted]).toEqual([true, true]);

    // no clear-text identity number is left anywhere
    const left = await prisma.user.count({ where: { tenantId: tenant.id, isDeleted: {}, cnic: { not: null }, NOT: { cnic: { startsWith: "enc:v1:" } } } });
    expect(left).toBe(0);

    // second run: nothing to do, nothing changes
    const snapshot = await prisma.user.findMany({ where: { tenantId: tenant.id, isDeleted: {} }, select: { id: true, cnic: true, cnicHash: true, updatedAt: true }, orderBy: { id: "asc" } });
    const second = await backfillCnic(prisma, { tenantId: tenant.id });
    expect(second).toMatchObject({ encrypted: 0, hashed: 0, unparseable: 0 });
    expect(await prisma.user.findMany({ where: { tenantId: tenant.id, isDeleted: {} }, select: { id: true, cnic: true, cnicHash: true, updatedAt: true }, orderBy: { id: "asc" } })).toEqual(snapshot);

    // the lookup the API uses now finds the backfilled rows
    const found = await prisma.user.findFirst({ where: { tenantId: tenant.id, cnicHash: cnicLookupHash("35202-1234567-1")! } });
    expect(found?.id).toBe(clearDashed.id);
  });

  it("does not touch a value it cannot decrypt (wrong key) and reports it", async () => {
    const u = await createUser("TEACHER", { cnic: "enc:v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAA", cnicHash: null });
    const res = await backfillCnic(prisma, { tenantId: u.tenantId });
    expect(res).toMatchObject({ examined: 1, undecryptable: 1, encrypted: 0, hashed: 0 });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).cnic).toBe(u.cnic);
    await prisma.user.update({ where: { id: u.id }, data: { cnic: null } });
  });
});

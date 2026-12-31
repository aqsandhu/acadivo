import { prisma, createSchool, createUser, disconnect, rnd } from "./fixtures";
import {
  formatUniqueId,
  generateUniqueId,
  isLoginName,
  isValidUniqueId,
  nextSequence,
  parentIdFromStudentId,
  parseUniqueId,
  studentIdFromParentId,
} from "../../src/utils/idGenerator";

afterAll(disconnect);

describe("ID format helpers", () => {
  it("formats ROLE-SCHOOLCODE-NNNN with the required prefixes", () => {
    expect(formatUniqueId("STUDENT", "LHR001", 123)).toBe("STD-LHR001-0123");
    expect(formatUniqueId("TEACHER", "LHR001", 45)).toBe("TCH-LHR001-0045");
    expect(formatUniqueId("PRINCIPAL", "LHR001", 1)).toBe("PRN-LHR001-0001");
    expect(formatUniqueId("ADMIN", "lhr-001", 2)).toBe("ADM-LHR001-0002");
    expect(formatUniqueId("PARENT", "LHR001", 123)).toBe("PRT-LHR001-0123");
    expect(formatUniqueId("SUPER_ADMIN", null, 1)).toBe("SA-0001");
    expect(formatUniqueId("STUDENT", "LHR001", 12345)).toBe("STD-LHR001-12345");
  });

  it("parses and validates IDs (case-insensitive)", () => {
    expect(parseUniqueId("std-lhr001-0123")).toEqual({ prefix: "STD", role: "STUDENT", schoolCode: "LHR001", number: 123 });
    expect(parseUniqueId("SA-0007")).toEqual({ prefix: "SA", role: "SUPER_ADMIN", schoolCode: null, number: 7 });
    expect(isValidUniqueId("TC-LHR001-001")).toBe(false);
    expect(isValidUniqueId("XYZ")).toBe(false);
  });

  it("a login name can never look like an ID, an email address or a phone number", () => {
    for (const good of ["AQSandhu", "aqsandhu", "abdul.q", "Owner2026"]) expect(isLoginName(good)).toBe(true);
    for (const bad of ["", "abc", "SA-0001", "STD-LHR001-0123", "a@b.pk", "03001234567", "+923001234567", "9owner", "aq sandhu", "aq_sandhu", "aq%", "x".repeat(31), "عبدالقدوس"]) {
      expect(isLoginName(bad)).toBe(false);
    }
  });

  it("derives the parent ID from the student ID and back", () => {
    expect(parentIdFromStudentId("STD-LHR001-0123")).toBe("PRT-LHR001-0123");
    expect(studentIdFromParentId("PRT-LHR001-0123")).toBe("STD-LHR001-0123");
    expect(() => parentIdFromStudentId("TCH-LHR001-0001")).toThrow();
  });
});

describe("race-safe generation", () => {
  it("issues sequential numbers per school and role", async () => {
    const school = await createSchool();
    const a = await generateUniqueId(prisma, { role: "TEACHER", tenantId: school.id, schoolCode: school.code });
    const b = await generateUniqueId(prisma, { role: "TEACHER", tenantId: school.id, schoolCode: school.code });
    const s = await generateUniqueId(prisma, { role: "STUDENT", tenantId: school.id, schoolCode: school.code });
    expect(a).toBe(`TCH-${school.code}-0001`);
    expect(b).toBe(`TCH-${school.code}-0002`);
    expect(s).toBe(`STD-${school.code}-0001`);
  });

  it("never hands out the same ID under concurrency (30 parallel requests)", async () => {
    const school = await createSchool();
    const ids = await Promise.all(
      Array.from({ length: 30 }, () =>
        prisma.$transaction((tx) => generateUniqueId(tx, { role: "STUDENT", tenantId: school.id, schoolCode: school.code }))
      )
    );
    expect(new Set(ids).size).toBe(30);
    const numbers = ids.map((id) => parseUniqueId(id)!.number).sort((x, y) => x - y);
    expect(numbers).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  it("keeps separate counters for different schools", async () => {
    const [s1, s2] = await Promise.all([createSchool(), createSchool()]);
    const a = await generateUniqueId(prisma, { role: "STUDENT", tenantId: s1.id, schoolCode: s1.code });
    const b = await generateUniqueId(prisma, { role: "STUDENT", tenantId: s2.id, schoolCode: s2.code });
    expect(parseUniqueId(a)!.number).toBe(1);
    expect(parseUniqueId(b)!.number).toBe(1);
  });

  it("skips numbers already taken by legacy rows (and by the parent twin)", async () => {
    const school = await createSchool();
    // A legacy parent PRT-…-0001 exists without the counter knowing.
    const legacy = await createUser(school, "TEACHER");
    await prisma.user.update({ where: { id: legacy.id }, data: { uniqueId: `PRT-${school.code}-0001` } });
    const id = await generateUniqueId(prisma, { role: "STUDENT", tenantId: school.id, schoolCode: school.code });
    expect(id).toBe(`STD-${school.code}-0002`);
  });

  it("generates SA-NNNN for super admins and nextSequence is atomic", async () => {
    const scope = `TEST-${rnd(8)}`;
    const values = await Promise.all(Array.from({ length: 10 }, () => nextSequence(prisma, scope, "X")));
    expect(new Set(values).size).toBe(10);
    const sa = await generateUniqueId(prisma, { role: "SUPER_ADMIN" });
    expect(sa).toMatch(/^SA-\d{4,}$/);
  });

  it("requires tenant and school code for school roles", async () => {
    await expect(generateUniqueId(prisma, { role: "TEACHER" })).rejects.toThrow();
  });
});

// ═══════════════════════════════════════════════
// Grading schemes — the "grading formula" the school administration sets.
// One default scheme per tenant (per academic year) is used for every grade.
// ═══════════════════════════════════════════════

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { Actor } from "../academic-common/access";
import { DEFAULT_SCHEME, GradeBand, getActiveScheme, validateBands } from "../academic-common/grading";

export interface SchemeInput {
  name: string;
  academicYear: string;
  grades: GradeBand[];
  passPercentage?: number;
  requirePassInEachSubject?: boolean;
  description?: string | null;
  isDefault?: boolean;
}

function check(grades: GradeBand[], passPercentage?: number) {
  const err = validateBands(grades);
  if (err) throw new ApiError(err, 400, true, "INVALID_GRADE_BANDS", { grades: [err] }); // the sentence itself: the screen shows only `message`
  if (passPercentage !== undefined && (passPercentage < 0 || passPercentage > 100)) throw ApiError.badRequest("passPercentage must be 0-100", "INVALID_PASS_PERCENTAGE");
}

function sortBands(grades: GradeBand[]) {
  return [...grades].sort((a, b) => b.minPercentage - a.minPercentage);
}

export async function listSchemes(actor: Actor) {
  const rows = await prisma.gradingScheme.findMany({ where: { tenantId: actor.tenantId, isDeleted: false }, orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] });
  const active = await getActiveScheme(actor.tenantId);
  return { active, schemes: rows, builtInDefault: DEFAULT_SCHEME };
}

export async function getActive(actor: Actor, academicYear?: string) {
  return getActiveScheme(actor.tenantId, academicYear);
}

async function clearDefault(tx: Prisma.TransactionClient, tenantId: string, academicYear: string, exceptId?: string) {
  await tx.gradingScheme.updateMany({
    where: { tenantId, academicYear, isDefault: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { isDefault: false },
  });
}

export async function createScheme(actor: Actor, input: SchemeInput) {
  check(input.grades, input.passPercentage);
  const hasAny = await prisma.gradingScheme.count({ where: { tenantId: actor.tenantId, academicYear: input.academicYear, isDeleted: false } });
  const makeDefault = input.isDefault ?? hasAny === 0;
  return prisma.$transaction(async (tx) => {
    if (makeDefault) await clearDefault(tx, actor.tenantId, input.academicYear);
    return tx.gradingScheme.create({
      data: {
        tenantId: actor.tenantId,
        name: input.name,
        academicYear: input.academicYear,
        grades: sortBands(input.grades) as unknown as Prisma.InputJsonValue,
        passPercentage: input.passPercentage ?? 33,
        requirePassInEachSubject: input.requirePassInEachSubject ?? true,
        description: input.description ?? null,
        isDefault: makeDefault,
        createdBy: actor.userId,
      },
    });
  });
}

export async function updateScheme(actor: Actor, id: string, input: Partial<SchemeInput>) {
  const row = await prisma.gradingScheme.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!row) throw ApiError.notFound("Grading scheme not found", "GRADING_SCHEME_NOT_FOUND");
  if (input.grades) check(input.grades, input.passPercentage);
  return prisma.$transaction(async (tx) => {
    if (input.isDefault) await clearDefault(tx, actor.tenantId, input.academicYear ?? row.academicYear, id);
    return tx.gradingScheme.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.academicYear !== undefined ? { academicYear: input.academicYear } : {}),
        ...(input.grades !== undefined ? { grades: sortBands(input.grades) as unknown as Prisma.InputJsonValue } : {}),
        ...(input.passPercentage !== undefined ? { passPercentage: input.passPercentage } : {}),
        ...(input.requirePassInEachSubject !== undefined ? { requirePassInEachSubject: input.requirePassInEachSubject } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        updatedBy: actor.userId,
      },
    });
  });
}

export async function setDefault(actor: Actor, id: string) {
  const row = await prisma.gradingScheme.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!row) throw ApiError.notFound("Grading scheme not found", "GRADING_SCHEME_NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    await clearDefault(tx, actor.tenantId, row.academicYear, id);
    return tx.gradingScheme.update({ where: { id }, data: { isDefault: true, updatedBy: actor.userId } });
  });
}

export async function deleteScheme(actor: Actor, id: string) {
  const row = await prisma.gradingScheme.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!row) throw ApiError.notFound("Grading scheme not found", "GRADING_SCHEME_NOT_FOUND");
  if (row.isDefault) throw ApiError.conflict("Make another scheme the default before deleting this one", "SCHEME_IS_DEFAULT");
  await prisma.gradingScheme.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  return { id, deleted: true };
}

/**
 * @file src/modules/super-admin/super-admin.service.ts
 * @description Barrel for the super-admin services, plus platform settings.
 * (The previous monolithic service wrote to fields that did not exist and to a
 * non-existent "system" tenant; it was split into focused services.)
 */

import { SettingCategory } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";

export * from "./schools.service";
export * from "./subscriptions.service";
export * from "./analytics.service";
export * from "./people.service";
export * from "./broadcast.service";
export {
  isTenantActive,
  assertTenantActive,
  getTenantActiveState,
  requireActiveTenant,
  assertWithinPlanLimits,
  getTenantLimits,
  recordUsage,
  suggestSchoolCode,
} from "./platform.helpers";

// ── Platform settings (stored on the platform tenant) ──

export async function getPlatformSettings(platformTenantId: string) {
  return prisma.setting.findMany({ where: { tenantId: platformTenantId, isDeleted: false }, orderBy: [{ category: "asc" }, { key: "asc" }] });
}

export async function upsertPlatformSetting(platformTenantId: string, key: string, value: string, category: SettingCategory, actorId: string) {
  return prisma.setting.upsert({
    where: { tenantId_key: { tenantId: platformTenantId, key } },
    create: { tenantId: platformTenantId, key, value, category, createdBy: actorId },
    update: { value, category, updatedBy: actorId, isDeleted: false, deletedAt: null },
  });
}

export async function deletePlatformSetting(platformTenantId: string, key: string) {
  const existing = await prisma.setting.findUnique({ where: { tenantId_key: { tenantId: platformTenantId, key } } });
  if (!existing) throw ApiError.notFound("Setting not found", "SETTING_NOT_FOUND");
  await prisma.setting.delete({ where: { id: existing.id } });
  return { key };
}

/**
 * @file src/modules/user/user.me.service.ts
 * @description "My account" — the signed-in user's own profile and UI preferences.
 * Never exposes password hashes, 2FA secrets or the raw CNIC (masked only).
 */

import { isPlatformRole } from "../../utils/roles";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { decryptNullable, maskSensitive } from "../../utils/crypto";
import { UpdateMeInput, PreferencesInput } from "./user.validator";

const THEME_KEY = "theme";

const profileSelect = {
  id: true,
  uniqueId: true,
  role: true,
  tenantId: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  cnic: true,
  avatar: true,
  gender: true,
  dateOfBirth: true,
  address: true,
  city: true,
  language: true,
  darkMode: true,
  soundEnabled: true,
  isVerified: true,
  twoFactorEnabled: true,
  lastLoginAt: true,
  createdAt: true,
  tenant: { select: { id: true, name: true, code: true, type: true, city: true, logo: true, status: true } },
  teacher: { select: { employeeId: true, specialization: true, qualifications: true, isClassTeacher: true, assignedClassId: true, assignedSectionId: true } },
  student: {
    select: {
      rollNumber: true,
      classId: true,
      sectionId: true,
      status: true,
      class: { select: { id: true, name: true, grade: true } },
      section: { select: { id: true, name: true } },
    },
  },
  parent: {
    select: {
      occupation: true,
      children: {
        where: { isDeleted: false },
        select: {
          relation: true,
          isPrimary: true,
          student: {
            select: {
              userId: true,
              rollNumber: true,
              user: { select: { uniqueId: true, firstName: true, lastName: true, avatar: true } },
              class: { select: { id: true, name: true } },
              section: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  },
  principal: { select: { qualifications: true, experience: true } },
  admin: { select: { department: true } },
} as const;

async function readTheme(userId: string, darkMode: boolean): Promise<"light" | "dark" | "system"> {
  const pref = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: THEME_KEY } } });
  if (pref?.value === "system" || pref?.value === "light" || pref?.value === "dark") return pref.value;
  return darkMode ? "dark" : "light";
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: profileSelect });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");

  const { cnic, parent, teacher, student, principal, admin, tenant, ...base } = user;
  const isPlatform = isPlatformRole(user.role);
  return {
    ...base,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
    cnicMasked: maskSensitive(decryptNullable(cnic)),
    theme: await readTheme(userId, user.darkMode),
    tenant: isPlatform ? null : tenant,
    profile:
      user.role === "TEACHER" ? teacher
      : user.role === "STUDENT" ? student
      : user.role === "PRINCIPAL" ? principal
      : user.role === "ADMIN" ? admin
      : user.role === "PARENT" ? { occupation: parent?.occupation ?? null }
      : null,
    children:
      user.role === "PARENT"
        ? (parent?.children ?? []).map((c) => ({
            studentId: c.student.userId,
            uniqueId: c.student.user.uniqueId,
            firstName: c.student.user.firstName,
            lastName: c.student.user.lastName,
            avatar: c.student.user.avatar,
            rollNumber: c.student.rollNumber,
            class: c.student.class,
            section: c.student.section,
            relation: c.relation,
            isPrimary: c.isPrimary,
          }))
        : undefined,
  };
}

async function saveTheme(userId: string, tenantId: string, theme: "light" | "dark" | "system") {
  await prisma.userPreference.upsert({
    where: { userId_key: { userId, key: THEME_KEY } },
    update: { value: theme },
    create: { userId, tenantId, key: THEME_KEY, value: theme },
  });
}

export async function updateMe(userId: string, tenantId: string, input: UpdateMeInput) {
  const { theme, darkMode, ...rest } = input;
  const data: Record<string, unknown> = { ...rest, updatedBy: userId };

  if (theme) {
    await saveTheme(userId, tenantId, theme);
    if (theme !== "system") data.darkMode = theme === "dark";
  } else if (typeof darkMode === "boolean") {
    data.darkMode = darkMode;
    await saveTheme(userId, tenantId, darkMode ? "dark" : "light");
  }

  await prisma.user.update({ where: { id: userId }, data });
  return getMe(userId);
}

// ── Preferences (language / theme / sound + free-form UI keys) ──

export async function getPreferences(userId: string) {
  const [user, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { language: true, darkMode: true, soundEnabled: true } }),
    prisma.userPreference.findMany({ where: { userId } }),
  ]);
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  const extra: Record<string, string> = {};
  let theme: string = user.darkMode ? "dark" : "light";
  for (const r of rows) {
    if (r.key === THEME_KEY) theme = r.value;
    else extra[r.key] = r.value;
  }
  return { language: user.language, theme, darkMode: user.darkMode, soundEnabled: user.soundEnabled, extra };
}

export async function updatePreferences(userId: string, tenantId: string, input: PreferencesInput) {
  const data: Record<string, unknown> = {};
  if (input.language) data.language = input.language;
  if (typeof input.soundEnabled === "boolean") data.soundEnabled = input.soundEnabled;
  if (input.theme) {
    await saveTheme(userId, tenantId, input.theme);
    if (input.theme !== "system") data.darkMode = input.theme === "dark";
  } else if (typeof input.darkMode === "boolean") {
    data.darkMode = input.darkMode;
    await saveTheme(userId, tenantId, input.darkMode ? "dark" : "light");
  }
  if (Object.keys(data).length) await prisma.user.update({ where: { id: userId }, data });

  const entries = Object.entries(input.extra ?? {}).filter(([k]) => k !== THEME_KEY);
  if (entries.length > 30) throw ApiError.badRequest("Too many preference keys", "TOO_MANY_PREFERENCES");
  for (const [key, value] of entries) {
    await prisma.userPreference.upsert({
      where: { userId_key: { userId, key } },
      update: { value: String(value) },
      create: { userId, tenantId, key, value: String(value) },
    });
  }
  return getPreferences(userId);
}

import type { Prisma } from "@prisma/client";

/**
 * A student who is "on the roll" today: the one meaning of "N students" on every screen
 * (class and section counts, school totals, the plan's usage bar, the attendance sheet).
 * Left out: removed records, students marked inactive / graduated / transferred / suspended,
 * accounts that were switched off, and former students who moved to the alumni network.
 */
export const ON_ROLL = {
  isDeleted: false,
  status: "ACTIVE",
  user: { isActive: true, isDeleted: false, role: "STUDENT" },
} as const satisfies Prisma.StudentWhereInput;

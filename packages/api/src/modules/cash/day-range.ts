import type { Prisma } from "@prisma/client";
import { addDays, dateFromKey, keyOf, schoolDayStart } from "../academic-common/dates";

/** [from, to] Pakistan days as instants; undefined when neither is given. */
export function dayRange(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: schoolDayStart(from) } : {}), ...(to ? { lt: schoolDayStart(keyOf(addDays(dateFromKey(to), 1))) } : {}) };
}

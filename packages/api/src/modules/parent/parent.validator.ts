// ─────────────────────────────────────────────
// Parent validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";
import { uuid } from "../communication/communication.validator";

export { monthQuery, homeworkQuery, marksQuery, resultsQuery, feesQuery } from "../student/student.validator";

export const childParam = z.object({ studentId: uuid });
export const childResultParam = z.object({ studentId: uuid, resultId: uuid });

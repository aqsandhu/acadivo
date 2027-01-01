/**
 * @file src/modules/school-admin/school-admin.validator.ts
 * @description Zod schemas for /api/v1/school-admin.
 * Names may be Urdu (any Unicode letters). Phones are Pakistani mobiles (normalized to +92 in
 * the service). CNIC / B-Form = 13 digits, with or without dashes.
 */

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";
import { isValidPkPhone, normalizeCnic } from "../auth/identity.utils";
import { passwordSchema } from "../auth/auth.validator";
import { partialUpdate } from "../../utils/zodPartial";

const name = z
  .string()
  .trim()
  .min(1, "Required")
  .max(100)
  .refine((v) => /^[\p{L}\p{M}\s.'-]+$/u.test(v), "Only letters, spaces and . ' - are allowed");
const optionalName = z.union([name, z.literal("")]).optional();
const phone = z.string().trim().refine(isValidPkPhone, "Enter a valid Pakistani mobile number, e.g. 03001234567");
const cnic = z.string().trim().refine((v) => normalizeCnic(v) !== null, "CNIC / B-Form must be 13 digits, e.g. 35202-1234567-1");
const email = z.string().trim().toLowerCase().email().max(254);
const uuid = z.string().uuid();
const dateStr = z.coerce.date();
const gender = z.enum(["MALE", "FEMALE", "OTHER"]);
const relation = z.enum(["FATHER", "MOTHER", "GUARDIAN", "SIBLING", "OTHER"]);
const emptyToUndef = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === "" || v === null ? undefined : v), s.optional());

export const idParam = z.object({ id: uuid });
export const studentParentParams = z.object({ id: uuid, parentId: uuid });

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  // Up to 500: screens that act on a whole class at once (e.g. moving a graduating class of 150 to alumni).
  limit: z.coerce.number().int().min(1).max(500).default(20),
  search: z.string().trim().max(100).optional(),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  sortBy: z.enum(["name", "createdAt", "uniqueId", "rollNumber"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});
export type ListQuery = z.infer<typeof listQuery>;

const personBase = {
  firstName: name,
  lastName: optionalName,
  email: emptyToUndef(email),
  phone,
  cnic: emptyToUndef(cnic),
  gender: emptyToUndef(gender),
  dateOfBirth: emptyToUndef(dateStr),
  address: emptyToUndef(z.string().trim().max(500)),
  city: emptyToUndef(z.string().trim().max(100)),
  /** Optional initial password. If omitted the user sets one on first login via SMS OTP. */
  password: emptyToUndef(passwordSchema),
  sendWelcomeSms: z.boolean().optional().default(true),
};

export const createTeacherSchema = z.object({
  ...personBase,
  employeeId: emptyToUndef(z.string().trim().max(50)),
  qualifications: emptyToUndef(z.string().trim().max(1000)),
  specialization: emptyToUndef(z.string().trim().max(200)),
  experience: emptyToUndef(z.coerce.number().int().min(0).max(70)),
  salary: emptyToUndef(z.coerce.number().min(0).max(100000000)),
  joiningDate: emptyToUndef(dateStr),
  bio: emptyToUndef(z.string().trim().max(2000)),
});

export const updateTeacherSchema = createTeacherSchema
  .omit({ password: true, sendWelcomeSms: true })
  .partial()
  .extend({ status: z.enum(["ACTIVE", "ON_LEAVE", "RESIGNED", "SUSPENDED"]).optional() });

export const createStaffSchema = z.object({
  ...personBase,
  department: emptyToUndef(z.string().trim().max(100)),
  joiningDate: emptyToUndef(dateStr),
});
export const updateStaffSchema = createStaffSchema.omit({ password: true, sendWelcomeSms: true }).partial();

/** Parent details given with a student. Existing parents are matched by phone or CNIC. */
export const parentInputSchema = z.object({
  firstName: name,
  lastName: optionalName,
  phone,
  cnic: emptyToUndef(cnic),
  email: emptyToUndef(email),
  relation: relation.default("FATHER"),
  occupation: emptyToUndef(z.string().trim().max(100)),
  address: emptyToUndef(z.string().trim().max(500)),
  city: emptyToUndef(z.string().trim().max(100)),
  gender: emptyToUndef(gender),
});

export const createStudentSchema = z
  .object({
    firstName: name,
    lastName: optionalName,
    email: emptyToUndef(email),
    /** Student's own phone; defaults to the parent's phone (used for the student's first-login OTP). */
    phone: emptyToUndef(phone),
    /** B-Form number (encrypted at rest). */
    bForm: emptyToUndef(cnic),
    cnic: emptyToUndef(cnic),
    gender: emptyToUndef(gender),
    dateOfBirth: emptyToUndef(dateStr),
    address: emptyToUndef(z.string().trim().max(500)),
    city: emptyToUndef(z.string().trim().max(100)),
    classId: uuid,
    sectionId: uuid,
    rollNumber: emptyToUndef(z.string().trim().max(30)),
    admissionNumber: emptyToUndef(z.string().trim().max(50)),
    admissionDate: emptyToUndef(dateStr),
    bloodGroup: emptyToUndef(z.enum(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"])),
    medicalNotes: emptyToUndef(z.string().trim().max(2000)),
    password: emptyToUndef(passwordSchema),
    /** New or matched parent. */
    parent: parentInputSchema.optional(),
    /** Link to an existing parent account instead (sibling): parent user id or PRT-… ID. */
    existingParentId: emptyToUndef(z.string().trim().max(60)),
    sendWelcomeSms: z.boolean().optional().default(true),
  })
  .refine((v) => !!v.parent || !!v.existingParentId, {
    message: "Parent details (or an existing parent) are required",
    path: ["parent"],
  });

export const updateStudentSchema = z
  .object({
    firstName: name,
    lastName: optionalName,
    email: emptyToUndef(email),
    phone: emptyToUndef(phone),
    bForm: emptyToUndef(cnic),
    gender: emptyToUndef(gender),
    dateOfBirth: emptyToUndef(dateStr),
    address: emptyToUndef(z.string().trim().max(500)),
    city: emptyToUndef(z.string().trim().max(100)),
    classId: uuid,
    sectionId: uuid,
    rollNumber: z.string().trim().min(1).max(30),
    admissionNumber: emptyToUndef(z.string().trim().max(50)),
    bloodGroup: emptyToUndef(z.enum(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"])),
    medicalNotes: emptyToUndef(z.string().trim().max(2000)),
    status: z.enum(["ACTIVE", "INACTIVE", "GRADUATED", "TRANSFERRED", "SUSPENDED"]),
  })
  .partial();

export const linkParentSchema = z
  .object({
    /** Existing parent: user id, PRT-… ID, phone or CNIC (within this school). */
    existingParentId: emptyToUndef(z.string().trim().max(60)),
    phone: emptyToUndef(phone),
    cnic: emptyToUndef(cnic),
    /** Or create a new parent/guardian account. */
    parent: parentInputSchema.optional(),
    relation: relation.optional(),
    isPrimary: z.boolean().optional(),
  })
  .refine((v) => !!(v.existingParentId || v.phone || v.cnic || v.parent), {
    message: "Give an existing parent (ID, phone or CNIC) or new parent details",
    path: ["existingParentId"],
  });

export const parentLookupQuery = z
  .object({ phone: emptyToUndef(phone), cnic: emptyToUndef(cnic), uniqueId: emptyToUndef(z.string().trim().max(60)) })
  .refine((v) => !!(v.phone || v.cnic || v.uniqueId), { message: "phone, cnic or uniqueId is required", path: ["phone"] });

export const createParentSchema = parentInputSchema.extend({
  /** Child to link: the parent's ID is derived from this student's ID. */
  studentId: uuid,
  password: emptyToUndef(passwordSchema),
  sendWelcomeSms: z.boolean().optional().default(true),
});

export const updateParentSchema = parentInputSchema.omit({ relation: true }).partial().extend({
  emergencyContact: emptyToUndef(phone),
  emergencyRelation: emptyToUndef(z.string().trim().max(50)),
});

/** Before saving a person: loose on purpose, the save itself checks the format. */
export const peopleCheckSchema = z.object({
  kind: z.enum(["TEACHER", "STUDENT"]),
  phone: emptyToUndef(z.string().trim().max(30)),
  cnic: emptyToUndef(z.string().trim().max(30)),
  bForm: emptyToUndef(z.string().trim().max(30)),
  sectionId: emptyToUndef(uuid),
  exceptId: emptyToUndef(uuid),
});

// ── Academic structure ──

export const createClassSchema = z.object({
  name: z.string().trim().min(1).max(50),
  /** Optional (O4): a class without a grade / level takes its own name as the level. */
  grade: emptyToUndef(z.string().trim().max(20)),
  academicYear: z.string().trim().regex(/^\d{4}(-\d{2,4})?$/, "Academic year like 2026-27"),
  roomNumber: emptyToUndef(z.string().trim().max(20)),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
  /** Optional sections to create with the class, e.g. ["A","B"]. */
  sections: z.array(z.string().trim().min(1).max(20)).max(26).optional(),
});
export const updateClassSchema = createClassSchema.omit({ sections: true }).partial().extend({ isActive: z.boolean().optional() });

export const createSectionSchema = z.object({
  classId: uuid,
  name: z.string().trim().min(1).max(20),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
  roomNumber: emptyToUndef(z.string().trim().max(20)),
});
export const updateSectionSchema = createSectionSchema
  .omit({ classId: true })
  .partial()
  // An emptied room box clears the room (O5: a section can be edited after it is made).
  .extend({ isActive: z.boolean().optional(), roomNumber: z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(20).nullable().optional()) });
export const sectionsQuery = z.object({ classId: uuid.optional() });

export const createSubjectSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(20).transform((v) => v.toUpperCase()),
  description: emptyToUndef(z.string().trim().max(1000)),
  creditHours: z.coerce.number().int().min(0).max(20).optional(),
});
export const updateSubjectSchema = createSubjectSchema.partial().extend({ isActive: z.boolean().optional() });

export const classTeacherSchema = z.object({ teacherId: uuid.nullable() });

export const assignSubjectSchema = z.object({
  teacherId: uuid,
  subjectId: uuid,
  classId: uuid,
  sectionId: uuid,
  academicYear: z.string().trim().regex(/^\d{4}(-\d{2,4})?$/).optional(),
});
export const assignmentsQuery = z.object({
  teacherId: uuid.optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
});

// ── Noticeboard ──

const audienceRole = z.enum(["TEACHER", "STUDENT", "PARENT", "ADMIN", "PRINCIPAL"]);
export const createAnnouncementSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(10000),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).default("GENERAL"),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  /** "ALL" or a list of roles. */
  audience: z.union([z.literal("ALL"), z.array(audienceRole).min(1)]).default("ALL"),
  classId: emptyToUndef(uuid),
  sectionId: emptyToUndef(uuid),
  isPinned: z.boolean().default(false),
  expiresAt: emptyToUndef(dateStr),
  attachments: z.array(z.object({ url: z.string().url().max(2048).refine(isHttpUrl, HTTP_URL_MESSAGE), name: z.string().max(200).optional(), type: z.string().max(100).optional() })).max(10).optional(),
  notify: z.boolean().default(true),
});
export const updateAnnouncementSchema = partialUpdate(createAnnouncementSchema.omit({ notify: true })).extend({
  expiresAt: z.union([dateStr, z.null()]).optional(),
});
export const announcementListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["active", "archived", "all"]).default("active"),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).optional(),
  pinned: z.enum(["true", "false"]).optional(),
  search: z.string().trim().max(100).optional(),
});

// ── Notifications / fee notices ──

export const sendNotificationSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(5000),
    type: z.enum(["ANNOUNCEMENT", "FEE_DUE", "ATTENDANCE_ALERT", "HOMEWORK", "RESULT", "TIMETABLE_CHANGE", "MESSAGE"]).default("ANNOUNCEMENT"),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
    target: z.object({
      /** USERS = specific people; ROLE = all of given roles; CLASS/SECTION = students (and/or parents) of a class/section; SCHOOL = everyone. */
      type: z.enum(["USERS", "ROLE", "CLASS", "SECTION", "SCHOOL"]),
      userIds: z.array(uuid).max(5000).optional(),
      roles: z.array(z.enum(["TEACHER", "STUDENT", "PARENT", "ADMIN", "PRINCIPAL"])).optional(),
      classId: uuid.optional(),
      sectionId: uuid.optional(),
      /** For CLASS/SECTION: who receives it. Default students + parents. */
      include: z.array(z.enum(["STUDENT", "PARENT", "TEACHER"])).optional(),
    }),
    sms: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    const t = v.target;
    if (t.type === "USERS" && !t.userIds?.length) ctx.addIssue({ code: "custom", message: "userIds is required", path: ["target", "userIds"] });
    if (t.type === "ROLE" && !t.roles?.length) ctx.addIssue({ code: "custom", message: "roles is required", path: ["target", "roles"] });
    if (t.type === "CLASS" && !t.classId) ctx.addIssue({ code: "custom", message: "classId is required", path: ["target", "classId"] });
    if (t.type === "SECTION" && !t.sectionId) ctx.addIssue({ code: "custom", message: "sectionId is required", path: ["target", "sectionId"] });
  });

export const feeNoticeSchema = z.object({
  studentId: uuid,
  feeRecordId: emptyToUndef(uuid),
  title: emptyToUndef(z.string().trim().max(200)),
  message: emptyToUndef(z.string().trim().max(2000)),
  amount: emptyToUndef(z.coerce.number().min(0)),
  dueDate: emptyToUndef(dateStr),
  notifyParents: z.boolean().default(true),
  notifyStudent: z.boolean().default(false),
  sms: z.boolean().default(false),
});

export const sentNotificationsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ── Reports ──

export const reportRangeQuery = z.object({
  from: emptyToUndef(dateStr),
  to: emptyToUndef(dateStr),
  classId: emptyToUndef(uuid),
  sectionId: emptyToUndef(uuid),
  academicYear: emptyToUndef(z.string().trim().max(20)),
});

export const settingsUpdateSchema = z.union([
  z.object({ key: z.string().trim().min(1).max(100), value: z.union([z.string(), z.number(), z.boolean()]), category: z.enum(["GENERAL", "ACADEMIC", "FEE", "COMMUNICATION", "NOTIFICATION"]).optional() }),
  z.object({ settings: z.record(z.string().max(100), z.union([z.string(), z.number(), z.boolean()])) }),
]);

// ── Holidays (dated days off: Eid, 23 March, winter break) ──

/** A real calendar day, YYYY-MM-DD (31 February is refused, not rolled into March). */
const calendarDay = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2100;
  }, "Enter a real date");
const holidayName = z.string().trim().min(2, "Enter the holiday's name").max(80, "The holiday's name can be at most 80 characters");

export const createHolidaySchema = z
  .object({ name: holidayName, startDate: calendarDay, endDate: emptyToUndef(calendarDay) })
  .refine((v) => !v.endDate || v.endDate >= v.startDate, { message: "The last day of a holiday cannot be before its first day", path: ["endDate"] });
export const updateHolidaySchema = z
  .object({ name: holidayName.optional(), startDate: calendarDay.optional(), endDate: emptyToUndef(calendarDay) })
  .refine((v) => v.name !== undefined || v.startDate !== undefined || v.endDate !== undefined, { message: "Nothing to update" })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { message: "The last day of a holiday cannot be before its first day", path: ["endDate"] });
export const holidayListQuery = z.object({ from: emptyToUndef(calendarDay), to: emptyToUndef(calendarDay) });

/** School profile (FIX-WEB): printed on receipts, result cards and report PDFs and shown in the app header. */
const optText = (max: number) => z.union([z.string().trim().max(max), z.null()]).optional();
export const schoolProfileSchema = z
  .object({
    address: z.string().trim().min(3, "Enter the school's address").max(300).optional(),
    phone: z
      .string()
      .trim()
      .regex(/^[+\d][\d\s()-]{6,19}$/, "Enter a valid phone number, e.g. 042-35761234 or 03001234567")
      .optional(),
    email: z.string().trim().toLowerCase().email("Enter a valid email address").max(200).optional(),
    website: z
      .union([
        z
          .string()
          .trim()
          .max(200)
          .transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
          .refine((v) => v === "" || isHttpUrl(v), HTTP_URL_MESSAGE),
        z.null(),
      ])
      .optional(),
    motto: optText(120),
    /** Public logo URL from POST /upload/image?purpose=logo, or null to remove it. */
    logo: z.union([z.string().trim().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE), z.null()]).optional(),
  })
  .strict();

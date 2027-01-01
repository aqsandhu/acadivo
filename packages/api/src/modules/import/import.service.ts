/**
 * @file src/modules/import/import.service.ts
 * @description Bulk import of students (+ their parents), teachers and parents from CSV / XLSX.
 *
 * Rules that matter:
 *  - IDs come from utils/idGenerator: STD-<CODE>-NNNN, TCH-<CODE>-NNNN. A student's parent gets the
 *    SAME number with the PRT prefix (STD-LHR001-0123 → PRT-LHR001-0123).
 *  - A sibling does not create a second parent account: when a parent with the same phone already
 *    exists in the school, the new student is linked to that parent.
 *  - Accounts are created without a usable password (`passwordSetupRequired`) unless the admin
 *    supplies a default password; users then set their password through the OTP setup flow.
 *  - On a server that cannot send SMS every new account gets its own temporary password instead,
 *    returned once in `created` for the office to hand over with the ID.
 *  - Each row is its own transaction: a bad row is reported and skipped, good rows are kept.
 */

import ExcelJS from "exceljs";
import { inflateRawSync } from "zlib";
import { parse as parseCsvMatrix } from "csv-parse/sync";
import { ParentRelation, Prisma, UserGender } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { initialCredentials } from "../auth/initialCredentials";
import { generateUniqueId, parentIdFromStudentId } from "../../utils/idGenerator";
import { normalizePhone } from "../../services/providers/sms.provider";
import { protectCnic } from "../auth/identity.utils";

export const MAX_IMPORT_ROWS = 1000;

export interface ImportRowError {
  row: number;
  field: string;
  message: string;
}

export interface ImportResult {
  success: boolean;
  totalRows: number;
  imported: number;
  failed: number;
  errors: ImportRowError[];
  warnings: Array<{ row: number; message: string }>;
  created: Array<{
    row: number;
    uniqueId: string;
    name: string;
    parentId?: string;
    /** Only on a server without SMS, once. */
    temporaryPassword?: string;
    parentPassword?: string;
  }>;
}

export type ImportEntity = "students" | "teachers" | "parents";
export type RawRow = Record<string, string>;

// ── Parsing ──────────────────────────────────────

/** Header aliases → canonical column keys ("Roll No", "roll_number" → rollNumber). */
const ALIASES: Record<string, string> = {
  firstname: "firstName", first: "firstName", name: "firstName",
  lastname: "lastName", last: "lastName", surname: "lastName",
  rollno: "rollNumber", rollnumber: "rollNumber", roll: "rollNumber",
  class: "className", classname: "className", grade: "className",
  section: "sectionName", sectionname: "sectionName",
  dob: "dateOfBirth", dateofbirth: "dateOfBirth", birthdate: "dateOfBirth",
  mobile: "phone", phone: "phone", phonenumber: "phone", contact: "phone",
  email: "email", gender: "gender", address: "address", city: "city",
  guardianname: "guardianName", parentname: "guardianName", fathername: "guardianName",
  guardianphone: "guardianPhone", parentphone: "guardianPhone", fatherphone: "guardianPhone", parentmobile: "guardianPhone",
  guardianrelation: "guardianRelation", relation: "relation",
  guardianemail: "guardianEmail", parentemail: "guardianEmail",
  guardiancnic: "guardianCnic", parentcnic: "guardianCnic",
  cnic: "cnic", bform: "cnic", bloodgroup: "bloodGroup", medicalnotes: "medicalNotes",
  admissionnumber: "admissionNumber", admissionno: "admissionNumber", admissiondate: "admissionDate",
  qualifications: "qualifications", qualification: "qualifications", specialization: "specialization", subject: "specialization",
  experience: "experience", joiningdate: "joiningDate", employeeid: "employeeId", bio: "bio",
  occupation: "occupation", studentid: "studentId", childid: "studentId", studentrollnumber: "studentRollNumber", childrollno: "studentRollNumber",
  emergencycontact: "emergencyContact",
};

function canonicalHeader(h: string): string {
  const key = h.replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return ALIASES[key] ?? h.trim();
}

function rowsFromMatrix(matrix: string[][]): RawRow[] {
  if (matrix.length === 0) return [];
  const headers = matrix[0].map(canonicalHeader);
  return matrix
    .slice(1)
    .filter((r) => r.some((c) => String(c ?? "").trim() !== ""))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? "").trim()])));
}

/**
 * CSV text → rows (RFC 4180 via csv-parse: quoted commas, quotes and newlines, CRLF/LF, BOM).
 * Records are read as plain arrays (no `columns` option) and mapped to our own canonical keys.
 */
export function parseCSV(csvText: string): RawRow[] {
  let matrix: string[][];
  try {
    matrix = parseCsvMatrix(csvText, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
    }) as string[][];
  } catch (err) {
    const msg = (err as Error).message?.split("\n")[0] ?? "invalid CSV";
    throw ApiError.badRequest(`Could not read the CSV file: ${msg}`, "IMPORT_BAD_FILE");
  }
  return rowsFromMatrix(matrix);
}

/** Text shown in a spreadsheet cell (formulas → their cached result, dates → YYYY-MM-DD, rich text → plain). */
function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value as ExcelJS.CellValue;
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().split("T")[0];
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    if ("formula" in v || "sharedFormula" in v) {
      const r = (v as ExcelJS.CellFormulaValue).result;
      if (r instanceof Date) return r.toISOString().split("T")[0];
      return r === undefined || r === null || typeof r === "object" ? "" : String(r);
    }
    if ("hyperlink" in v) return String((v as ExcelJS.CellHyperlinkValue).text ?? "");
    if ("error" in v) return "";
  }
  return String(cell.text ?? v);
}

const MAX_SHEET_BYTES = 10 * 1024 * 1024;
const MAX_SHEET_COLUMNS = 100;

/** Most bytes an .xlsx may unpack to (a 1,000-row sheet is well under 2 MB). */
const MAX_SHEET_UNPACKED_BYTES = 40 * 1024 * 1024;
const MAX_SHEET_ENTRIES = 2000;

/**
 * Zip-bomb guard (security review W4-8): an .xlsx is a ZIP, and a few hundred KB can unpack to
 * gigabytes, which the spreadsheet reader would hold in memory. Every entry is inflated here with
 * a hard output cap before the reader sees the file; the sizes the archive claims are not trusted.
 */
export function assertSpreadsheetUnpacksSafely(buf: Buffer): void {
  const tooBig = () => ApiError.badRequest("The spreadsheet is too large or damaged. Save it again as .xlsx or .csv (max 1,000 rows).", "IMPORT_TOO_LARGE");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw ApiError.badRequest("Could not read the spreadsheet. Save it as .xlsx (Excel Workbook) or .csv and try again.", "IMPORT_BAD_FILE");
  const entries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entries === 0xffff || cdOffset === 0xffffffff || entries > MAX_SHEET_ENTRIES) throw tooBig(); // ZIP64 or absurd entry counts
  let budget = MAX_SHEET_UNPACKED_BYTES;
  let p = cdOffset;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw tooBig();
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const local = buf.readUInt32LE(p + 42);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw tooBig();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, Math.min(buf.length, start + compressed));
    let size: number;
    if (method === 0) size = data.length;
    else if (method === 8) {
      try {
        size = inflateRawSync(data, { maxOutputLength: budget + 1 }).length;
      } catch {
        throw tooBig();
      }
    } else throw tooBig();
    budget -= size;
    if (budget < 0) throw tooBig();
  }
}

/** First worksheet of an .xlsx file → rows. Legacy binary .xls is not supported (ask for .xlsx/.csv). */
export async function parseSpreadsheet(buffer: Buffer): Promise<RawRow[]> {
  assertSpreadsheetUnpacksSafely(buffer);
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw ApiError.badRequest("Could not read the spreadsheet. Save it as .xlsx (Excel Workbook) or .csv and try again.", "IMPORT_BAD_FILE");
  }
  const sheet = book.worksheets[0];
  if (!sheet) return [];
  if (sheet.actualRowCount > MAX_IMPORT_ROWS + 1) {
    throw ApiError.badRequest(`Too many rows (${sheet.actualRowCount - 1}). Import at most ${MAX_IMPORT_ROWS} rows at a time.`, "IMPORT_TOO_LARGE");
  }
  const matrix: string[][] = [];
  const width = Math.min(sheet.columnCount, MAX_SHEET_COLUMNS);
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c)));
    matrix[rowNumber - 1] = cells;
  });
  for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
  // The header row must be the first non-empty row.
  while (matrix.length && matrix[0].every((c) => c.trim() === "")) matrix.shift();
  return rowsFromMatrix(matrix);
}


/** .xlsx files are ZIP archives ("PK\x03\x04"); legacy .xls files are OLE2 compound documents. */
function fileKind(buf: Buffer): "xlsx" | "xls" | "text" {
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "xlsx";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "xls";
  return "text";
}

/** Accepts an uploaded file (CSV / XLSX) or raw CSV text. */
export async function parseImportInput(input: { file?: { buffer: Buffer; originalname: string; mimetype: string }; csv?: string }): Promise<RawRow[]> {
  let rows: RawRow[];
  if (input.file) {
    // Decide by the file's own bytes (browsers on Windows label .csv as application/vnd.ms-excel).
    const kind = fileKind(input.file.buffer);
    if (kind === "xls") {
      throw ApiError.badRequest("Old Excel (.xls) files are not supported. Save the file as .xlsx or .csv and try again.", "IMPORT_BAD_FILE");
    }
    if (kind === "xlsx") {
      if (input.file.buffer.length > MAX_SHEET_BYTES) throw ApiError.badRequest("The spreadsheet is too large (max 10 MB).", "IMPORT_TOO_LARGE");
      rows = await parseSpreadsheet(input.file.buffer);
    } else {
      rows = parseCSV(input.file.buffer.toString("utf8"));
    }
  } else if (input.csv && input.csv.trim()) {
    rows = parseCSV(input.csv);
  } else {
    throw ApiError.badRequest('Provide a CSV/XLSX file (multipart field "file") or CSV text in "csv"', "IMPORT_NO_DATA");
  }
  if (rows.length === 0) throw ApiError.badRequest("The file has no data rows", "IMPORT_EMPTY");
  if (rows.length > MAX_IMPORT_ROWS) {
    throw ApiError.badRequest(`Too many rows (${rows.length}). Import at most ${MAX_IMPORT_ROWS} rows at a time.`, "IMPORT_TOO_LARGE");
  }
  return rows;
}

// ── Field helpers ────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseGender(v?: string): UserGender | null {
  const s = (v || "").trim().toUpperCase();
  if (["M", "MALE", "BOY"].includes(s)) return "MALE";
  if (["F", "FEMALE", "GIRL"].includes(s)) return "FEMALE";
  if (s === "OTHER") return "OTHER";
  return null;
}

function parseRelation(v?: string): ParentRelation {
  const s = (v || "").trim().toUpperCase();
  return (["FATHER", "MOTHER", "GUARDIAN", "SIBLING", "OTHER"] as ParentRelation[]).includes(s as ParentRelation) ? (s as ParentRelation) : "GUARDIAN";
}

/** Accepts YYYY-MM-DD, DD/MM/YYYY and DD-MM-YYYY (the common formats in Pakistan). */
export function parseDate(v?: string): Date | null | "invalid" {
  const s = (v || "").trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return "invalid";
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date : "invalid";
}

function validPhone(v?: string): string | null {
  if (!v) return null;
  const p = normalizePhone(v);
  return p.replace(/\D/g, "").length >= 10 ? p : null;
}

function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/);
  return { firstName: parts[0] || full.trim(), lastName: parts.slice(1).join(" ") };
}

class RowError extends Error {
  constructor(public field: string, message: string) {
    super(message);
  }
}

function describeDbError(err: unknown): { field: string; message: string } {
  if (err instanceof RowError) return { field: err.field, message: err.message };
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const target = ([] as string[]).concat((err.meta?.target as string[] | string) ?? []).join(", ");
    return { field: target || "row", message: `Already exists (${target || "duplicate"})` };
  }
  return { field: "row", message: "Could not save this row" };
}

async function loadTenant(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, code: true, maxStudents: true, maxTeachers: true } });
  if (!tenant) throw ApiError.notFound("School not found", "TENANT_NOT_FOUND");
  return tenant;
}

/** One call per new account. A default password is hashed once for the whole file. */
async function credentialMaker(defaultPassword?: string): Promise<() => ReturnType<typeof initialCredentials>> {
  if (defaultPassword) {
    if (defaultPassword.length < 8) throw ApiError.badRequest("Default password must be at least 8 characters", "WEAK_PASSWORD");
    // A shared default password is temporary: each user must replace it at first sign-in.
    const fields = { passwordHash: await hashPassword(defaultPassword), passwordSetupRequired: false, mustChangePassword: true };
    return async () => ({ fields, temporaryPassword: null });
  }
  return () => initialCredentials(undefined, true);
}

const withPassword = (key: "temporaryPassword" | "parentPassword", value: string | null) => (value ? { [key]: value } : {});

function emptyResult(total: number): ImportResult {
  return { success: true, totalRows: total, imported: 0, failed: 0, errors: [], warnings: [], created: [] };
}

function finish(result: ImportResult): ImportResult {
  result.failed = result.totalRows - result.imported;
  result.success = result.imported > 0 || result.totalRows === 0;
  return result;
}

// ── Students (+ parents) ─────────────────────────

export async function importStudents(tenantId: string, rows: RawRow[], defaultPassword?: string, createdBy?: string): Promise<ImportResult> {
  const result = emptyResult(rows.length);
  const tenant = await loadTenant(tenantId);
  const newCreds = await credentialMaker(defaultPassword);
  const newParentCreds = await credentialMaker(undefined);

  const [classes, sections, currentCount] = await Promise.all([
    prisma.class.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, grade: true } }),
    prisma.section.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, classId: true } }),
    prisma.student.count({ where: { tenantId, status: "ACTIVE" } }),
  ]);
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const findClass = (n: string) => classes.find((c) => norm(c.name) === norm(n) || norm(c.grade) === norm(n) || norm(`class${c.grade}`) === norm(n));
  let capacityLeft = tenant.maxStudents - currentCount;
  const seenRolls = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 2; // header is row 1
    const errors: ImportRowError[] = [];
    const need = (field: string, label: string) => {
      if (!r[field]) errors.push({ row: rowNo, field, message: `${label} is required` });
    };
    need("firstName", "First name");
    // Roll number is optional, as on the "Add student" form: an empty one becomes the ID's number.
    need("className", "Class");
    need("sectionName", "Section");

    let { firstName, lastName } = { firstName: r.firstName || "", lastName: r.lastName || "" };
    if (firstName && !lastName && firstName.includes(" ")) ({ firstName, lastName } = splitName(firstName));

    const cls = r.className ? findClass(r.className) : undefined;
    if (r.className && !cls) errors.push({ row: rowNo, field: "className", message: `Class "${r.className}" does not exist` });
    const section = cls && r.sectionName ? sections.find((s) => s.classId === cls.id && norm(s.name) === norm(r.sectionName)) : undefined;
    if (cls && r.sectionName && !section) errors.push({ row: rowNo, field: "sectionName", message: `Section "${r.sectionName}" does not exist in ${cls.name}` });

    if (r.email && !EMAIL_RE.test(r.email)) errors.push({ row: rowNo, field: "email", message: "Invalid email" });
    const dob = parseDate(r.dateOfBirth);
    if (dob === "invalid") errors.push({ row: rowNo, field: "dateOfBirth", message: "Invalid date (use YYYY-MM-DD or DD/MM/YYYY)" });
    const guardianPhone = validPhone(r.guardianPhone);
    if (r.guardianPhone && !guardianPhone) errors.push({ row: rowNo, field: "guardianPhone", message: "Invalid phone number" });
    if (!r.guardianPhone) errors.push({ row: rowNo, field: "guardianPhone", message: "Parent/guardian phone is required (the parent account signs in with it)" });
    if (r.guardianEmail && !EMAIL_RE.test(r.guardianEmail)) errors.push({ row: rowNo, field: "guardianEmail", message: "Invalid email" });
    if (r.rollNumber && seenRolls.has(r.rollNumber)) errors.push({ row: rowNo, field: "rollNumber", message: "Duplicate roll number in this file" });
    if (errors.length === 0 && capacityLeft <= 0) errors.push({ row: rowNo, field: "row", message: `Student limit of the school's plan reached (${tenant.maxStudents})` });

    if (errors.length > 0) {
      result.errors.push(...errors);
      continue;
    }
    if (r.rollNumber) seenRolls.add(r.rollNumber);
    const studentPhone = validPhone(r.phone) ?? guardianPhone!;
    const guardianName = r.guardianName || `Guardian of ${firstName}`;

    try {
      const creds = await newCreds();
      const created = await prisma.$transaction(async (tx) => {
        if (r.rollNumber && (await tx.student.findFirst({ where: { tenantId, rollNumber: r.rollNumber }, select: { userId: true } }))) {
          throw new RowError("rollNumber", `Roll number ${r.rollNumber} already exists`);
        }
        const uniqueId = await generateUniqueId(tx, { role: "STUDENT", tenantId, schoolCode: tenant.code });
        const user = await tx.user.create({
          data: {
            uniqueId,
            tenantId,
            role: "STUDENT",
            firstName,
            lastName,
            email: r.email ? r.email.toLowerCase() : null,
            phone: studentPhone,
            gender: parseGender(r.gender),
            dateOfBirth: dob as Date | null,
            address: r.address || null,
            city: r.city || null,
            ...protectCnic(r.cnic),
            ...creds.fields,
            createdBy: createdBy ?? null,
          },
        });
        const admissionDate = parseDate(r.admissionDate);
        await tx.student.create({
          data: {
            userId: user.id,
            tenantId,
            rollNumber: r.rollNumber || uniqueId.split("-")[2],
            admissionNumber: r.admissionNumber || null,
            classId: cls!.id,
            sectionId: section!.id,
            bloodGroup: r.bloodGroup || null,
            medicalNotes: r.medicalNotes || null,
            ...(admissionDate && admissionDate !== "invalid" ? { admissionDate } : {}),
          },
        });

        // Parent: reuse the sibling's parent (same phone) or create PRT-<same number>.
        let parent = await tx.user.findFirst({ where: { tenantId, role: "PARENT", phone: guardianPhone!, isDeleted: false }, select: { id: true, uniqueId: true } });
        let linkedExisting = false;
        let parentPassword: string | null = null;
        if (parent) linkedExisting = true;
        else {
          const g = splitName(guardianName);
          const parentCreds = await newParentCreds();
          parentPassword = parentCreds.temporaryPassword;
          parent = await tx.user.create({
            data: {
              uniqueId: parentIdFromStudentId(uniqueId),
              tenantId,
              role: "PARENT",
              firstName: g.firstName,
              lastName: g.lastName,
              email: r.guardianEmail ? r.guardianEmail.toLowerCase() : null,
              phone: guardianPhone!,
              ...protectCnic(r.guardianCnic),
              ...parentCreds.fields,
              createdBy: createdBy ?? null,
            },
            select: { id: true, uniqueId: true },
          });
          await tx.parent.create({ data: { userId: parent.id, tenantId, emergencyContact: guardianPhone } });
        }
        await tx.studentParent.create({
          data: { tenantId, studentId: user.id, parentId: parent.id, relation: parseRelation(r.guardianRelation || r.relation), isPrimary: true },
        });
        return { uniqueId, parentId: parent.uniqueId, linkedExisting, parentPassword };
      });
      capacityLeft--;
      result.imported++;
      result.created.push({ row: rowNo, uniqueId: created.uniqueId, name: `${firstName} ${lastName}`.trim(), parentId: created.parentId, ...withPassword("temporaryPassword", creds.temporaryPassword), ...withPassword("parentPassword", created.parentPassword) });
      if (created.linkedExisting) result.warnings.push({ row: rowNo, message: `Linked to existing parent ${created.parentId} (same phone number)` });
    } catch (err) {
      result.errors.push({ row: rowNo, ...describeDbError(err) });
    }
  }
  return finish(result);
}

// ── Teachers ─────────────────────────────────────

export async function importTeachers(tenantId: string, rows: RawRow[], defaultPassword?: string, createdBy?: string): Promise<ImportResult> {
  const result = emptyResult(rows.length);
  const tenant = await loadTenant(tenantId);
  const newCreds = await credentialMaker(defaultPassword);
  let capacityLeft = tenant.maxTeachers - (await prisma.teacher.count({ where: { tenantId, status: "ACTIVE" } }));
  const seenPhones = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 2;
    const errors: ImportRowError[] = [];
    let { firstName, lastName } = { firstName: r.firstName || "", lastName: r.lastName || "" };
    if (firstName && !lastName && firstName.includes(" ")) ({ firstName, lastName } = splitName(firstName));
    if (!firstName) errors.push({ row: rowNo, field: "firstName", message: "First name is required" });
    const phone = validPhone(r.phone);
    if (!phone) errors.push({ row: rowNo, field: "phone", message: r.phone ? "Invalid phone number" : "Phone is required" });
    if (phone && seenPhones.has(phone)) errors.push({ row: rowNo, field: "phone", message: "Duplicate phone in this file" });
    if (r.email && !EMAIL_RE.test(r.email)) errors.push({ row: rowNo, field: "email", message: "Invalid email" });
    const dob = parseDate(r.dateOfBirth);
    if (dob === "invalid") errors.push({ row: rowNo, field: "dateOfBirth", message: "Invalid date" });
    const joining = parseDate(r.joiningDate);
    if (joining === "invalid") errors.push({ row: rowNo, field: "joiningDate", message: "Invalid date" });
    const experience = r.experience ? Number(r.experience) : null;
    if (experience !== null && (!Number.isFinite(experience) || experience < 0 || experience > 70)) errors.push({ row: rowNo, field: "experience", message: "Experience must be a number of years" });
    if (errors.length === 0 && capacityLeft <= 0) errors.push({ row: rowNo, field: "row", message: `Teacher limit of the school's plan reached (${tenant.maxTeachers})` });
    if (errors.length > 0) {
      result.errors.push(...errors);
      continue;
    }
    seenPhones.add(phone!);

    try {
      const creds = await newCreds();
      const uniqueId = await prisma.$transaction(async (tx) => {
        if (r.email && (await tx.user.findFirst({ where: { tenantId, email: r.email.toLowerCase() }, select: { id: true } }))) {
          throw new RowError("email", "Email already exists in this school");
        }
        if (await tx.user.findFirst({ where: { tenantId, role: "TEACHER", phone: phone!, isDeleted: false }, select: { id: true } })) {
          throw new RowError("phone", "A teacher with this phone already exists");
        }
        const id = await generateUniqueId(tx, { role: "TEACHER", tenantId, schoolCode: tenant.code });
        const user = await tx.user.create({
          data: {
            uniqueId: id,
            tenantId,
            role: "TEACHER",
            firstName,
            lastName,
            email: r.email ? r.email.toLowerCase() : null,
            phone: phone!,
            gender: parseGender(r.gender),
            dateOfBirth: dob as Date | null,
            address: r.address || null,
            city: r.city || null,
            ...protectCnic(r.cnic),
            ...creds.fields,
            createdBy: createdBy ?? null,
          },
        });
        await tx.teacher.create({
          data: {
            userId: user.id,
            tenantId,
            employeeId: r.employeeId || null,
            qualifications: r.qualifications || null,
            specialization: r.specialization || null,
            experience: experience === null ? null : Math.round(experience),
            joiningDate: joining as Date | null,
            bio: r.bio || null,
          },
        });
        return id;
      });
      capacityLeft--;
      result.imported++;
      result.created.push({ row: rowNo, uniqueId, name: `${firstName} ${lastName}`.trim(), ...withPassword("temporaryPassword", creds.temporaryPassword) });
    } catch (err) {
      result.errors.push({ row: rowNo, ...describeDbError(err) });
    }
  }
  return finish(result);
}

// ── Parents (link additional guardians to existing students) ──

export async function importParents(tenantId: string, rows: RawRow[], defaultPassword?: string, createdBy?: string): Promise<ImportResult> {
  const result = emptyResult(rows.length);
  const tenant = await loadTenant(tenantId);
  const newCreds = await credentialMaker(defaultPassword);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 2;
    const errors: ImportRowError[] = [];
    let { firstName, lastName } = { firstName: r.firstName || r.guardianName || "", lastName: r.lastName || "" };
    if (firstName && !lastName && firstName.includes(" ")) ({ firstName, lastName } = splitName(firstName));
    if (!firstName) errors.push({ row: rowNo, field: "firstName", message: "Name is required" });
    const phone = validPhone(r.phone || r.guardianPhone);
    if (!phone) errors.push({ row: rowNo, field: "phone", message: "A valid phone is required" });
    if (!r.studentId && !r.studentRollNumber) errors.push({ row: rowNo, field: "studentId", message: "studentId (e.g. STD-LHR001-0001) or studentRollNumber is required" });
    if (r.email && !EMAIL_RE.test(r.email)) errors.push({ row: rowNo, field: "email", message: "Invalid email" });
    if (errors.length > 0) {
      result.errors.push(...errors);
      continue;
    }

    try {
      const out = await prisma.$transaction(async (tx) => {
        const student = await tx.student.findFirst({
          where: { tenantId, ...(r.studentId ? { user: { uniqueId: r.studentId.trim().toUpperCase() } } : { rollNumber: r.studentRollNumber }) },
          select: { userId: true, user: { select: { uniqueId: true } } },
        });
        if (!student) throw new RowError("studentId", "Student not found in this school");

        let parent = await tx.user.findFirst({ where: { tenantId, role: "PARENT", phone: phone!, isDeleted: false }, select: { id: true, uniqueId: true } });
        let existing = !!parent;
        let temporaryPassword: string | null = null;
        if (!parent) {
          // Parent ID rule: PRT + the child's number. If that ID is taken (second guardian), allocate the next free number.
          let uniqueId = parentIdFromStudentId(student.user.uniqueId);
          if (await tx.user.findUnique({ where: { uniqueId }, select: { id: true } })) {
            uniqueId = await generateUniqueId(tx, { role: "PARENT", tenantId, schoolCode: tenant.code });
          }
          const creds = await newCreds();
          temporaryPassword = creds.temporaryPassword;
          parent = await tx.user.create({
            data: { uniqueId, tenantId, role: "PARENT", firstName, lastName, email: r.email ? r.email.toLowerCase() : null, phone: phone!, gender: parseGender(r.gender), ...protectCnic(r.cnic), ...creds.fields, createdBy: createdBy ?? null },
            select: { id: true, uniqueId: true },
          });
          await tx.parent.create({ data: { userId: parent.id, tenantId, occupation: r.occupation || null, emergencyContact: r.emergencyContact || null } });
          existing = false;
        }
        const link = await tx.studentParent.findUnique({ where: { studentId_parentId: { studentId: student.userId, parentId: parent.id } } });
        if (link) throw new RowError("studentId", "This parent is already linked to the student");
        const hasPrimary = await tx.studentParent.count({ where: { studentId: student.userId, isPrimary: true } });
        await tx.studentParent.create({ data: { tenantId, studentId: student.userId, parentId: parent.id, relation: parseRelation(r.relation || r.guardianRelation), isPrimary: hasPrimary === 0 } });
        return { uniqueId: parent.uniqueId, existing, temporaryPassword };
      });
      result.imported++;
      result.created.push({ row: rowNo, uniqueId: out.uniqueId, name: `${firstName} ${lastName}`.trim(), ...withPassword("temporaryPassword", out.temporaryPassword) });
      if (out.existing) result.warnings.push({ row: rowNo, message: `Existing parent ${out.uniqueId} linked to the student` });
    } catch (err) {
      result.errors.push({ row: rowNo, ...describeDbError(err) });
    }
  }
  return finish(result);
}

// ── Templates & reports ──────────────────────────

export const IMPORT_TEMPLATES: Record<ImportEntity, { headers: string[]; sample: string[] }> = {
  students: {
    headers: ["firstName", "lastName", "rollNumber", "className", "sectionName", "gender", "dateOfBirth", "phone", "email", "guardianName", "guardianPhone", "guardianRelation", "guardianEmail", "address", "city", "bloodGroup"],
    sample: ["Ali", "Raza", "101", "Class 5", "A", "MALE", "2014-03-15", "", "", "Imran Raza", "03001234567", "FATHER", "", "House 12, Model Town", "Lahore", "B+"],
  },
  teachers: {
    headers: ["firstName", "lastName", "phone", "email", "gender", "qualifications", "specialization", "experience", "joiningDate", "cnic", "city"],
    sample: ["Ayesha", "Khan", "03211234567", "ayesha@example.com", "FEMALE", "M.Sc Mathematics", "Mathematics", "6", "2022-08-01", "", "Lahore"],
  },
  parents: {
    headers: ["firstName", "lastName", "phone", "email", "relation", "occupation", "studentId"],
    sample: ["Sana", "Raza", "03331234567", "", "MOTHER", "Doctor", "STD-LHR001-0001"],
  },
};

export function templateCSV(entity: ImportEntity): string {
  const t = IMPORT_TEMPLATES[entity];
  return "\uFEFF" + [t.headers.join(","), t.sample.map((v) => (v.includes(",") ? `"${v}"` : v)).join(",")].join("\r\n");
}

export function generateErrorReport(result: ImportResult): string {
  const lines = ["Bulk Import Report", "==================", "", `Total rows: ${result.totalRows}`, `Imported: ${result.imported}`, `Failed: ${result.failed}`];
  if (result.errors.length) lines.push("", "Errors:", ...result.errors.map((e) => `Row ${e.row} [${e.field}]: ${e.message}`));
  if (result.warnings.length) lines.push("", "Warnings:", ...result.warnings.map((w) => `Row ${w.row}: ${w.message}`));
  return lines.join("\n");
}

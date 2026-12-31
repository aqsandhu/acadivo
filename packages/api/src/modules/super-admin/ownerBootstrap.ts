/**
 * @file src/modules/super-admin/ownerBootstrap.ts
 * @description Create the platform owner (first super admin, normally SA-0001) on a fresh
 * database — once. Used by the command line tool (scripts/bootstrap-owner.ts) and, on hosts
 * without a shell, by the API itself at start-up (ensureOwnerFromEnv).
 *
 * It never deletes anything and does nothing when an owner already exists. The owner can also be
 * given a login name of their choice (OWNER_LOGIN_NAME, see ensureOwnerLoginNameFromEnv).
 */
import { randomBytes } from "crypto";
import { prisma } from "../../lib/prisma";
import { generateUniqueId, isLoginName } from "../../utils/idGenerator";
import { hashPassword } from "../../utils/password";
import { normalizePkPhone } from "../auth/identity.utils";
import { NO_PASSWORD } from "../auth/auth.service";
import { PLATFORM_TENANT_CODE } from "./platform.constants";
import { ensureDefaultPlans } from "./subscriptions.service";

type Db = typeof prisma;

export interface BootstrapOwnerOptions {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  city?: string;
  /** true → a random temporary password (returned once, mustChangePassword); false → SMS first login. */
  tempPassword?: boolean;
  /**
   * A one-time temporary password chosen by the caller's environment (OWNER_INITIAL_PASSWORD on a
   * host without a shell, where the generated value is read on the host's own settings page).
   * At least 20 characters; never returned or printed; mustChangePassword like --temp-password.
   */
  initialPassword?: string;
  dryRun?: boolean;
}

export type BootstrapOwnerResult =
  | { status: "created" | "dry-run"; uniqueId: string; userId: string | null; tenantId: string | null; tenantCreated: boolean; mode: OwnerBootstrapMode; temporaryPassword: string | null; phone: string }
  | { status: "exists"; uniqueId: string; userId: string; sameOwner: boolean };

export type OwnerBootstrapMode = "SMS_FIRST_LOGIN" | "TEMP_PASSWORD" | "INITIAL_PASSWORD";

export type BootstrapErrorCode = "NAME" | "PHONE" | "EMAIL" | "INITIAL_PASSWORD" | "TENANT_DELETED" | "EMAIL_TAKEN" | "RACE";

export class BootstrapError extends Error {
  constructor(message: string, readonly code: BootstrapErrorCode = "NAME") {
    super(message);
  }
}

/** OWNER_INITIAL_PASSWORD must be long enough that guessing it is hopeless (a generated 256-bit value is 44 characters). */
export const MIN_INITIAL_PASSWORD_LENGTH = 20;
const MAX_INITIAL_PASSWORD_LENGTH = 128; // the login route's limit

/** 20 characters from an unambiguous alphabet, always with upper, lower and digit (≈ 115 bits). */
export function generateTemporaryPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digit = "23456789";
  const all = upper + lower + digit;
  for (;;) {
    const bytes = randomBytes(40);
    let out = "";
    for (const b of bytes) {
      if (b >= 256 - (256 % all.length)) continue; // no modulo bias
      out += all[b % all.length];
      if (out.length === 20) break;
    }
    if (out.length === 20 && /[A-Z]/.test(out) && /[a-z]/.test(out) && /[0-9]/.test(out)) {
      return `${out.slice(0, 5)}-${out.slice(5, 10)}-${out.slice(10, 15)}-${out.slice(15)}`;
    }
  }
}

const NAME_RE = /^[\p{L}][\p{L} .'-]{0,49}$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function bootstrapOwner(db: Db, o: BootstrapOwnerOptions): Promise<BootstrapOwnerResult> {
  const firstName = (o.firstName ?? "").trim();
  const lastName = (o.lastName ?? "").trim();
  if (!NAME_RE.test(firstName) || !NAME_RE.test(lastName)) throw new BootstrapError("--first-name and --last-name are required (letters, up to 50 characters).", "NAME");
  const phone = normalizePkPhone(o.phone);
  if (!phone) throw new BootstrapError("--phone must be a Pakistani mobile number, e.g. 03001234567 or +923001234567 (the first-login and password-reset SMS go there).", "PHONE");
  const email = o.email ? o.email.trim().toLowerCase() : null;
  if (email && (!EMAIL_RE.test(email) || email.length > 120)) throw new BootstrapError("--email is not a valid email address.", "EMAIL");
  const initialPassword = o.initialPassword === undefined || o.initialPassword === "" ? null : o.initialPassword;
  if (initialPassword !== null && (initialPassword.length < MIN_INITIAL_PASSWORD_LENGTH || initialPassword.length > MAX_INITIAL_PASSWORD_LENGTH || initialPassword !== initialPassword.trim())) {
    throw new BootstrapError(`OWNER_INITIAL_PASSWORD must be ${MIN_INITIAL_PASSWORD_LENGTH} to ${MAX_INITIAL_PASSWORD_LENGTH} characters with no space at either end (use a generated random value).`, "INITIAL_PASSWORD");
  }
  const mode: OwnerBootstrapMode = initialPassword !== null ? "INITIAL_PASSWORD" : o.tempPassword ? "TEMP_PASSWORD" : "SMS_FIRST_LOGIN";

  const existing = await db.superAdminProfile.findFirst({
    where: { isOwner: true, user: { isDeleted: false } },
    select: { userId: true, user: { select: { uniqueId: true, phone: true, email: true } } },
  });
  if (existing) {
    const sameOwner = existing.user.phone === phone || (!!email && existing.user.email === email);
    return { status: "exists", uniqueId: existing.user.uniqueId, userId: existing.userId, sameOwner };
  }

  const tenant = await db.tenant.findFirst({ where: { code: PLATFORM_TENANT_CODE } });
  if (tenant?.isDeleted) throw new BootstrapError(`The ${PLATFORM_TENANT_CODE} tenant exists but is deleted. Restore it first.`, "TENANT_DELETED");
  if (o.dryRun) {
    return { status: "dry-run", uniqueId: "SA-0001 (or the next free SA number)", userId: null, tenantId: tenant?.id ?? null, tenantCreated: !tenant, mode, temporaryPassword: null, phone };
  }

  // An environment-supplied password is never handed back (nothing can print it by accident).
  const temporaryPassword = initialPassword === null && o.tempPassword ? generateTemporaryPassword() : null;
  const secret = initialPassword ?? temporaryPassword;
  const passwordHash = secret ? await hashPassword(secret) : NO_PASSWORD;

  const created = await db.$transaction(async (tx) => {
    // Serialise concurrent runs: only one transaction can hold this lock.
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('acadivo:bootstrap-owner'))`);
    const again = await tx.superAdminProfile.findFirst({ where: { isOwner: true, user: { isDeleted: false } }, select: { userId: true } });
    if (again) throw new BootstrapError("An owner was created by another run at the same time. Nothing changed.", "RACE");

    let platform = await tx.tenant.findFirst({ where: { code: PLATFORM_TENANT_CODE } });
    const tenantCreated = !platform;
    if (!platform) {
      platform = await tx.tenant.create({
        data: {
          name: "Acadivo Platform",
          code: PLATFORM_TENANT_CODE,
          type: "SCHOOL",
          city: o.city?.trim() || "Islamabad",
          address: "Head office",
          phone,
          email: email ?? "platform@acadivo.invalid",
          status: "ACTIVE",
          subscriptionPlan: "PREMIUM",
          maxTeachers: 0,
          maxStudents: 0,
        },
      });
    }
    if (email && (await tx.user.findFirst({ where: { tenantId: platform.id, email } }))) {
      throw new BootstrapError(`A platform account with the email ${email} already exists.`, "EMAIL_TAKEN");
    }
    const uniqueId = await generateUniqueId(tx, { role: "SUPER_ADMIN" });
    const user = await tx.user.create({
      data: {
        uniqueId,
        passwordHash,
        role: "SUPER_ADMIN",
        tenantId: platform.id,
        firstName,
        lastName,
        phone,
        email,
        isActive: true,
        isVerified: true,
        passwordSetupRequired: !secret,
        mustChangePassword: !!secret,
        passwordChangedAt: secret ? new Date() : null,
      },
    });
    await tx.superAdminProfile.create({ data: { userId: user.id, isOwner: true, permissions: [] } });
    if (tenantCreated) await tx.tenant.update({ where: { id: platform.id }, data: { createdBy: user.id } });
    await tx.auditLog.create({
      data: {
        tenantId: platform.id,
        userId: user.id,
        action: "CREATE",
        entityType: "SuperAdmin",
        entityId: user.id,
        newValues: { via: "BOOTSTRAP_OWNER", uniqueId, isOwner: true, mode, tenantCreated },
        severity: "CRITICAL",
        userAgent: "scripts/bootstrap-owner",
      },
    });
    return { user, platform, tenantCreated, uniqueId };
  });

  await ensureDefaultPlans().catch(() => undefined); // plans are also created lazily on first read

  return { status: "created", uniqueId: created.uniqueId, userId: created.user.id, tenantId: created.platform.id, tenantCreated: created.tenantCreated, mode, temporaryPassword, phone };
}

// ── From the environment, at API start (hosts without a shell) ──

export interface OwnerEnvLine {
  level: "info" | "warn" | "error";
  message: string;
}

/** What to tell the operator for each input problem — never repeats a name, phone number or email. */
const ENV_PROBLEM: Record<BootstrapErrorCode, string> = {
  NAME: "OWNER_FIRST_NAME and OWNER_LAST_NAME are required (letters, up to 50 characters each).",
  PHONE: "OWNER_PHONE is not a Pakistani mobile number (write it like 03XXXXXXXXX or +923XXXXXXXXX).",
  EMAIL: "OWNER_EMAIL is not a valid email address.",
  INITIAL_PASSWORD: `OWNER_INITIAL_PASSWORD must be ${MIN_INITIAL_PASSWORD_LENGTH} to ${MAX_INITIAL_PASSWORD_LENGTH} characters (use a generated random value).`,
  TENANT_DELETED: `the ${PLATFORM_TENANT_CODE} tenant exists but is deleted.`,
  EMAIL_TAKEN: "a platform account with OWNER_EMAIL already exists.",
  RACE: "another instance created the owner at the same moment.",
};

/**
 * Create the owner from OWNER_FIRST_NAME / OWNER_LAST_NAME / OWNER_PHONE (/ OWNER_EMAIL, OWNER_CITY)
 * with the one-time password in OWNER_INITIAL_PASSWORD. Runs only when BOTH OWNER_PHONE and
 * OWNER_INITIAL_PASSWORD are set; returns one log line (or null when not asked for). It never
 * throws and never puts personal data or the password in the line: a wrong value must not stop
 * the service.
 */
export async function ensureOwnerFromEnv(source: NodeJS.ProcessEnv = process.env, db: Db = prisma): Promise<OwnerEnvLine | null> {
  const phone = (source.OWNER_PHONE ?? "").trim();
  const initialPassword = source.OWNER_INITIAL_PASSWORD ?? "";
  if (!phone || !initialPassword) return null;
  try {
    const result = await bootstrapOwner(db, {
      firstName: source.OWNER_FIRST_NAME ?? "",
      lastName: source.OWNER_LAST_NAME ?? "",
      phone,
      email: (source.OWNER_EMAIL ?? "").trim() || null,
      city: source.OWNER_CITY,
      initialPassword,
    });
    if (result.status === "exists") {
      return { level: "info", message: `[owner] The owner account already exists (${result.uniqueId}). Nothing changed. OWNER_INITIAL_PASSWORD can be deleted from the environment.` };
    }
    return {
      level: "info",
      message: `[owner] Owner account created: ${result.uniqueId}. Sign in on the website with ${result.uniqueId} and the value of OWNER_INITIAL_PASSWORD; you will be asked to choose your own password at once. Then delete OWNER_INITIAL_PASSWORD from the environment.`,
    };
  } catch (err) {
    if (err instanceof BootstrapError) {
      if (err.code === "RACE") return { level: "info", message: `[owner] ${ENV_PROBLEM.RACE} Nothing to do.` };
      return { level: "error", message: `[owner] The owner account was NOT created: ${ENV_PROBLEM[err.code]} Correct the value and restart the service.` };
    }
    const kind = (err as { code?: string; name?: string })?.code ?? (err as Error)?.name ?? "error";
    return { level: "error", message: `[owner] The owner account could not be created (${kind}). It will be tried again at the next start.` };
  }
}

/**
 * Give the owner the login name in OWNER_LOGIN_NAME (e.g. AQSandhu) instead of the generated
 * SA-NNNN. The name IS the account's ID from then on: it is shown everywhere, signs in in any
 * letter case, and the old ID no longer signs in. Password, two-step verification, sessions and
 * history hang on the account itself and stay as they are.
 *
 * Runs at every API start and changes something only when the name differs; an empty value changes
 * nothing (the name stays). Like ensureOwnerFromEnv it never throws. The database refuses two IDs
 * that differ only in letter case (index User_uniqueId_lower_key).
 */
export async function ensureOwnerLoginNameFromEnv(source: NodeJS.ProcessEnv = process.env, db: Db = prisma): Promise<OwnerEnvLine | null> {
  const name = (source.OWNER_LOGIN_NAME ?? "").trim();
  if (!name) return null;
  const refused = (why: string): OwnerEnvLine => ({ level: "error", message: `[owner] The login name was NOT changed: ${why}` });
  if (!isLoginName(name)) return refused("OWNER_LOGIN_NAME must be 4 to 30 letters, digits or dots and start with a letter.");
  const TAKEN = "another account already uses OWNER_LOGIN_NAME.";
  try {
    return await db.$transaction(async (tx) => {
      // Two instances starting together (a deploy): one after the other, so the change is logged once.
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('acadivo:bootstrap-owner'))`);
      const owner = await tx.superAdminProfile.findFirst({
        where: { isOwner: true, user: { isDeleted: false } },
        select: { user: { select: { id: true, tenantId: true, uniqueId: true } } },
      });
      if (!owner) return refused("there is no owner account yet.");
      const { id, tenantId, uniqueId } = owner.user;
      if (uniqueId === name) return null;
      // Deleted accounts count too: an ID is never given to a second person.
      const taken = await tx.user.findFirst({ where: { id: { not: id }, uniqueId: { equals: name, mode: "insensitive" } }, select: { id: true } });
      if (taken) return refused(TAKEN);
      await tx.user.update({ where: { id }, data: { uniqueId: name } });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: id,
          action: "UPDATE",
          entityType: "SuperAdmin",
          entityId: id,
          oldValues: { uniqueId },
          newValues: { via: "OWNER_LOGIN_NAME", uniqueId: name },
          severity: "CRITICAL",
          userAgent: "api-start/owner-login-name",
        },
      });
      return { level: "info" as const, message: `[owner] The owner now signs in as ${name} (any letter case) instead of ${uniqueId}. The password is unchanged.` };
    });
  } catch (err) {
    const kind = (err as { code?: string; name?: string })?.code ?? (err as Error)?.name ?? "error";
    return refused(kind === "P2002" ? TAKEN : `${kind}. It will be tried again at the next start.`);
  }
}

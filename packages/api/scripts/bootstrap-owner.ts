/**
 * Create the platform owner on a fresh (production) database — once.
 *
 * Creates the internal SYSTEM tenant (if missing), the first super admin with the owner flag
 * (normally SA-0001, every permission) and the default plans. It never deletes anything and refuses
 * when an owner already exists, so running it again is safe.
 *
 *   # SMS first login (recommended once an SMS provider is connected):
 *   npm run bootstrap:owner -- --first-name Abdul --last-name Qadir --phone 03001234567 --email owner@acadivo.pk
 *   # → the owner opens the website → "First time here? Set your password" → SA-0001 → SMS code
 *
 *   # No SMS provider yet: a one-time temporary password, printed ONCE (must be changed at first sign-in):
 *   npm run bootstrap:owner -- --first-name Abdul --last-name Qadir --phone 03001234567 --temp-password
 *
 *   # Inside the API Docker image (compiled, no ts-node):
 *   docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml run --rm --no-deps api \
 *     node dist/scripts/bootstrap-owner.js --first-name Abdul --last-name Qadir --phone 03001234567 --temp-password
 *
 * Options (or the environment variable in brackets):
 *   --first-name (OWNER_FIRST_NAME)  --last-name (OWNER_LAST_NAME)  --phone (OWNER_PHONE, Pakistani mobile)
 *   --email (OWNER_EMAIL, optional)  --temp-password (OWNER_TEMP_PASSWORD=true)  --city (OWNER_CITY, default Islamabad)
 *   --dry-run                         check and print what would happen, change nothing
 *
 * Exit codes: 0 created (or the same owner already exists), 1 bad input / error, 2 refused (another owner exists).
 */
import "../src/config/env";
import { randomBytes } from "crypto";
import { prisma } from "../src/lib/prisma";
import { closeRedis } from "../src/config/redis";
import { generateUniqueId } from "../src/utils/idGenerator";
import { hashPassword } from "../src/utils/password";
import { normalizePkPhone } from "../src/modules/auth/identity.utils";
import { NO_PASSWORD } from "../src/modules/auth/auth.service";
import { PLATFORM_TENANT_CODE } from "../src/modules/super-admin/platform.constants";
import { ensureDefaultPlans } from "../src/modules/super-admin/subscriptions.service";

type Db = typeof prisma;

export interface BootstrapOwnerOptions {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  city?: string;
  /** true → a random temporary password (returned once, mustChangePassword); false → SMS first login. */
  tempPassword?: boolean;
  dryRun?: boolean;
}

export type BootstrapOwnerResult =
  | { status: "created" | "dry-run"; uniqueId: string; userId: string | null; tenantId: string | null; tenantCreated: boolean; mode: "SMS_FIRST_LOGIN" | "TEMP_PASSWORD"; temporaryPassword: string | null; phone: string }
  | { status: "exists"; uniqueId: string; userId: string; sameOwner: boolean };

export class BootstrapError extends Error {}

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
  if (!NAME_RE.test(firstName) || !NAME_RE.test(lastName)) throw new BootstrapError("--first-name and --last-name are required (letters, up to 50 characters).");
  const phone = normalizePkPhone(o.phone);
  if (!phone) throw new BootstrapError("--phone must be a Pakistani mobile number, e.g. 03001234567 or +923001234567 (the first-login and password-reset SMS go there).");
  const email = o.email ? o.email.trim().toLowerCase() : null;
  if (email && (!EMAIL_RE.test(email) || email.length > 120)) throw new BootstrapError("--email is not a valid email address.");
  const mode = o.tempPassword ? "TEMP_PASSWORD" : "SMS_FIRST_LOGIN";

  const existing = await db.superAdminProfile.findFirst({
    where: { isOwner: true, user: { isDeleted: false } },
    select: { userId: true, user: { select: { uniqueId: true, phone: true, email: true } } },
  });
  if (existing) {
    const sameOwner = existing.user.phone === phone || (!!email && existing.user.email === email);
    return { status: "exists", uniqueId: existing.user.uniqueId, userId: existing.userId, sameOwner };
  }

  const tenant = await db.tenant.findFirst({ where: { code: PLATFORM_TENANT_CODE } });
  if (tenant?.isDeleted) throw new BootstrapError(`The ${PLATFORM_TENANT_CODE} tenant exists but is deleted. Restore it first.`);
  if (o.dryRun) {
    return { status: "dry-run", uniqueId: "SA-0001 (or the next free SA number)", userId: null, tenantId: tenant?.id ?? null, tenantCreated: !tenant, mode, temporaryPassword: null, phone };
  }

  const temporaryPassword = o.tempPassword ? generateTemporaryPassword() : null;
  const passwordHash = temporaryPassword ? await hashPassword(temporaryPassword) : NO_PASSWORD;

  const created = await db.$transaction(async (tx) => {
    // Serialise concurrent runs: only one transaction can hold this lock.
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('acadivo:bootstrap-owner'))`);
    const again = await tx.superAdminProfile.findFirst({ where: { isOwner: true, user: { isDeleted: false } }, select: { userId: true } });
    if (again) throw new BootstrapError("An owner was created by another run at the same time. Nothing changed.");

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
      throw new BootstrapError(`A platform account with the email ${email} already exists.`);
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
        passwordSetupRequired: !temporaryPassword,
        mustChangePassword: !!temporaryPassword,
        passwordChangedAt: temporaryPassword ? new Date() : null,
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

// ── CLI ──────────────────────────────────────────

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): BootstrapOwnerOptions & { help: boolean } {
  const get = (name: string): string | undefined => {
    const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
    if (i < 0) return undefined;
    const a = argv[i];
    if (a.includes("=")) return a.slice(a.indexOf("=") + 1);
    const next = argv[i + 1];
    return next && !next.startsWith("--") ? next : "";
  };
  const has = (name: string) => argv.some((a) => a === `--${name}`);
  const truthy = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";
  return {
    help: has("help") || has("h"),
    firstName: get("first-name") ?? env.OWNER_FIRST_NAME ?? "",
    lastName: get("last-name") ?? env.OWNER_LAST_NAME ?? "",
    phone: get("phone") ?? env.OWNER_PHONE ?? "",
    email: get("email") ?? env.OWNER_EMAIL ?? null,
    city: get("city") ?? env.OWNER_CITY,
    tempPassword: has("temp-password") || truthy(env.OWNER_TEMP_PASSWORD),
    dryRun: has("dry-run"),
  };
}

function usage(): string {
  return [
    "Create the Acadivo platform owner (super admin SA-0001) on a fresh database.",
    "",
    "  bootstrap-owner --first-name <name> --last-name <name> --phone <03xxxxxxxxx> [--email <email>] [--temp-password] [--city <city>] [--dry-run]",
    "",
    "  without --temp-password  the owner sets a password through the website's first-login SMS code",
    "  --temp-password          print a one-time temporary password (must be changed at first sign-in)",
  ].join("\n");
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return 0;
  }
  // On a production server the mock SMS provider masks codes in the logs: an SMS first login could
  // never be finished, leaving an owner nobody can sign in as. Refuse before creating anything.
  if (!opts.tempPassword && !opts.dryRun && process.env.NODE_ENV === "production" && (process.env.SMS_PROVIDER || "mock").toLowerCase() === "mock") {
    console.error("✖ SMS_PROVIDER is mock on this production server, so the first-login SMS code would never arrive.\n  Connect an SMS provider first, or run this with --temp-password.");
    return 1;
  }
  let result: BootstrapOwnerResult;
  try {
    result = await bootstrapOwner(prisma, opts);
  } catch (err) {
    if (err instanceof BootstrapError) {
      console.error(`✖ ${err.message}\n\n${usage()}`);
      return 1;
    }
    throw err;
  }
  if (result.status === "exists") {
    if (result.sameOwner) {
      console.log(`✔ The owner account already exists (${result.uniqueId}). Nothing changed.`);
      return 0;
    }
    console.error(`✖ Refused: an owner account already exists (${result.uniqueId}). Add more super admins in the website: Super admin → Super admin team.`);
    return 2;
  }
  if (result.status === "dry-run") {
    console.log(`Dry run — nothing changed. Would create ${result.uniqueId} (${result.mode === "TEMP_PASSWORD" ? "temporary password" : "SMS first login"}) for ${result.phone}${result.tenantCreated ? " and the SYSTEM tenant" : ""}.`);
    return 0;
  }

  console.log(`✔ Owner account created: ${result.uniqueId}${result.tenantCreated ? " (SYSTEM tenant created)" : ""}`);
  if (result.temporaryPassword) {
    console.log("");
    console.log("  Temporary password (shown ONCE — it is not stored anywhere in clear text):");
    console.log("");
    console.log(`      ${result.temporaryPassword}`);
    console.log("");
    console.log(`  Sign in on the website with ${result.uniqueId} and this password: you will be asked to choose your own`);
    console.log("  password at once (the temporary one never opens a session). Then turn on Profile → Two-step verification.");
  } else {
    console.log(`  Next: open the website → "First time here? Set your password" → ${result.uniqueId} → the SMS code sent to ${result.phone}.`);
    console.log("  Then turn on Profile → Two-step verification.");
  }
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error("✖ bootstrap-owner failed:", err?.message ?? err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      await closeRedis().catch(() => undefined);
    });
}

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
 *   OWNER_INITIAL_PASSWORD            (environment only, never a flag) use this value as the one-time temporary
 *                                     password instead of printing a generated one: 20+ characters, never printed,
 *                                     must be changed at first sign-in. For hosts without a shell the API does the
 *                                     same at start-up when OWNER_PHONE and OWNER_INITIAL_PASSWORD are both set
 *                                     (src/modules/super-admin/ownerBootstrap.ts).
 *   --dry-run                         check and print what would happen, change nothing
 *
 * Exit codes: 0 created (or the same owner already exists), 1 bad input / error, 2 refused (another owner exists).
 */
import "../src/config/env";
import { prisma } from "../src/lib/prisma";
import { closeRedis } from "../src/config/redis";
import { bootstrapOwner, BootstrapError, type BootstrapOwnerOptions, type BootstrapOwnerResult } from "../src/modules/super-admin/ownerBootstrap";

export { bootstrapOwner, BootstrapError, ensureOwnerFromEnv, generateTemporaryPassword, MIN_INITIAL_PASSWORD_LENGTH } from "../src/modules/super-admin/ownerBootstrap";
export type { BootstrapOwnerOptions, BootstrapOwnerResult } from "../src/modules/super-admin/ownerBootstrap";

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
    // Environment only: a secret on the command line would show in the process list and shell history.
    initialPassword: env.OWNER_INITIAL_PASSWORD || undefined,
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
    "  OWNER_INITIAL_PASSWORD   (environment) use this 20+ character value as the one-time temporary password; it is never printed",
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
  if (!opts.tempPassword && !opts.initialPassword && !opts.dryRun && process.env.NODE_ENV === "production" && (process.env.SMS_PROVIDER || "mock").toLowerCase() === "mock") {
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
    console.log(`Dry run — nothing changed. Would create ${result.uniqueId} (${result.mode === "SMS_FIRST_LOGIN" ? "SMS first login" : "temporary password"}) for ${result.phone}${result.tenantCreated ? " and the SYSTEM tenant" : ""}.`);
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
  } else if (result.mode === "INITIAL_PASSWORD") {
    console.log(`  Sign in on the website with ${result.uniqueId} and the value of OWNER_INITIAL_PASSWORD (it is not printed here):`);
    console.log("  you will be asked to choose your own password at once. Then remove OWNER_INITIAL_PASSWORD from the environment");
    console.log("  and turn on Profile → Two-step verification.");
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

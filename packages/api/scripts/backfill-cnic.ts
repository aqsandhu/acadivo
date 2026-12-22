/**
 * One-off data fix: encrypt every CNIC / B-Form number that is still stored in clear text and
 * fill the keyed lookup hash (`cnicHash`) where it is missing.
 *
 *   npm run backfill:cnic -- --dry-run     # report only, change nothing
 *   npm run backfill:cnic                  # do it
 *   npm run backfill:cnic -- --tenant=<id> # one school only
 *
 * Safe to run any number of times (idempotent): rows that are already encrypted and hashed are
 * not touched, and a second run changes nothing. Soft-deleted users are included — their rows
 * still hold the number. Uses ENCRYPTION_KEY from the environment: run it with the SAME key the
 * API uses, and take a database backup first.
 */
import "../src/config/env";
import type { PrismaClient } from "@prisma/client";
import { encrypt, decrypt, isEncrypted } from "../src/utils/crypto";
import { cnicLookupHash, formatCnic, normalizeCnic } from "../src/modules/auth/identity.utils";

export interface BackfillResult {
  examined: number;
  /** Clear-text numbers that are now encrypted (and hashed). */
  encrypted: number;
  /** Already-encrypted rows that only lacked the lookup hash. */
  hashed: number;
  /** Clear-text values that are not a 13-digit number: encrypted as they are, no hash. */
  unparseable: number;
  /** Encrypted values that could not be decrypted with the current key (left untouched). */
  undecryptable: number;
  unchanged: number;
  dryRun: boolean;
}

export async function backfillCnic(
  db: PrismaClient,
  opts: { dryRun?: boolean; batchSize?: number; /** Limit the run to one school (staged roll-out). */ tenantId?: string; log?: (line: string) => void } = {}
): Promise<BackfillResult> {
  const dryRun = !!opts.dryRun;
  const take = Math.max(1, Math.min(1000, opts.batchSize ?? 200));
  const out: BackfillResult = { examined: 0, encrypted: 0, hashed: 0, unparseable: 0, undecryptable: 0, unchanged: 0, dryRun };
  let cursor: string | undefined;

  for (;;) {
    const rows = await db.user.findMany({
      where: {
        isDeleted: {}, // explicit (empty) filter = include soft-deleted accounts
        ...(opts.tenantId ? { tenantId: opts.tenantId } : {}),
        // keyset pagination: fixed rows drop out of the filter, so a cursor row may no longer match
        ...(cursor ? { id: { gt: cursor } } : {}),
        cnic: { not: null },
        OR: [{ NOT: { cnic: { startsWith: "enc:v1:" } } }, { cnicHash: null }],
      },
      select: { id: true, cnic: true, cnicHash: true },
      orderBy: { id: "asc" },
      take,
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;

    for (const row of rows) {
      out.examined++;
      const stored = row.cnic as string;
      const wasEncrypted = isEncrypted(stored);
      let plain: string;
      try {
        plain = wasEncrypted ? decrypt(stored) : stored;
      } catch {
        out.undecryptable++;
        continue;
      }
      const digits = normalizeCnic(plain);
      const data: { cnic?: string | null; cnicHash?: string | null } = {};
      if (!wasEncrypted) {
        if (plain.trim() === "") data.cnic = null;
        else data.cnic = encrypt(digits ? formatCnic(digits) : plain);
      }
      const hash = digits ? cnicLookupHash(digits) : null;
      if (hash && row.cnicHash !== hash) data.cnicHash = hash;

      if (Object.keys(data).length === 0) {
        out.unchanged++; // encrypted, not a 13-digit number: nothing more can be done
        continue;
      }
      if (!wasEncrypted) {
        if (digits) out.encrypted++;
        else out.unparseable++;
      } else out.hashed++;
      // Conditional on the value we read: a concurrent edit through the API wins.
      if (!dryRun) await db.user.updateMany({ where: { id: row.id, cnic: stored }, data });
    }
    opts.log?.(`… ${out.examined} examined`);
    if (rows.length < take) break;
  }
  return out;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const tenantArg = process.argv.find((a) => a.startsWith("--tenant="));
  const { prisma } = await import("../src/lib/prisma");
  try {
    const res = await backfillCnic(prisma, { dryRun, tenantId: tenantArg ? tenantArg.slice("--tenant=".length) : undefined, log: (l) => console.log(l) });
    console.log(JSON.stringify(res, null, 2));
    if (res.undecryptable > 0) {
      console.error(`${res.undecryptable} value(s) could not be decrypted with the current ENCRYPTION_KEY — check the key.`);
      process.exitCode = 2;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err?.message ?? err);
    process.exit(1);
  });
}

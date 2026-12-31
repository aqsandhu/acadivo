/**
 * Runs once per `jest` invocation: sync the Prisma schema into the test database and decide
 * whether this run resets data (full runs do; runs limited to chosen files do not — see
 * tests/jest.config.js).
 */
import { execSync } from "child_process";
import path from "path";
import { assertTestDatabase, TEST_DATABASE_URL, truncateAll } from "./db";

export default async function globalSetup(globalConfig: { nonFlagArgs?: string[]; testPathPattern?: string; testNamePattern?: string }): Promise<void> {
  assertTestDatabase();
  const apiRoot = path.resolve(__dirname, "../..");

  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: process.env.TEST_LOGS ? "inherit" : "pipe",
  });

  // `db push` knows schema.prisma only; this index lives in a migration (…_login_id_any_case).
  execSync("npx prisma db execute --stdin --schema prisma/schema.prisma", {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    input: 'CREATE UNIQUE INDEX IF NOT EXISTS "User_uniqueId_lower_key" ON "User" (lower("uniqueId"));',
    stdio: ["pipe", "pipe", "pipe"],
  });

  const filtered = (globalConfig.nonFlagArgs?.length ?? 0) > 0 || Boolean(globalConfig.testPathPattern) || Boolean(globalConfig.testNamePattern);
  const mode = (process.env.TEST_DB_RESET || "").toLowerCase();
  const reset = mode === "on" ? true : mode === "off" ? false : !filtered;
  process.env.ACADIVO_TEST_RESET = reset ? "1" : "0";
  if (reset) await truncateAll();
}

/**
 * Runs in every suite after the test framework is installed.
 *  - Empties the test database before the suite (full runs only; see globalSetup).
 *  - Closes database / Redis / realtime handles afterwards so Jest exits cleanly.
 */
import { truncateAll } from "./db";

jest.setTimeout(30000);

beforeAll(async () => {
  if (process.env.ACADIVO_TEST_RESET === "1") await truncateAll();
});

afterAll(async () => {
  // Only touch modules the suite actually loaded (never force-load src/ into pure unit tests).
  const loaded = (suffix: string) => Object.keys(require.cache).find((k) => k.replace(/\\/g, "/").endsWith(suffix));
  const safely = async (fn: () => unknown) => {
    try {
      await fn();
    } catch {
      /* already closed / mocked */
    }
  };
  const realtimePath = loaded("/src/realtime/index.ts");
  if (realtimePath) await safely(() => require(realtimePath).closeRealtime?.());
  const prismaPath = loaded("/src/lib/prisma.ts");
  if (prismaPath) await safely(() => require(prismaPath).prisma?.$disconnect?.());
  const redisPath = loaded("/src/config/redis.ts");
  if (redisPath) await safely(() => require(redisPath).closeRedis?.());
});

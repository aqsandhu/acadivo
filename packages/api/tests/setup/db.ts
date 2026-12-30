/**
 * Test-database utilities shared by globalSetup and the per-suite reset.
 * Uses the real Prisma client even when a suite mocks "@prisma/client".
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";

/** Safety net: the reset must never run against anything but a *_test database. */
export function assertTestDatabase(url: string = TEST_DATABASE_URL): void {
  const name = url.split("?")[0].split("/").pop() || "";
  if (!/_test$/.test(name)) {
    throw new Error(`Refusing to reset database "${name}": test database names must end with "_test"`);
  }
}

/** Empty every table (keeps the schema). */
export async function truncateAll(): Promise<void> {
  assertTestDatabase();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PrismaClient } = (typeof jest !== "undefined" ? jest.requireActual("@prisma/client") : require("@prisma/client")) as typeof import("@prisma/client");
  const client = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } }, log: ["error"] });
  try {
    // The schema of the test connection (?schema=…, "public" by default) — never another one.
    const tables = await client.$queryRaw<Array<{ schemaname: string; tablename: string }>>`
      SELECT schemaname::text AS schemaname, tablename::text AS tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      const list = tables.map((t) => `"${t.schemaname}"."${t.tablename}"`).join(", ");
      await client.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await client.$disconnect();
  }
}

/**
 * Run one background job immediately:
 *   npm run job -- fee-reminders
 *   npm run job -- attendance-summary-monthly
 *   npm run job -- database-backup
 * Without a name the available jobs are listed.
 */
import "../src/config/env";
import { JOBS, runJobNow } from "../src/jobs/cron.jobs";
import { prisma } from "../src/lib/prisma";
import { closeRedis } from "../src/config/redis";

async function main() {
  const name = process.argv[2];
  if (!name) {
    console.log("Available jobs:\n" + JOBS.map((j) => `  ${j.name.padEnd(30)} ${j.schedule}`).join("\n"));
    return;
  }
  const result = await runJobNow(name);
  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await closeRedis();
    process.exit();
  });

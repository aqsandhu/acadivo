/**
 * CLI entry: `node dist/main.js` starts a standalone realtime node on SOCKET_PORT (default 5001).
 */
import { startStandalone } from "./index";

async function main(): Promise<void> {
  const port = Number(process.env.SOCKET_PORT || process.env.PORT || 5001);
  const node = await startStandalone({ port });
  // eslint-disable-next-line no-console
  console.log(`[acadivo-socket] realtime node listening on ${node.url} (health: ${node.url}/health)`);

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    // eslint-disable-next-line no-console
    console.log(`[acadivo-socket] ${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    await node.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[acadivo-socket] failed to start:", err);
  process.exit(1);
});

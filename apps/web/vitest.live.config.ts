import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

/**
 * Renders every teacher / student / parent / shared page in jsdom against a
 * REAL running API (seeded), to catch crashes and data-shape bugs without a browser.
 *   LIVE_API_URL=http://localhost:5102/api/v1 npx vitest run -c vitest.live.config.ts
 */
export default defineConfig({
  plugins: [react() as never],
  define: {
    "process.env.NEXT_PUBLIC_API_URL": JSON.stringify(process.env.LIVE_API_URL || "http://localhost:5000/api/v1"),
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: process.env.LIVE_WEB_ORIGIN || "http://localhost:3102" } },
    globals: true,
    setupFiles: ["./src/test/setup.ts", "./src/test/live/setup.ts"],
    include: ["src/test/live/**/*.live.tsx"],
    css: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: "forks",
  },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
});

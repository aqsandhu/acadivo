import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

/**
 * Staff side (super admin, principal, administration) live checks: real pages in jsdom,
 * inside the real providers, against a RUNNING, seeded API. Not part of `vitest run`.
 *   LIVE_API_URL=http://localhost:5000/api/v1 LIVE_API_LOG=/path/to/api.log \
 *     npx vitest run -c vitest.staff.config.ts
 * pages.staff.tsx renders every staff page (English + Urdu) and fails on failed API calls,
 * crashes, raw translation keys or "undefined"/"NaN" text; flows.staff.tsx fills the real
 * forms (onboard school, team permissions, ads, notifications, student + parent IDs,
 * timetable clash, password reset with SMS code) and checks the result in the API.
 */
export default defineConfig({
  plugins: [react() as never],
  define: {
    "process.env.NEXT_PUBLIC_API_URL": JSON.stringify(process.env.LIVE_API_URL || "http://localhost:5000/api/v1"),
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts", "./src/test/staff/setup.ts"],
    include: ["src/test/staff/**/*.staff.tsx"],
    css: false,
    testTimeout: 90_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
});

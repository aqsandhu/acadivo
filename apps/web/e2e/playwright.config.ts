import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests. Run from apps/web with:  npm run test:e2e
 * Role flows need a running API with seeded data; give the demo IDs through
 * E2E_SUPER_ADMIN_ID, E2E_PRINCIPAL_ID, E2E_ADMIN_ID, E2E_TEACHER_ID,
 * E2E_STUDENT_ID, E2E_PARENT_ID and E2E_PASSWORD (seed default: Acadivo@123).
 * Tests whose ID is missing are skipped.
 */
export default defineConfig({
  testDir: ".",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"], ["html", { open: "never", outputFolder: "../playwright-report" }]],
  outputDir: "../test-results",
  use: {
    baseURL: process.env.WEB_URL || "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 5"] } },
  ],
  webServer: process.env.WEB_URL
    ? undefined
    : { command: "npm run dev", cwd: "..", url: "http://localhost:3000", reuseExistingServer: !process.env.CI, timeout: 120_000 },
});

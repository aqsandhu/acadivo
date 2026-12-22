import { expect, test } from "@playwright/test";
import { HOME, idFor, loginAs, logout, type Role } from "./helpers";

/** Menu pages each role must be able to open after logging in. */
const PAGES: Record<Role, string[]> = {
  SUPER_ADMIN: ["/super-admin/schools", "/super-admin/subscriptions", "/super-admin/ads", "/notifications"],
  PRINCIPAL: ["/principal/reports", "/principal/send", "/principal/teachers", "/principal/timetable", "/principal/fees", "/principal/exams", "/principal/grading", "/messages", "/notices"],
  ADMIN: ["/admin/students", "/admin/classes", "/admin/timetable", "/admin/exams", "/admin/fees", "/admin/settings"],
  TEACHER: ["/teacher/attendance", "/teacher/homework", "/teacher/marks", "/teacher/questions", "/teacher/reports", "/teacher/timetable"],
  STUDENT: ["/student/homework", "/student/questions", "/student/attendance", "/student/results", "/student/fees", "/offers"],
  PARENT: ["/parent/attendance", "/parent/homework", "/parent/results", "/parent/fees", "/parent/reports", "/parent/teachers"],
};

for (const role of Object.keys(PAGES) as Role[]) {
  test.describe(`${role} flow`, () => {
    test.skip(!idFor(role), `E2E_${role}_ID not set`);

    test("logs in, opens every menu page without errors, logs out", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await loginAs(page, role);
      for (const path of PAGES[role]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
      }
      await page.goto(HOME[role]);
      await logout(page);
      expect(errors).toEqual([]);
    });

    test("cannot open another role's area", async ({ page }) => {
      await loginAs(page, role);
      const other = role === "TEACHER" ? "/admin" : "/teacher";
      await page.goto(other);
      await page.waitForURL(`**${HOME[role]}`);
    });
  });
}

test.describe("teacher daily work has no ads", () => {
  test.skip(!idFor("TEACHER"), "E2E_TEACHER_ID not set");
  test("attendance and homework pages show no offers", async ({ page }) => {
    await loginAs(page, "TEACHER");
    for (const path of ["/teacher/attendance", "/teacher/homework"]) {
      await page.goto(path);
      await expect(page.locator("[data-ad-slot]")).toHaveCount(0);
    }
  });
});

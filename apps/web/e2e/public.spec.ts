import { expect, test } from "@playwright/test";

test.describe("public pages", () => {
  test("login page shows the ID + password form", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Your ID")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    // The button always works: with an empty form it points at the missing field instead of signing in.
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByLabel("Your ID")).toBeFocused();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("switches to Urdu, right to left", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "اردو میں دیکھیں" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByLabel("آپ کی آئی ڈی")).toBeVisible();
    await page.getByRole("button", { name: "View in English" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("protected pages send signed-out visitors to login", async ({ page }) => {
    await page.goto("/teacher/attendance");
    await page.waitForURL("**/login**");
    await expect(page.getByLabel("Your ID")).toBeVisible();
  });

  test("forgot password asks for the ID", async ({ page }) => {
    await page.goto("/forgot-password");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});

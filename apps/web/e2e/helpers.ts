import { expect, type Page } from "@playwright/test";

export type Role = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT";

export const HOME: Record<Role, string> = {
  SUPER_ADMIN: "/super-admin",
  PRINCIPAL: "/principal",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
};

export const PASSWORD = process.env.E2E_PASSWORD || "Acadivo@123";

export function idFor(role: Role): string | undefined {
  return process.env[`E2E_${role}_ID`];
}

/** Log in through the real form and wait for the role's dashboard. */
export async function loginAs(page: Page, role: Role) {
  const id = idFor(role);
  if (!id) throw new Error(`Set E2E_${role}_ID to run this test`);
  await page.goto("/login");
  await page.getByLabel("Your ID").fill(id);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(`**${HOME[role]}`, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

export async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.waitForURL("**/login**");
}

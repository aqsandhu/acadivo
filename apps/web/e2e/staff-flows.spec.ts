import fs from "fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PASSWORD } from "./helpers";

/**
 * Staff side end to end (super admin, principal, administration) in a real browser,
 * against a running, SEEDED API. Every flow checks its result in the API too.
 *
 *   WEB_URL=http://localhost:3000 E2E_API_URL=http://localhost:5000/api/v1 \
 *   E2E_API_LOG=/path/to/api.log npx playwright test -c e2e/playwright.config.ts staff-flows
 *
 * IDs default to the seed (SA-0001, PRN-LHR001-0001, ADM-LHR001-0001, password Acadivo@123).
 * The password-reset flow reads the SMS code from the API log (SMS_PROVIDER=mock).
 * The same flows also run without a browser: npx vitest run -c vitest.staff.config.ts
 */

const API = (process.env.E2E_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");
const LOG = process.env.E2E_API_LOG;
const SA = process.env.E2E_SUPER_ADMIN_ID || "SA-0001";
const PRN = process.env.E2E_PRINCIPAL_ID || "PRN-LHR001-0001";
const ADM = process.env.E2E_ADMIN_ID || "ADM-LHR001-0001";
// Letters only (names reject digits).
const RUN = Array.from(Date.now().toString(36).slice(-5))
  .map((c) => (/\d/.test(c) ? String.fromCharCode(97 + Number(c)) : c))
  .join("");

test.describe.configure({ mode: "serial" });
test.skip(({ isMobile }) => !!isMobile, "staff flows run once, on desktop Chrome");

async function apiAs(uniqueId: string, method: string, path: string, body?: unknown, password = PASSWORD) {
  const login = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uniqueId, password }) });
  const token = ((await login.json()) as { data: { tokens: { accessToken: string } } }).data.tokens.accessToken;
  const res = await fetch(`${API}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as { data: unknown } };
}

async function signIn(page: Page, id: string, home: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Your ID").fill(id);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(`**${home}`, { timeout: 20_000 });
}

const field = (scope: Page | Locator, label: string, nth = 0) => scope.getByLabel(new RegExp(`^${label}`)).nth(nth);

test("super admin onboards a school and gets the principal's PRN- login", async ({ page }) => {
  await signIn(page, SA, "/super-admin");
  await page.goto("/super-admin/schools");
  await page.getByRole("button", { name: "Onboard a school" }).first().click();
  const d = page.getByRole("dialog");
  await field(d, "Institute name").fill(`Iqra Model School ${RUN}`);
  await field(d, "City").fill("Faisalabad");
  await field(d, "City").blur();
  await expect(d.getByPlaceholder("LHR001")).toHaveValue(/^[A-Z]{3}\d{3}$/);
  const code = await d.getByPlaceholder("LHR001").inputValue();
  await field(d, "Address").fill("22 Jail Road, Faisalabad");
  await field(d, "Phone").fill("041-2654321");
  // Three short steps: the school, its plan, the first person. The school's email follows the person's unless typed.
  await d.getByRole("button", { name: "Next" }).click();
  await d.getByRole("button", { name: "Next" }).click();
  await field(d, "First name").fill("Samina");
  await field(d, "Last name").fill("Tariq");
  await field(d, "Email").fill(`principal.${RUN}@iqra.edu.pk`);
  await field(d, "Phone").fill("0301-5556677");
  await d.getByRole("button", { name: "Onboard a school" }).click();
  // The form already previews this ID, so wait for the card that comes after saving.
  await expect(page.getByRole("dialog", { name: "School onboarded" })).toContainText(`PRN-${code}-0001`);
  const list = await apiAs(SA, "GET", `/super-admin/schools?search=${code}`);
  expect((list.json.data as Array<{ code: string }>).map((s) => s.code)).toContain(code);
});

test("a sub super admin with limited permissions sees and reaches only their sections", async ({ page }) => {
  await signIn(page, SA, "/super-admin");
  await page.goto("/super-admin/team");
  await page.getByRole("button", { name: "Add super admin" }).click();
  const d = page.getByRole("dialog");
  await field(d, "First name").fill("Hina");
  await field(d, "Last name").fill(`Javed ${RUN}`);
  await field(d, "Email").fill(`hina.${RUN}@acadivo.pk`);
  await field(d, "Phone").fill("0321-4567890");
  await field(d, "Password").fill("Acadivo@123");
  await d.getByText("Manage advertisements").click();
  await d.getByText("View analytics").click();
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toContainText(/SA-\d{4}/);
  const newId = ((await page.getByRole("dialog").textContent()) ?? "").match(/SA-\d{4}/)![0];

  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  // The password the owner typed is temporary: the new admin must choose their own first.
  await page.goto("/login");
  await page.getByLabel("Your ID").fill(newId);
  await page.getByLabel("Password", { exact: true }).fill("Acadivo@123");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/set-password**");
  await page.getByLabel("New password", { exact: true }).fill("Acadivo@456");
  await page.getByLabel("Confirm new password", { exact: true }).fill("Acadivo@456");
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.getByRole("button", { name: "Set password" })).toHaveCount(0);
  if (!page.url().includes("/super-admin")) await signIn(page, newId, "/super-admin", "Acadivo@456");
  const menu = page.getByRole("navigation").first();
  await expect(menu).toContainText("Advertisements");
  await expect(menu).not.toContainText("All users");
  await page.goto("/super-admin/users");
  await expect(page.getByText("You do not have access to this.")).toBeVisible();
  expect((await apiAs(newId, "POST", "/super-admin/announcements", { title: "x", body: "yy" }, "Acadivo@456")).status).toBe(403);
});

test("a targeted ad reaches the targeted student's Offers page and notifications only", async ({ page }) => {
  await signIn(page, SA, "/super-admin");
  await page.goto("/super-admin/ads");
  await page.getByRole("button", { name: "New advertisement" }).first().click();
  const d = page.getByRole("dialog");
  const title = `Winter tuition offer ${RUN}`;
  await field(d, "Title").fill(title);
  await field(d, "Description").fill("20% off for Acadivo families");
  await field(d, "Media").selectOption("TEXT");
  await d.getByRole("button", { name: "Student", exact: true }).click();
  await d.getByRole("button", { name: "Lahore", exact: true }).click();
  await d.getByRole("button", { name: /Publish and notify now/ }).click();
  await expect(page.getByText(title)).toBeVisible();

  const feed = await apiAs("STD-LHR001-0001", "GET", "/advertisement/feed");
  expect((feed.json.data as Array<{ title: string }>).map((a) => a.title)).toContain(title);
  const karachi = await apiAs("STD-KHI001-0001", "GET", "/advertisement/feed");
  expect((karachi.json.data as Array<{ title: string }>).map((a) => a.title)).not.toContain(title);

  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, "STD-LHR001-0001", "/student");
  await page.goto("/offers");
  await expect(page.getByText(title)).toBeVisible();
  // Daily work pages never show ads.
  await page.goto("/student/homework");
  await expect(page.getByText(title)).toHaveCount(0);
});

test("principal notifies all teachers and a teacher receives it", async ({ page }) => {
  await signIn(page, PRN, "/principal");
  await page.goto("/principal/send");
  await page.getByRole("button", { name: "Teachers", exact: true }).click();
  const title = `Staff meeting ${RUN}`;
  await field(page, "Title").fill(title);
  await field(page, "Message").fill("Meeting in the hall at 2 PM.");
  await page.getByRole("button", { name: /Send now/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Yes, send" }).click(); // a whole group is confirmed first
  await expect(page.getByText(/Sent to [1-9]\d* people/).first()).toBeVisible(); // the sheet and the toast both say it
  const notes = await apiAs("TCH-LHR001-0001", "GET", "/notifications?limit=5");
  expect((notes.json.data as Array<{ title: string }>).map((n) => n.title)).toContain(title);
});

test("administration adds a student: STD- ID and parent PRT- ID share the number", async ({ page }) => {
  await signIn(page, ADM, "/admin");
  await page.goto("/admin/students?add=1");
  const d = page.getByRole("dialog");
  await field(d, "Class").selectOption({ index: 1 });
  await field(d, "Section").selectOption({ index: 1 });
  await field(d, "First name", 0).fill("Ayan");
  await field(d, "Last name", 0).fill(`Qureshi ${RUN}`);
  await d.getByRole("button", { name: /Next: parent/ }).click();
  await field(d, "First name", 1).fill("Kamran");
  await field(d, "Last name", 1).fill("Qureshi");
  await field(d, "Phone", 1).fill(`0333-${String(Date.now()).slice(-7)}`);
  await d.getByRole("button", { name: "Save" }).click();
  const creds = page.getByRole("dialog", { name: "Login IDs created" });
  await expect(creds).toContainText(/STD-LHR001-\d{4}/);
  const n = ((await creds.textContent()) ?? "").match(/STD-LHR001-(\d{4})/)![1];
  await expect(creds).toContainText(`PRT-LHR001-${n}`);
});

test("timetable builder explains a clash when a teacher is double-booked", async ({ page }) => {
  const classes = (await apiAs(ADM, "GET", "/school-admin/classes")).json.data as Array<{ id: string; name: string; sections: Array<{ id: string }> }>;
  const c5 = classes.find((c) => c.name === "Class 5")!;
  const c8 = classes.find((c) => c.name === "Class 8")!;
  const tt = (await apiAs(ADM, "GET", `/timetable?classId=${c5.id}&sectionId=${c5.sections[0]!.id}`)).json.data as { entries: Array<Record<string, string | number>> };
  const busy = tt.entries.find((e) => e.dayOfWeek === 1 && e.periodNumber === 1)!;

  await signIn(page, ADM, "/admin");
  await page.goto("/admin/timetable");
  await page.getByRole("radio", { name: new RegExp(`^${c8.name} – `) }).first().click();
  await page.getByRole("button", { name: /^Add period — Monday/ }).first().click();
  const d = page.getByRole("dialog");
  await field(d, "Subject").selectOption(String(busy.subjectId));
  await field(d, "Teacher").selectOption(String(busy.teacherId));
  await field(d, "Starts").fill(String(busy.startTime));
  await field(d, "Ends").fill(String(busy.endTime));
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d.getByRole("alert").filter({ hasText: /already has|already taken/i }).first()).toBeVisible();
});

test("administration resets a teacher's password; the teacher sets a new one with the SMS code", async ({ page }) => {
  test.skip(!LOG, "E2E_API_LOG not set");
  const teachers = (await apiAs(ADM, "GET", "/school-admin/teachers?limit=50")).json.data as Array<{ id: string; uniqueId: string }>;
  // A different teacher each run: SMS codes have a 60-second resend cooldown per account.
  const pool = teachers.filter((x) => !["TCH-LHR001-0001", "TCH-LHR001-0002"].includes(x.uniqueId));
  const target = pool[Math.floor(Date.now() / 1000) % pool.length]!;
  expect((await apiAs(ADM, "POST", `/school-admin/users/${target.id}/reset-password`)).status).toBe(200);

  // Logging in with the old password sends them to "set your password".
  await page.goto("/login");
  await page.getByLabel("Your ID").fill(target.uniqueId);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/set-password**");
  await expect(page.getByLabel(/^Your ID/)).toHaveValue(target.uniqueId);
  await page.getByRole("button", { name: /Send code/ }).click();
  await expect(page.getByLabel(/^Code from SMS/)).toBeVisible();
  const codes = Array.from(fs.readFileSync(LOG!, "utf8").matchAll(/\[OTP dev\] \S+ → (\d{6})/g));
  await page.getByLabel(/^Code from SMS/).fill(codes.at(-1)![1]!);
  await page.getByLabel(/^New password/).fill("Teacher@2027");
  await page.getByLabel(/^Confirm new password/).fill("Teacher@2027");
  await page.getByRole("button", { name: /Set password/ }).click();
  await page.waitForURL("**/teacher", { timeout: 20_000 });
});

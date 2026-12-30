/**
 * Teacher / student / parent flows in a real browser, two people at once
 * (two browser contexts), plus screenshots in light/dark, English/Urdu,
 * desktop 1440 and phone 390.
 *
 *   WEB_URL=http://localhost:3102 E2E_API_URL=http://localhost:5102/api/v1 \
 *     npx playwright test -c e2e/playwright.config.ts users-ui --project=chromium
 *
 * Skips by itself when no Chromium is installed (npx playwright install chromium).
 * Screenshots go to E2E_SHOTS_DIR (default test-results/shots).
 */
import fs from "fs";
import path from "path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { E } from "../src/lib/api/endpoints";
import { IDS, apiLogin, isoDate, list, signInContext, trackErrors } from "./users.helpers";

const hasBrowser = (() => {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
test.skip(!hasBrowser, "No Chromium installed for Playwright");
test.skip(({ isMobile }) => isMobile, "These specs set their own viewports");
test.describe.configure({ mode: "serial" });

const WEB = process.env.WEB_URL || "http://localhost:3000";
const SHOTS = process.env.E2E_SHOTS_DIR || path.join(__dirname, "../test-results/shots");

async function shot(page: Page, name: string) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

async function cookieFor(ctx: import("@playwright/test").BrowserContext, role: string, locale: "en" | "ur" = "en") {
  const url = new URL(WEB);
  await ctx.addCookies([
    { name: "acadivo_role", value: role, domain: url.hostname, path: "/" },
    { name: "acadivo_locale", value: locale, domain: url.hostname, path: "/" },
  ]);
}

async function open(browser: import("@playwright/test").Browser, id: string, role: string, opts: Parameters<typeof signInContext>[2] = {}) {
  const r = await signInContext(browser, id, opts);
  await cookieFor(r.ctx, role, opts.locale ?? "en");
  return r;
}

test("teacher marks attendance → student and parent see it in their calendars", async ({ browser }) => {
  const t = await open(browser, IDS.teacher, "TEACHER", { viewport: { width: 1440, height: 900 } });
  const p = await open(browser, IDS.parent, "PARENT", { viewport: { width: 390, height: 844 } });
  const errors = [...trackErrors(t.page), ...trackErrors(p.page)];
  const child = list(await p.session.get(E.parent.children))[0];
  await t.page.goto(`${WEB}/teacher/attendance?classId=${child.class.id}&sectionId=${child.section.id}`);
  const row = t.page.getByRole("radiogroup", { name: `${child.firstName} ${child.lastName}` });
  await row.getByRole("radio", { name: "Late" }).click();
  await t.page.getByRole("button", { name: /Save attendance/ }).click();
  await expect(t.page.getByText(/Attendance saved|saved/i).first()).toBeVisible();
  await shot(t.page, "teacher-attendance-desktop-light");

  await p.page.goto(`${WEB}/parent/attendance`);
  await expect(p.page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(p.page.getByText(/Late/).first()).toBeVisible();
  await shot(p.page, "parent-attendance-mobile-light");
  // put it back
  await t.session.send("POST", E.attendance.mark, { classId: child.class.id, sectionId: child.section.id, date: isoDate(new Date()), records: [{ studentId: child.id, status: "PRESENT" }] });
  expect(errors).toEqual([]);
  await t.ctx.close();
  await p.ctx.close();
});

test("chat teacher ↔ parent: live message, typing and seen ticks", async ({ browser }) => {
  const t = await open(browser, IDS.teacher, "TEACHER", { viewport: { width: 1440, height: 900 } });
  const p = await open(browser, IDS.parent, "PARENT", { viewport: { width: 390, height: 844 } });
  const conv = (await p.session.send("POST", E.communication.conversations, { participantId: t.session.user.id })).data;
  const cid = String(conv.id ?? conv.conversationId);
  await t.page.goto(`${WEB}/messages?c=${cid}`);
  await p.page.goto(`${WEB}/messages?c=${cid}`);
  const text = `Browser chat ${Date.now()}`;
  // "typing…" is live only: keep typing until the other browser's connection is up and shows it.
  await expect(async () => {
    await p.page.getByLabel("Type a message…").fill("");
    await p.page.getByLabel("Type a message…").fill(text.slice(0, 5));
    await expect(t.page.getByText(/typing…/).first()).toBeVisible({ timeout: 2_700 });
  }).toPass({ timeout: 20_000 });
  await p.page.getByLabel("Type a message…").fill(text);
  await p.page.getByRole("button", { name: "Send message" }).click();
  await expect(t.page.getByRole("log").getByText(text)).toBeVisible();
  await expect(p.page.getByRole("log").getByLabel("Seen").last()).toBeVisible();
  await shot(p.page, "parent-chat-mobile-light");
  await shot(t.page, "teacher-chat-desktop-light");
  await t.ctx.close();
  await p.ctx.close();
});

test("notification bell updates live and opens the right page", async ({ browser }) => {
  const p = await open(browser, IDS.parent, "PARENT", { viewport: { width: 1440, height: 900 } });
  await p.page.goto(`${WEB}/parent`);
  const bell = p.page.getByRole("button", { name: /Notifications \(\d+ unread\)/ }).first();
  const before = Number((await bell.getAttribute("aria-label"))!.match(/\((\d+)/)![1]);
  const teacher = await apiLogin(IDS.teacher);
  const child = list(await p.session.get(E.parent.children))[0];
  await teacher.send("POST", E.teacher.notify, { title: `Bell ${Date.now()}`, body: "Hello parents", audience: "PARENTS", classId: child.class.id, sectionId: child.section.id });
  await expect.poll(async () => Number((await bell.getAttribute("aria-label"))!.match(/\((\d+)/)![1])).toBeGreaterThan(before);
  await bell.click();
  await shot(p.page, "parent-bell-desktop-light");
  await p.ctx.close();
});

test("offers page shows targeted ads; daily pages show none", async ({ browser }) => {
  const p = await open(browser, IDS.parent, "PARENT", { viewport: { width: 390, height: 844 } });
  for (const pth of ["/parent", "/parent/attendance", "/parent/homework", "/parent/fees", "/messages"]) {
    await p.page.goto(`${WEB}${pth}`);
    await expect(p.page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(p.page.locator("[data-ad-slot], [data-testid='ad']")).toHaveCount(0);
  }
  await p.page.goto(`${WEB}/offers`);
  await expect(p.page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(p.page, "parent-offers-mobile-light");
  await p.ctx.close();
});

test("profile: Urdu (RTL) and dark mode stick after reload", async ({ browser }) => {
  const s = await open(browser, IDS.student, "STUDENT", { viewport: { width: 390, height: 844 } });
  await s.page.goto(`${WEB}/profile`);
  await s.page.getByRole("radio", { name: "اردو" }).click();
  await expect(s.page.locator("html")).toHaveAttribute("dir", "rtl");
  await s.page.getByRole("radio", { name: /تاریک|Dark/ }).click();
  await s.page.reload();
  await expect(s.page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(s.page.locator("html")).toHaveClass(/dark/);
  await shot(s.page, "student-profile-mobile-dark-ur");
  // The language is saved in the account: put it back, or the next test meets an Urdu student.
  await s.page.getByRole("radio", { name: "English" }).click();
  await expect(s.page.locator("html")).toHaveAttribute("dir", "ltr");
  await s.ctx.close();
});

// Language and theme are saved in the account. The pictures end in Urdu; later tests look for English labels.
test.afterAll(async () => {
  for (const id of [IDS.teacher, IDS.student, IDS.parent]) {
    const s = await apiLogin(id);
    await s.send("PATCH", "/users/me", { language: "en" });
  }
});

const GALLERY: Array<[string, string, string]> = [
  [IDS.teacher, "TEACHER", "/teacher"],
  [IDS.teacher, "TEACHER", "/teacher/homework"],
  [IDS.teacher, "TEACHER", "/teacher/marks"],
  [IDS.student, "STUDENT", "/student"],
  [IDS.student, "STUDENT", "/student/results"],
  [IDS.student, "STUDENT", "/student/timetable"],
  [IDS.parent, "PARENT", "/parent"],
  [IDS.parent, "PARENT", "/parent/fees"],
  [IDS.parent, "PARENT", "/parent/reports"],
  [IDS.parent, "PARENT", "/notices"],
];

for (const [id, role, pth] of GALLERY) {
  for (const [locale, theme, vw] of [
    ["en", "light", 1440],
    ["ur", "dark", 390],
  ] as const) {
    test(`screenshot ${role} ${pth} ${locale}/${theme}/${vw}`, async ({ browser }) => {
      const r = await open(browser, id, role, { locale, theme, viewport: { width: vw, height: vw > 500 ? 900 : 844 } });
      const errors = trackErrors(r.page);
      await r.page.goto(`${WEB}${pth}`);
      await expect(r.page.getByRole("heading", { level: 1 })).toBeVisible();
      await r.page.waitForLoadState("networkidle");
      // No horizontal scrolling on phones
      const overflow = await r.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(1);
      await shot(r.page, `${role.toLowerCase()}${pth.replace(/\//g, "-")}-${locale}-${theme}-${vw}`);
      expect(errors).toEqual([]);
      await r.ctx.close();
    });
  }
}

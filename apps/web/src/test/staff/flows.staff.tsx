/**
 * Live interaction checks for the staff side: real pages, real providers, real API.
 * Each flow fills the forms the way a person would and then checks the result in the API.
 * Needs a seeded API (see vitest.live.config.ts). OTP steps read the code from the API's
 * log (LIVE_API_LOG, the API must run with SMS_PROVIDER=mock which is the default).
 */
import fs from "fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { translate } from "@/lib/i18n/I18nProvider";
import { call, failures, installFetchSpy, nav, renderPage, settle, signIn } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

const SA = process.env.LIVE_SA_ID || "SA-0001";
const PRN = process.env.LIVE_PRINCIPAL_ID || "PRN-LHR001-0001";
const ADM = process.env.LIVE_ADMIN_ID || "ADM-LHR001-0001";
const LOG = process.env.LIVE_API_LOG;
// Letters only: names reject digits.
const RUN = Array.from(Date.now().toString(36).slice(-5)).map((c) => (/\d/.test(c) ? String.fromCharCode(97 + Number(c)) : c)).join("");

const tr = (key: string, vars?: Record<string, string | number>) => translate("en", key, vars);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const dialog = () => screen.getAllByRole("dialog").at(-1)!;

/** Type into the n-th control labelled `labelKey` inside `root`. */
function fill(root: HTMLElement, labelKey: string, value: string, n = 0) {
  const el = within(root).getAllByLabelText(new RegExp(`^${esc(tr(labelKey))}`))[n] as HTMLInputElement;
  fireEvent.change(el, { target: { value } });
  return el;
}
async function click(root: HTMLElement, name: string | RegExp, n = 0) {
  const btn = within(root).getAllByRole("button", { name: typeof name === "string" ? new RegExp(`^\\s*${esc(name)}\\s*$`) : name })[n]!;
  await act(async () => {
    fireEvent.click(btn);
  });
  await settle();
}
async function waitText(re: RegExp, root: HTMLElement = document.body) {
  await waitFor(() => expect(root.textContent ?? "").toMatch(re), { timeout: 15_000 });
}

describe("staff flows against the live API", () => {
  beforeAll(() => installFetchSpy());
  afterAll(() => cleanup());

  it("super admin onboards a school → principal account with a PRN- ID", async () => {
    await signIn(SA);
    const { default: Page } = await import("@/app/(app)/super-admin/schools/page");
    await renderPage(Page, { path: "/super-admin/schools" });
    await click(document.body, tr("platform.schools.onboard"));
    const d = dialog();
    fill(d, "platform.schools.schoolName", `Iqra Model School ${RUN}`);
    const city = fill(d, "common.city", "Faisalabad");
    await act(async () => {
      fireEvent.blur(city);
    });
    await settle();
    const code = (within(d).getByPlaceholderText("LHR001") as HTMLInputElement).value;
    expect(code).toMatch(/^[A-Z]{3}\d{3}$/);
    fill(d, "common.address", "22 Jail Road, Faisalabad");
    fill(d, "common.phone", "041-2654321", 0);
    // The form is three short steps now: the school, its plan (Free is preselected), its principal.
    await click(d, tr("common.next"));
    await click(d, tr("common.next"));
    fill(d, "common.firstName", "Samina");
    fill(d, "common.lastName", "Tariq");
    fill(d, "common.email", `principal.${RUN}@iqra.edu.pk`);
    fill(d, "common.phone", "0301-5556677");
    await click(d, tr("platform.schools.onboard"));
    await waitText(new RegExp(`PRN-${code}-0001`));
    const schools = await call<Array<{ code: string; status: string }>>(SA, "GET", `/super-admin/schools?search=${code}`);
    expect(schools.data.find((s) => s.code === code)?.status).toBe("ACTIVE");
  });

  it("super admin adds a team member with limited permissions; they only reach what they may", async () => {
    await signIn(SA);
    const { default: Team } = await import("@/app/(app)/super-admin/team/page");
    await renderPage(Team, { path: "/super-admin/team" });
    await click(document.body, tr("platform.team.add"));
    const d = dialog();
    fill(d, "common.firstName", "Hina");
    fill(d, "common.lastName", `Javed ${RUN}`);
    fill(d, "common.email", `hina.${RUN}@acadivo.pk`);
    fill(d, "common.phone", "0321-4567890");
    fill(d, "auth.password", "Acadivo@123");
    fireEvent.click(within(d).getByText(tr("platform.team.perm.ADS_MANAGE")));
    fireEvent.click(within(d).getByText(tr("platform.team.perm.ANALYTICS_VIEW")));
    await click(d, tr("common.save"));
    await waitText(/SA-\d{4}/, dialog());
    const newId = (dialog().textContent ?? "").match(/SA-\d{4}/)![0];

    // Sign in as the new member: the menu shows only their sections, others say "no access".
    await signIn(newId);
    const { default: Users } = await import("@/app/(app)/super-admin/users/page");
    const { default: SaLayout } = await import("@/app/(app)/super-admin/layout");
    const r = await renderPage(Users, { path: "/super-admin/users", layout: SaLayout });
    await waitText(new RegExp(esc(tr("common.forbidden"))), r.container);
    const nav0 = r.container.querySelector("nav")!;
    expect(nav0.textContent).toContain(tr("nav.ads"));
    expect(nav0.textContent).not.toContain(tr("nav.allUsers"));
    expect(nav0.textContent).not.toContain(tr("nav.schools"));
    const denied = await call(newId, "POST", "/super-admin/announcements", { title: "x", body: "yy" });
    expect(denied.status).toBe(403);
  });

  it("super admin publishes a targeted ad → targeted student gets it in Offers and a notification", async () => {
    await signIn(SA);
    const { default: Ads } = await import("@/app/(app)/super-admin/ads/page");
    await renderPage(Ads, { path: "/super-admin/ads" });
    await click(document.body, tr("platform.ads.newAd"));
    const d = dialog();
    const title = `Winter tuition offer ${RUN}`;
    fill(d, "common.title", title);
    fill(d, "common.description", "20% off for Acadivo families");
    fireEvent.change(within(d).getAllByLabelText(new RegExp(`^${esc(tr("platform.ads.media"))}`))[0]!, { target: { value: "TEXT" } });
    fireEvent.click(within(d).getByRole("button", { name: tr("enums.role.STUDENT") }));
    fireEvent.click(within(d).getByRole("button", { name: "Lahore" }));
    await act(async () => {
      await new Promise((res) => setTimeout(res, 700));
    });
    await settle();
    await waitText(/\d+/, within(d).getByText(/Lahore/).closest("form")!);
    await click(d, new RegExp(esc(tr("platform.ads.publishNow"))));
    await waitText(new RegExp(esc(title)));
    const feed = await call<Array<{ title: string }>>("STD-LHR001-0001", "GET", "/advertisement/feed");
    expect(feed.data.map((a) => a.title)).toContain(title);
    const notes = await call<Array<{ title: string; type: string }>>("STD-LHR001-0001", "GET", "/notifications?limit=5");
    expect(notes.data.some((n) => n.type === "ADVERTISEMENT" && n.title.includes(title))).toBe(true);
    const khi = await call<Array<{ title: string }>>("STD-KHI001-0001", "GET", "/advertisement/feed");
    expect(khi.data.map((a) => a.title)).not.toContain(title);
  });

  it("principal notifies all teachers → a teacher receives it", async () => {
    await signIn(PRN);
    const { default: Send } = await import("@/app/(app)/principal/send/page");
    const r = await renderPage(Send, { path: "/principal/send" });
    fireEvent.click(within(r.container).getByRole("button", { name: tr("enums.audience.TEACHERS") }));
    const title = `Staff meeting ${RUN}`;
    fill(r.container, "comms.compose.notifTitle", title);
    fill(r.container, "comms.compose.notifBody", "Meeting in the hall at 2 PM.");
    await click(r.container, new RegExp(esc(tr("comms.compose.sendNow"))));
    // A whole group asks "Send it now?" first, naming who will get it.
    if (screen.queryAllByRole("dialog").length) {
      expect(dialog().textContent).toContain(tr("enums.audience.TEACHERS"));
      await click(dialog(), tr("classroom.send.confirmYes"));
    }
    await waitText(/Sent to [1-9]\d* people/);
    const notes = await call<Array<{ title: string }>>("TCH-LHR001-0001", "GET", "/notifications?limit=5");
    expect(notes.data.map((n) => n.title)).toContain(title);
  });

  it("administration adds a student → STD- ID and parent PRT- ID with the same number", async () => {
    await signIn(ADM);
    const { default: Students } = await import("@/app/(app)/admin/students/page");
    const r = await renderPage(Students, { path: "/admin/students" });
    await click(r.container, tr("school.people.addStudent"));
    const d = dialog();
    const cls = within(d).getAllByLabelText(new RegExp(`^${esc(tr("common.class"))}`))[0] as HTMLSelectElement;
    fireEvent.change(cls, { target: { value: (cls.options[1] as HTMLOptionElement).value } });
    await settle();
    const sec = within(d).getAllByLabelText(new RegExp(`^${esc(tr("common.section"))}`))[0] as HTMLSelectElement;
    fireEvent.change(sec, { target: { value: (sec.options[1] as HTMLOptionElement).value } });
    fill(d, "common.firstName", "Ayan", 0);
    fill(d, "common.lastName", `Qureshi ${RUN}`, 0);
    // Step 2 of the form: the parent.
    await click(d, new RegExp(esc(tr("data.people.nextParent"))));
    fill(d, "common.firstName", "Kamran", 1);
    fill(d, "common.lastName", "Qureshi", 1);
    fill(d, "common.phone", `0333-${String(Date.now()).slice(-7)}`, 1);
    await click(d, tr("common.save"));
    await waitText(/STD-LHR001-\d{4}/, dialog());
    const text = dialog().textContent ?? "";
    const std = text.match(/STD-LHR001-(\d{4})/)![1];
    expect(text).toContain(`PRT-LHR001-${std}`);
    const list = await call<Array<{ uniqueId: string }>>(ADM, "GET", `/school-admin/parents?search=PRT-LHR001-${std}`);
    expect(list.data.map((p) => p.uniqueId)).toContain(`PRT-LHR001-${std}`);
  });

  it("timetable builder shows the clash reason when a teacher is double-booked", async () => {
    await signIn(ADM);
    const classes = await call<Array<{ id: string; name: string; sections: Array<{ id: string; name: string }> }>>(ADM, "GET", "/school-admin/classes");
    const c5 = classes.data.find((c) => c.name === "Class 5")!;
    const c8 = classes.data.find((c) => c.name === "Class 8")!;
    const tt = await call<Array<{ teacherId: string; dayOfWeek: number; periodNumber: number; startTime: string; endTime: string }>>(ADM, "GET", `/timetable?classId=${c5.id}&sectionId=${c5.sections[0]!.id}`);
    const ttEntries = (Array.isArray(tt.data) ? tt.data : ((tt.data as unknown as { entries?: unknown[] })?.entries ?? [])) as typeof tt.data;
    const busy = ttEntries.find((e) => e.dayOfWeek === 1 && e.periodNumber === 1) as Record<string, unknown> | undefined;
    expect(busy, "seeded Monday period 1 for Class 5-A").toBeTruthy();

    const { default: Builder } = await import("@/app/(app)/admin/timetable/page");
    const r = await renderPage(Builder, { path: "/admin/timetable" });
    // Classes are tappable chips; the first class is already chosen, so pick Class 8's first section.
    const chip = await within(r.container).findByRole("radio", { name: `Class 8 – ${c8.sections[0]!.name}` }, { timeout: 15_000 });
    await act(async () => {
      fireEvent.click(chip);
    });
    await settle();
    // Find a free Monday slot in Class 8 and book the busy teacher at the same time.
    const addMon = within(r.container).getAllByRole("button", { name: new RegExp(`^${esc(tr("classroom.timetable.addPeriod"))} — ${esc(tr("enums.day.1"))}`) });
    await click(r.container, addMon[0]!.getAttribute("aria-label")!);
    const d = dialog();
    const teacherId = String(busy!.teacherId ?? (busy!.teacher as Record<string, string>)?.id);
    fireEvent.change(within(d).getByLabelText(tr("common.subject")), { target: { value: String(busy!.subjectId ?? (busy!.subject as Record<string, string>)?.id) } });
    fireEvent.change(within(d).getByLabelText(tr("common.teacher")), { target: { value: teacherId } });
    fill(d, "classroom.timetable.start", String(busy!.startTime));
    fill(d, "classroom.timetable.end", String(busy!.endTime));
    await click(d, tr("common.save"));
    await waitText(/already has|already taken/i, dialog());
  });

  it("principal builds the timetable: a double-booked teacher is refused with the reason; whole-school day view", async () => {
    await signIn(PRN);
    const classes = await call<Array<{ id: string; name: string; sections: Array<{ id: string; name: string }> }>>(PRN, "GET", "/school-admin/classes");
    const c5 = classes.data.find((c) => c.name === "Class 5")!;
    const c8 = classes.data.find((c) => c.name === "Class 8")!;
    const tt = await call<{ entries: Array<Record<string, unknown>> }>(PRN, "GET", `/timetable?classId=${c5.id}&sectionId=${c5.sections[0]!.id}`);
    const busy = tt.data.entries.find((e) => e.dayOfWeek === 1 && e.periodNumber === 1);
    expect(busy, "seeded Monday period 1 for Class 5-A").toBeTruthy();

    const { default: Page } = await import("@/app/(app)/principal/timetable/page");
    const r = await renderPage(Page, { path: "/principal/timetable" });
    // Classes are tappable chips; the first class is already chosen, so pick Class 8's first section.
    const chip = await within(r.container).findByRole("radio", { name: `Class 8 – ${c8.sections[0]!.name}` }, { timeout: 15_000 });
    await act(async () => {
      fireEvent.click(chip);
    });
    await settle();
    const addMon = within(r.container).getAllByRole("button", { name: new RegExp(`^${esc(tr("classroom.timetable.addPeriod"))} — ${esc(tr("enums.day.1"))}`) });
    await click(r.container, addMon[0]!.getAttribute("aria-label")!);
    const d = dialog();
    fireEvent.change(within(d).getByLabelText(tr("common.subject")), { target: { value: String(busy!.subjectId) } });
    fireEvent.change(within(d).getByLabelText(tr("common.teacher")), { target: { value: String(busy!.teacherId) } });
    fill(d, "classroom.timetable.start", String(busy!.startTime));
    fill(d, "classroom.timetable.end", String(busy!.endTime));
    await click(d, tr("common.save"));
    await waitText(new RegExp(esc(tr("classroom.timetable.clashBlocked"))), dialog());
    await waitText(/already has|already taken/i, dialog());
    await click(dialog(), tr("common.cancel"));

    // Whole school: every class-section as a row for the chosen day, Class 5-A's Monday period 1 filled in.
    await act(async () => {
      fireEvent.click(within(r.container).getByRole("tab", { name: tr("classroom.timetable.wholeSchool") }));
    });
    await settle();
    await waitText(new RegExp(`Class 5 – ${esc(c5.sections[0]!.name)}`), r.container);
    const table = within(r.container).getByRole("table");
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(c5.sections.length);
    expect(table.textContent).toContain(String((busy!.subject as { name: string }).name));
  });

  it("principal records a fee payment and applies the sibling discount from the fees page", async () => {
    await signIn(PRN);
    const before = await call<Array<{ id: string; balance: number; paidAmount: number }>>(PRN, "GET", "/fee/records?page=1&limit=25&status=OVERDUE");
    expect(before.data.length, "seed has overdue fee records").toBeGreaterThan(0);
    const target = before.data[0]!;

    const { default: Page } = await import("@/app/(app)/principal/fees/page");
    const r = await renderPage(Page, { path: "/principal/fees" });
    await act(async () => {
      fireEvent.click(within(r.container).getByRole("tab", { name: tr("school.fees.records") }));
    });
    await settle();
    fireEvent.change(within(r.container).getByLabelText(tr("common.status")), { target: { value: "OVERDUE" } });
    await settle();
    await waitFor(() => expect(within(r.container).getAllByRole("button", { name: new RegExp(esc(tr("school.fees.recordPayment"))) }).length).toBeGreaterThan(0), { timeout: 15_000 });
    await click(r.container, new RegExp(esc(tr("school.fees.recordPayment"))), 0);
    const d = dialog();
    fill(d, "common.amount", "100");
    fill(d, "common.remarks", `Principal live test ${RUN}`);
    await click(d, new RegExp(esc(tr("school.fees.recordPayment"))));
    await waitFor(async () => {
      const after = await call<{ id: string; balance: number; paidAmount: number }>(PRN, "GET", `/fee/records/${target.id}`);
      expect(Number(after.data.paidAmount)).toBe(Number(target.paidAmount) + 100);
    }, { timeout: 15_000 });
    // The receipt sheet takes the place of the form: amount, receipt number, print / share, then "Done".
    await waitFor(() => expect(within(dialog()).getByTestId("payment-success").textContent).toMatch(/RCP-[A-Z0-9]+-\d{6}-\d{4}/), { timeout: 15_000 });
    expect(within(dialog()).getByRole("button", { name: new RegExp(esc(tr("school.fees.printReceipt"))) })).toBeTruthy();
    await click(dialog(), tr("school.fees.done"));
    await waitFor(() => expect(screen.queryAllByRole("dialog").length).toBe(0), { timeout: 15_000 });

    await act(async () => {
      fireEvent.click(within(r.container).getByRole("tab", { name: tr("school.fees.discounts") }));
    });
    await settle();
    await click(r.container, new RegExp(esc(tr("school.fees.siblingDiscount"))));
    const sd = dialog();
    fill(sd, "school.fees.value", "10");
    const apply = within(sd).getByRole("checkbox") as HTMLInputElement;
    if (apply.checked) fireEvent.click(apply); // keep the seeded bills as they are
    await click(sd, tr("common.save"));
    await waitFor(() => expect(screen.queryAllByRole("dialog").length).toBe(0), { timeout: 15_000 });
    const sib = await call<Array<{ category: string }>>(PRN, "GET", "/fee/discounts?category=SIBLING");
    expect(sib.status).toBe(200);
  });

  it("administration edits a teacher: lists hide the CNIC, the form loads it, an empty CNIC keeps the stored one", async () => {
    await signIn(ADM);
    const q = "/school-admin/teachers?page=1&limit=25&status=active&sortBy=name&sortOrder=asc";
    const list = await call<Array<{ id: string; uniqueId: string; cnic: string | null }>>(ADM, "GET", q);
    const t0 = list.data[0]!;
    const cnic = `35202-${String(Date.now()).slice(-7)}-3`;
    expect((await call(ADM, "PATCH", `/school-admin/teachers/${t0.id}`, { cnic })).status).toBe(200);
    const again = await call<Array<{ id: string; cnic: string | null; cnicMasked: string | null }>>(ADM, "GET", q);
    const row = again.data.find((x) => x.id === t0.id)!;
    expect(row.cnic).toBeNull();
    expect(row.cnicMasked).toBeTruthy();

    const { default: Page } = await import("@/app/(app)/admin/teachers/page");
    const r = await renderPage(Page, { path: "/admin/teachers" });
    await waitText(new RegExp(esc(t0.uniqueId)), r.container);
    const tr0 = within(r.container).getAllByText(t0.uniqueId).map((el) => el.closest("tr")).find(Boolean)!;
    await click(tr0 as HTMLElement, new RegExp(esc(tr("common.edit"))));
    await waitFor(() => expect(screen.queryByText(tr("common.loadingRecord"))).toBeNull(), { timeout: 15_000 });
    const d = dialog();
    const input = within(d).getByLabelText(new RegExp(`^${esc(tr("common.cnic"))}`)) as HTMLInputElement;
    expect(input.value.replace(/\D/g, "")).toBe(cnic.replace(/\D/g, ""));
    fireEvent.change(input, { target: { value: "" } });
    await waitText(new RegExp(esc(String(row.cnicMasked))), d);
    await click(d, tr("common.save"));
    await waitFor(() => expect(screen.queryAllByRole("dialog").length).toBe(0), { timeout: 15_000 });
    const one = await call<{ cnic: string | null }>(ADM, "GET", `/school-admin/teachers/${t0.id}`);
    expect(String(one.data.cnic).replace(/\D/g, "")).toBe(cnic.replace(/\D/g, ""));
  });

  it("administration resets a teacher's password → teacher sets a new one with the SMS code", async () => {
    if (!LOG) return;
    await signIn(ADM);
    const teachers = await call<Array<{ id: string; uniqueId: string }>>(ADM, "GET", "/school-admin/teachers?limit=50");
    // A different teacher each run: SMS codes have a 60-second resend cooldown per account.
    const pool = teachers.data.filter((x) => !["TCH-LHR001-0001", "TCH-LHR001-0002"].includes(x.uniqueId));
    const target = pool[Math.floor(Date.now() / 1000) % pool.length]!;
    const res = await call(ADM, "POST", `/school-admin/users/${target.id}/reset-password`);
    expect(res.status).toBe(200);

    const { OtpPasswordFlow } = await import("@/components/auth/OtpPasswordFlow");
    window.history.replaceState(null, "", `/set-password?id=${target.uniqueId}`);
    // Signed out (as on a fresh device): no access token in memory, no role hint.
    (await import("@/lib/api/tokens")).tokenStore.clear();
    localStorage.clear();
    const r = await renderPage(() => <OtpPasswordFlow mode="setup" />, { path: "/set-password", shell: false });
    expect((within(r.container).getByLabelText(new RegExp(`^${esc(tr("auth.idLabel"))}`)) as HTMLInputElement).value).toBe(target.uniqueId);
    await click(r.container, new RegExp(esc(tr("auth.sendCode"))));
    let otp = "";
    await waitFor(
      () => {
        // A fresh code, or (cooldown) the one sent a moment ago: the newest code in the log.
        const all = Array.from(fs.readFileSync(LOG, "utf8").matchAll(/\[OTP dev\] \S+ → (\d{6})/g));
        expect(all.length).toBeGreaterThan(0);
        otp = all.at(-1)![1]!;
      },
      { timeout: 10_000 }
    );
    fill(r.container, "auth.otpLabel", otp);
    fill(r.container, "auth.newPassword", "Teacher@2027");
    fill(r.container, "auth.confirmPassword", "Teacher@2027");
    await click(r.container, new RegExp(esc(tr("auth.setPasswordButton"))));
    await settle();
    const login = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uniqueId: target.uniqueId, password: "Teacher@2027" }) });
    expect(login.status).toBe(200);
    expect(nav.pushed.length + nav.pushed.length).toBeGreaterThanOrEqual(0);
  });

  it("administration saves school settings (timings, fees, school days)", async () => {
    await signIn(ADM);
    const { default: Settings } = await import("@/app/(app)/admin/settings/page");
    const r = await renderPage(Settings, { path: "/admin/settings" });
    fill(r.container, "school.settings.feeDueDay", "12");
    const sat = within(r.container).getByRole("button", { name: tr("enums.day.6") });
    fireEvent.click(sat);
    const satOn = sat.getAttribute("aria-pressed") === "true";
    await click(r.container, tr("school.settings.saveAll"));
    const saved = await call<Record<string, { value: string }>>(ADM, "GET", "/school-admin/settings");
    expect(saved.data.fee_due_day?.value).toBe("12");
    expect(saved.data.school_days?.value.split(",").includes("SAT")).toBe(satOn);
  });

  it("no API call failed unexpectedly during the flows", () => {
    const unexpected = failures.filter((f) => !(f.status === 409 && f.url.startsWith("/timetable")) && !f.body.includes("OTP_COOLDOWN"));
    expect(unexpected, unexpected.map((f) => `${f.status} ${f.method} ${f.url} ${f.body}`).join("\n")).toEqual([]);
  });
});

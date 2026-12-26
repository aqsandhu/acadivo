/**
 * Live smoke render of every teacher / student / parent / shared page against
 * a real seeded API, in English and Urdu. Fails on: a crash, an error state,
 * or text that shows broken data ("undefined", "NaN", "[object Object]", "Invalid Date").
 * Not part of `vitest run` — see vitest.live.config.ts.
 */
import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/layout/AppShell";
import { ChildProvider } from "@/components/learner/ChildContext";
import { clearApiCache } from "@/lib/api/hooks";
import { tokenStore } from "@/lib/api/tokens";
import { nav } from "./setup";

import TeacherHome from "@/app/(app)/teacher/page";
import TeacherAttendance from "@/app/(app)/teacher/attendance/page";
import TeacherHomework from "@/app/(app)/teacher/homework/page";
import TeacherHomeworkOne from "@/app/(app)/teacher/homework/[id]/page";
import TeacherMarks from "@/app/(app)/teacher/marks/page";
import TeacherQuestions from "@/app/(app)/teacher/questions/page";
import TeacherReports from "@/app/(app)/teacher/reports/page";
import TeacherSend from "@/app/(app)/teacher/send/page";
import TeacherTimetable from "@/app/(app)/teacher/timetable/page";
import StudentHome from "@/app/(app)/student/page";
import StudentAttendance from "@/app/(app)/student/attendance/page";
import StudentFees from "@/app/(app)/student/fees/page";
import StudentHomework from "@/app/(app)/student/homework/page";
import StudentQuestions from "@/app/(app)/student/questions/page";
import StudentResults from "@/app/(app)/student/results/page";
import StudentTimetable from "@/app/(app)/student/timetable/page";
import ParentHome from "@/app/(app)/parent/page";
import ParentAttendance from "@/app/(app)/parent/attendance/page";
import ParentFees from "@/app/(app)/parent/fees/page";
import ParentHomework from "@/app/(app)/parent/homework/page";
import ParentReports from "@/app/(app)/parent/reports/page";
import ParentResults from "@/app/(app)/parent/results/page";
import ParentTeachers from "@/app/(app)/parent/teachers/page";
import ParentTimetable from "@/app/(app)/parent/timetable/page";
import Messages from "@/app/(app)/messages/page";
import Notices from "@/app/(app)/notices/page";
import Notifications from "@/app/(app)/notifications/page";
import Offers from "@/app/(app)/offers/page";
import Profile from "@/app/(app)/profile/page";

const API = (process.env.LIVE_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");
const PASSWORD = process.env.E2E_PASSWORD || "Acadivo@123";
const IDS = { TEACHER: process.env.E2E_TEACHER_ID || "TCH-LHR001-0001", STUDENT: process.env.E2E_STUDENT_ID || "STD-LHR001-0001", PARENT: process.env.E2E_PARENT_ID || "PRT-LHR001-0001" };
type Role = keyof typeof IDS;

const sessions: Partial<Record<Role, { tokens: { accessToken: string; refreshToken: string }; user: Record<string, unknown> }>> = {};

beforeAll(async () => {
  for (const role of Object.keys(IDS) as Role[]) {
    const res = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier: IDS[role], password: PASSWORD }) });
    const j = (await res.json()) as { data: { tokens: { accessToken: string; refreshToken: string }; user: Record<string, unknown> } };
    sessions[role] = j.data;
  }
});

afterEach(() => {
  cleanup();
  clearApiCache();
  localStorage.clear();
});

const BROKEN = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|\bnull\b/;

async function renderPage(role: Role, path: string, Page: ComponentType, locale: "en" | "ur", wrap?: (n: ReactNode) => ReactNode) {
  const s = sessions[role]!;
  // Same as the app after sign-in: access token in memory only (never in storage).
  tokenStore.setAccess(s.tokens.accessToken);
  tokenStore.setRoleHint(String(s.user.role));
  localStorage.setItem("acadivo.locale", locale);
  nav.pathname = path.split("?")[0]!;
  nav.search = new URLSearchParams(path.split("?")[1] ?? "");
  const errors: unknown[] = [];
  const onErr = (e: ErrorEvent) => errors.push(e.error ?? e.message);
  window.addEventListener("error", onErr);
  const page = <Page />;
  await act(async () => {
    render(
      <Providers locale={locale}>
        <AppShell>{wrap ? wrap(page) : page}</AppShell>
      </Providers>
    );
  });
  // Page heading visible, then wait until loaders are gone
  await waitFor(() => expect(document.querySelector("main h1, h1")).toBeTruthy(), { timeout: 15_000 });
  await waitFor(
    () => {
      expect(document.querySelector(".animate-pulse, [aria-busy='true']")).toBeNull();
    },
    { timeout: 20_000 }
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300));
  });
  window.removeEventListener("error", onErr);
  const main = document.querySelector("main") ?? document.body;
  const text = main.textContent ?? "";
  const alerts = Array.from(main.querySelectorAll("[role='alert']")).map((a) => a.textContent);
  return { text, alerts, errors, h1: document.querySelector("h1")?.textContent ?? "" };
}

const parentWrap = (n: ReactNode) => <ChildProvider>{n}</ChildProvider>;

const PAGES: Array<[Role, string, ComponentType, ((n: ReactNode) => ReactNode)?]> = [
  ["TEACHER", "/teacher", TeacherHome],
  ["TEACHER", "/teacher/attendance", TeacherAttendance],
  ["TEACHER", "/teacher/homework", TeacherHomework],
  ["TEACHER", "/teacher/marks", TeacherMarks],
  ["TEACHER", "/teacher/questions", TeacherQuestions],
  ["TEACHER", "/teacher/reports", TeacherReports],
  ["TEACHER", "/teacher/send", TeacherSend],
  ["TEACHER", "/teacher/timetable", TeacherTimetable],
  ["TEACHER", "/messages", Messages],
  ["TEACHER", "/notices", Notices],
  ["TEACHER", "/notifications", Notifications],
  ["TEACHER", "/offers", Offers],
  ["TEACHER", "/profile", Profile],
  ["STUDENT", "/student", StudentHome],
  ["STUDENT", "/student/attendance", StudentAttendance],
  ["STUDENT", "/student/fees", StudentFees],
  ["STUDENT", "/student/homework", StudentHomework],
  ["STUDENT", "/student/questions", StudentQuestions],
  ["STUDENT", "/student/results", StudentResults],
  ["STUDENT", "/student/timetable", StudentTimetable],
  ["STUDENT", "/notices", Notices],
  ["STUDENT", "/notifications", Notifications],
  ["STUDENT", "/offers", Offers],
  ["PARENT", "/parent", ParentHome, parentWrap],
  ["PARENT", "/parent/attendance", ParentAttendance, parentWrap],
  ["PARENT", "/parent/fees", ParentFees, parentWrap],
  ["PARENT", "/parent/homework", ParentHomework, parentWrap],
  ["PARENT", "/parent/reports", ParentReports, parentWrap],
  ["PARENT", "/parent/results", ParentResults, parentWrap],
  ["PARENT", "/parent/teachers", ParentTeachers, parentWrap],
  ["PARENT", "/parent/timetable", ParentTimetable, parentWrap],
  ["PARENT", "/messages", Messages],
  ["PARENT", "/notices", Notices],
  ["PARENT", "/notifications", Notifications],
  ["PARENT", "/offers", Offers],
  ["PARENT", "/profile", Profile],
];

for (const locale of ["en", "ur"] as const) {
  describe(`pages render with live data (${locale})`, () => {
    for (const [role, path, Page, wrap] of PAGES) {
      it(`${role} ${path}`, async () => {
        const r = await renderPage(role, path, Page, locale, wrap);
        expect(r.errors, "uncaught errors").toEqual([]);
        expect(r.alerts.filter(Boolean), "error states on the page").toEqual([]);
        const bad = r.text.match(BROKEN);
        expect(bad ? r.text.slice(Math.max(0, (bad.index ?? 0) - 80), (bad.index ?? 0) + 40) : null, "broken data in page text").toBeNull();
        expect(r.h1.trim().length).toBeGreaterThan(1);
        if (process.env.LIVE_DUMP) {
          const fs = await import("fs");
          fs.appendFileSync(process.env.LIVE_DUMP, `\n===== ${locale} ${role} ${path}\n${r.text.replace(/\s+/g, " ").slice(0, 1800)}\n`);
        }
      });
    }
  });
}

describe("teacher homework detail", () => {
  it("renders submissions for the latest homework", async () => {
    const s = sessions.TEACHER!;
    const list = (await (await fetch(`${API}/homework?limit=1`, { headers: { Authorization: `Bearer ${s.tokens.accessToken}` } })).json()) as { data: Array<{ id: string }> };
    expect(list.data?.length, JSON.stringify(list).slice(0, 200)).toBeGreaterThan(0);
    const id = list.data[0]!.id;
    nav.params = { id };
    const r = await renderPage("TEACHER", `/teacher/homework/${id}`, TeacherHomeworkOne, "en");
    expect(r.alerts.filter(Boolean)).toEqual([]);
    expect(r.text.match(BROKEN)).toBeNull();
    expect(screen.getAllByText(/./).length).toBeGreaterThan(3);
  });
});

// ── UI interactions against the live API ──

async function apiAs(role: Role, path: string, init?: RequestInit) {
  const s = sessions[role]!;
  const res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.tokens.accessToken}`, ...(init?.headers ?? {}) } });
  return (await res.json()) as { data: any };
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

describe("UI flows (live)", () => {
  it("teacher marks a student absent with the buttons and saves", async () => {
    const child = (await apiAs("PARENT", "/parent/children")).data[0];
    const q = `classId=${child.class.id}&sectionId=${child.section.id}`;
    await renderPage("TEACHER", `/teacher/attendance?${q}`, TeacherAttendance, "en");
    // On the school's weekly rest day the page first says so; marking takes one more tap.
    const plan = (await apiAs("TEACHER", `/attendance/class-sheet?${q}&date=${today()}`)).data.schoolDay;
    if (plan?.isSchoolDay === false && !screen.queryByRole("radiogroup", { name: `${child.firstName} ${child.lastName}` })) {
      fireEvent.click(await screen.findByRole("button", { name: "Mark anyway" }, { timeout: 15_000 }));
    }
    const group = await screen.findByRole("radiogroup", { name: `${child.firstName} ${child.lastName}` }, { timeout: 15_000 });
    fireEvent.click(within(group).getByRole("radio", { name: "Absent" }));
    expect(within(group).getByRole("radio", { name: "Absent" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Changes not saved yet: 1|^Not saved yet$/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save attendance/i }));
    });
    await waitFor(async () => {
      const sheet = await apiAs("TEACHER", `/attendance/class-sheet?${q}&date=${today()}`);
      expect(sheet.data.students.find((x: { studentId: string }) => x.studentId === child.id).status).toBe("ABSENT");
    }, { timeout: 10_000 });
    // restore
    await apiAs("TEACHER", "/attendance/mark", { method: "POST", body: JSON.stringify({ classId: child.class.id, sectionId: child.section.id, date: today(), records: [{ studentId: child.id, status: "PRESENT" }] }) });
  });

  it("student asks a teacher a question from the dialog", async () => {
    await renderPage("STUDENT", "/student/questions", StudentQuestions, "en");
    fireEvent.click(screen.getAllByRole("button", { name: /Ask a question/i })[0]!);
    const dialog = await screen.findByRole("dialog");
    // Teachers are tappable rows now (face, name, subject); a long list falls back to a drop-down.
    const picker = await within(dialog).findByTestId("teacher-picker", undefined, { timeout: 10_000 });
    await waitFor(() => expect(within(picker).getAllByRole("radio").length).toBeGreaterThan(0), { timeout: 10_000 });
    fireEvent.click(within(picker).getAllByRole("radio")[0]!);
    const text = `UI question ${Date.now()}`;
    fireEvent.change(within(dialog).getByLabelText(/Your question/i), { target: { value: text } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /^Send$/i }));
    });
    await waitFor(async () => {
      const mine = await apiAs("STUDENT", "/qa/questions?limit=5");
      expect(mine.data.some((x: { content: string }) => x.content === text)).toBe(true);
    }, { timeout: 10_000 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("parent switches the app to Urdu (RTL) from the profile, and the choice is saved", async () => {
    await renderPage("PARENT", "/profile", Profile, "en");
    const group = screen.getByRole("radiogroup", { name: /App language/i });
    await act(async () => {
      fireEvent.click(within(group).getByRole("radio", { name: "اردو" }));
    });
    await waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect(document.documentElement.lang).toBe("ur");
    expect(localStorage.getItem("acadivo.locale")).toBe("ur");
    await waitFor(async () => expect((await apiAs("PARENT", "/users/me/preferences")).data.language).toBe("ur"));
    // the heading is now Urdu
    expect(document.querySelector("h1")?.textContent).toMatch(/[\u0600-\u06FF]/);
    await apiAs("PARENT", "/users/me/preferences", { method: "PUT", body: JSON.stringify({ language: "en" }) });
    document.documentElement.dir = "ltr";
    document.documentElement.lang = "en";
  });

  it("parent mutes homework sounds only", async () => {
    await renderPage("PARENT", "/profile", Profile, "en");
    const sw = await screen.findByRole("switch", { name: "Homework" }, { timeout: 10_000 });
    await act(async () => {
      fireEvent.click(sw);
    });
    await waitFor(async () => {
      const p = await apiAs("PARENT", "/notifications/preferences");
      expect(p.data.categories.find((c: { category: string }) => c.category === "HOMEWORK").soundEnabled).toBe(false);
      expect(p.data.soundEnabled).toBe(true);
    });
    expect(JSON.parse(localStorage.getItem("acadivo.sound.categories") ?? "{}").HOMEWORK).toBe(false);
    await apiAs("PARENT", "/notifications/preferences", { method: "PUT", body: JSON.stringify({ categories: [{ category: "HOMEWORK", soundEnabled: true }] }) });
  });

  it("parent opens the pay dialog and is sent to the test gateway", async () => {
    const assign = vi.fn();
    const orig = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...orig, origin: orig.origin, assign } });
    try {
      await renderPage("PARENT", "/parent/fees", ParentFees, "en", parentWrap);
      const pay = screen.queryAllByRole("button", { name: /Pay online/i });
      if (!pay.length) return; // nothing due
      fireEvent.click(pay[0]!);
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/Amount/i), { target: { value: "100" } });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: /Continue to payment/i }));
      });
      await waitFor(() => expect(assign).toHaveBeenCalled(), { timeout: 10_000 });
      expect(String(assign.mock.calls[0]![0])).toMatch(/payments\/mock\/.+\?ref=/);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
  });

  it("chat: parent sends a message; teacher's typing and seen ticks show live", async () => {
    const { io } = await import("socket.io-client");
    const teacherId = String(sessions.TEACHER!.user.id);
    const conv = await apiAs("PARENT", "/communication/conversations", { method: "POST", body: JSON.stringify({ participantId: teacherId }) });
    const cid = String(conv.data.id ?? conv.data.conversationId);
    await renderPage("PARENT", `/messages?c=${cid}`, Messages, "en");
    const box = await screen.findByLabelText("Type a message…", {}, { timeout: 10_000 });
    const text = `UI chat ${Date.now()}`;
    fireEvent.change(box, { target: { value: text } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Send( message)?$/ }));
    });
    const log = screen.getByRole("log");
    await waitFor(() => expect(within(log).getByText(text)).toBeInTheDocument(), { timeout: 10_000 });
    await waitFor(() => expect(within(log).getAllByLabelText("Sent").length).toBeGreaterThan(0), { timeout: 10_000 });

    // Teacher (another device) starts typing, then opens the chat
    const ts = io(new URL(API).origin, { auth: { token: sessions.TEACHER!.tokens.accessToken }, transports: ["websocket"], reconnection: false });
    try {
      await new Promise<void>((res, rej) => {
        ts.on("connect", () => res());
        ts.on("connect_error", rej);
      });
      // wait until the page's own socket is up, then type
      await act(async () => {
        await new Promise((r) => setTimeout(r, 1500));
      });
      ts.emit("typing", { to: String(sessions.PARENT!.user.id), isTyping: true, conversationId: cid });
      await waitFor(() => expect(screen.getByText(/typing…/)).toBeInTheDocument(), { timeout: 8_000 });
      await apiAs("TEACHER", `/communication/conversations/${cid}/read`, { method: "PUT" });
      await waitFor(() => expect(within(log).getAllByLabelText("Seen").length).toBeGreaterThan(0), { timeout: 8_000 });
    } finally {
      ts.disconnect();
    }
  });

  it("notification bell counts up live when something new arrives", async () => {
    await renderPage("TEACHER", "/teacher", TeacherHome, "en");
    const bell = () => screen.getAllByRole("button", { name: /Notifications \((\d+) unread\)/ })[0]!;
    await waitFor(() => expect(bell()).toBeInTheDocument(), { timeout: 10_000 });
    const before = Number(bell().getAttribute("aria-label")!.match(/\((\d+)/)![1]);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    const teacherId = String(sessions.TEACHER!.user.id);
    const conv = await apiAs("PARENT", "/communication/conversations", { method: "POST", body: JSON.stringify({ participantId: teacherId }) });
    await apiAs("PARENT", `/communication/conversations/${String(conv.data.id ?? conv.data.conversationId)}/messages`, { method: "POST", body: JSON.stringify({ content: `Bell test ${Date.now()}` }) });
    await waitFor(() => expect(Number(bell().getAttribute("aria-label")!.match(/\((\d+)/)![1])).toBeGreaterThan(before), { timeout: 10_000 });
  });

  it("student opens new homework and submits an answer; teacher sees it", async () => {
    const child = (await apiAs("PARENT", "/parent/children")).data[0];
    const tc = (await apiAs("TEACHER", "/teacher/classes?limit=100")).data;
    const row = (Array.isArray(tc) ? tc : tc.classes).find((r: any) => r.classId === child.class.id && r.sectionId === child.section.id);
    const title = `UI homework ${Date.now()}`;
    const hw = await apiAs("TEACHER", "/homework", { method: "POST", body: JSON.stringify({ title, description: "Read page 10.", dueDate: new Date(Date.now() + 86400000).toISOString(), classId: child.class.id, sectionId: child.section.id, subjectId: row.subjects[0].id }) });
    await renderPage("STUDENT", "/student/homework", StudentHomework, "en");
    const card = await screen.findByRole("button", { name: new RegExp(title) }, { timeout: 10_000 });
    fireEvent.click(card);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Your answer/i), { target: { value: "I have read page 10." } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Submit homework" }));
    });
    await waitFor(async () => {
      const subs = await apiAs("TEACHER", `/homework/${hw.data.id}/submissions`);
      const mine = subs.data.submissions.find((x: any) => x.studentId === child.id);
      expect(mine.submission?.submissionText).toBe("I have read page 10.");
    }, { timeout: 10_000 });
  });

  it("parent asks a teacher for a progress report from the Teachers page", async () => {
    const child = (await apiAs("PARENT", "/parent/children")).data[0];
    const teacherId = String(sessions.TEACHER!.user.id);
    // clear a pending request with this teacher first (one at a time is allowed)
    const pending = await apiAs("TEACHER", "/report/requests?status=PENDING&limit=50");
    for (const r of pending.data.filter((x: any) => (x.parentId ?? x.parent?.id ?? x.parent?.userId) === sessions.PARENT!.user.id || x.studentId === child.id)) {
      await apiAs("TEACHER", `/report/requests/${r.id}/reject`, { method: "POST", body: JSON.stringify({ reason: "Clearing for UI test" }) });
    }
    await renderPage("PARENT", "/parent/teachers", ParentTeachers, "en", parentWrap);
    const name = `${(sessions.TEACHER!.user as any).firstName} ${(sessions.TEACHER!.user as any).lastName}`;
    const cardEl = (await screen.findByText(name, {}, { timeout: 10_000 })).closest("li") ?? document.body;
    fireEvent.click(within(cardEl as HTMLElement).getByRole("button", { name: /Request report/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Note for the teacher/i), { target: { value: "UI test request" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Request report/i }));
    });
    await waitFor(async () => {
      const list = await apiAs("TEACHER", "/report/requests?status=PENDING&limit=50");
      expect(list.data.some((x: any) => String(x.note ?? x.message ?? x.parentNote ?? "").includes("UI test request") || JSON.stringify(x).includes("UI test request"))).toBe(true);
    }, { timeout: 10_000 });
  });
});

/**
 * Wave 4 (AI + billing) against a REAL seeded API (mock AI provider, mock payment gateway):
 * pages render in English and Urdu without broken data, and the main flows work end to end.
 *   LIVE_API_URL=http://localhost:5110/api/v1 npx vitest run -c vitest.live.config.ts src/test/live/ai.live.tsx
 */
import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/layout/AppShell";
import { ChildProvider } from "@/components/learner/ChildContext";
import { clearApiCache } from "@/lib/api/hooks";
import { tokenStore } from "@/lib/api/tokens";
import { toBody, toForm } from "@/lib/api/aiSettings";
import { nav } from "./setup";

import PrincipalBilling from "@/app/(app)/principal/billing/page";
import AdminBilling from "@/app/(app)/admin/billing/page";
import ParentAi from "@/app/(app)/parent/ai/page";
import SuperAi from "@/app/(app)/super-admin/ai/page";
import TeacherQuestions from "@/app/(app)/teacher/questions/page";
import StudentQuestions from "@/app/(app)/student/questions/page";

const API = (process.env.LIVE_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");
const PASSWORD = process.env.E2E_PASSWORD || "Acadivo@123";
const IDS = {
  PRINCIPAL: "PRN-LHR001-0001",
  ADMIN: "ADM-LHR001-0001",
  TEACHER: "TCH-LHR001-0001",
  STUDENT: "STD-LHR001-0002",
  PARENT: "PRT-LHR001-0002",
  SUPER_ADMIN: "SA-0001",
};
type Role = keyof typeof IDS;
const sessions: Partial<
  Record<Role, { tokens: { accessToken: string }; user: Record<string, unknown> }>
> = {};

beforeAll(async () => {
  for (const role of Object.keys(IDS) as Role[]) {
    const res = await fetch(`${API}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: IDS[role], password: PASSWORD }),
    });
    const j = (await res.json()) as {
      data: { tokens: { accessToken: string }; user: Record<string, unknown> };
    };
    sessions[role] = j.data;
  }
});

afterEach(() => {
  cleanup();
  clearApiCache();
  localStorage.clear();
  sessionStorage.clear();
});

async function apiAs(role: Role, path: string, init?: RequestInit) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessions[role]!.tokens.accessToken}`,
      ...(init?.headers ?? {}),
    },
  });
  return {
    status: res.status,
    ...((await res.json()) as { data: any; error?: { code?: string } }),
  };
}

const BROKEN = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|\bnull\b/;

async function renderPage(
  role: Role,
  path: string,
  Page: ComponentType,
  locale: "en" | "ur",
  wrap?: (n: ReactNode) => ReactNode
) {
  const s = sessions[role]!;
  tokenStore.setAccess(s.tokens.accessToken);
  tokenStore.setRoleHint(String(s.user.role));
  localStorage.setItem("acadivo.locale", locale);
  nav.pathname = path.split("?")[0]!;
  nav.search = new URLSearchParams(path.split("?")[1] ?? "");
  const page = <Page />;
  await act(async () => {
    render(
      <Providers locale={locale}>
        <AppShell>{wrap ? wrap(page) : page}</AppShell>
      </Providers>
    );
  });
  await waitFor(() => expect(document.querySelector("main h1, h1")).toBeTruthy(), {
    timeout: 15_000,
  });
  await waitFor(
    () => expect(document.querySelector(".animate-pulse, [aria-busy='true']")).toBeNull(),
    { timeout: 20_000 }
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300));
  });
  const main = document.querySelector("main") ?? document.body;
  return {
    text: main.textContent ?? "",
    alerts: Array.from(main.querySelectorAll("[role='alert']"))
      .map((a) => a.textContent)
      .filter(Boolean),
  };
}

const parentWrap = (n: ReactNode) => <ChildProvider>{n}</ChildProvider>;
const PAGES: Array<[Role, string, ComponentType, ((n: ReactNode) => ReactNode)?]> = [
  ["PRINCIPAL", "/principal/billing", PrincipalBilling],
  ["ADMIN", "/admin/billing", AdminBilling],
  ["PARENT", "/parent/ai", ParentAi, parentWrap],
  ["SUPER_ADMIN", "/super-admin/ai", SuperAi],
  ["STUDENT", "/student/questions", StudentQuestions],
];

for (const locale of ["en", "ur"] as const) {
  describe(`AI + billing pages render with live data (${locale})`, () => {
    for (const [role, path, Page, wrap] of PAGES) {
      it(`${role} ${path}`, async () => {
        const r = await renderPage(role, path, Page, locale, wrap);
        expect(r.alerts).toEqual([]);
        const bad = r.text.match(BROKEN);
        expect(
          bad ? r.text.slice(Math.max(0, (bad.index ?? 0) - 80), (bad.index ?? 0) + 40) : null
        ).toBeNull();
        if (path.endsWith("/billing")) {
          expect(screen.getByTestId("free-banner")).toBeInTheDocument();
          // Prices come from the API (2,999 / 6,999 / 14,999 by default).
          expect(screen.getByTestId("plan-PREMIUM").textContent).toMatch(/14,999/);
        }
      });
    }
  });
}

describe("AI flows (live)", () => {
  it("teacher: AI writes the answer into the box; the sent answer is marked AI-assisted", async () => {
    const teachers = await apiAs("STUDENT", "/qa/teachers");
    const list = (
      Array.isArray(teachers.data) ? teachers.data : (teachers.data.teachers ?? teachers.data.items)
    ) as Array<{ id: string; uniqueId?: string; user?: { uniqueId?: string } }>;
    const teacher = list.find((x) => (x.uniqueId ?? x.user?.uniqueId) === IDS.TEACHER) ?? list[0]!;
    const asked = await apiAs("STUDENT", "/qa/questions", {
      method: "POST",
      body: JSON.stringify({
        teacherId: teacher.id,
        content: "Why is the sky blue during the day?",
      }),
    });
    const qid = asked.data.id as string;
    // Sign in as the teacher the question went to.
    if ((teacher.uniqueId ?? teacher.user?.uniqueId) !== IDS.TEACHER) {
      const res = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: teacher.uniqueId ?? teacher.user?.uniqueId,
          password: PASSWORD,
        }),
      });
      sessions.TEACHER = ((await res.json()) as { data: never }).data;
    }
    await renderPage("TEACHER", `/teacher/questions?open=${qid}`, TeacherQuestions, "en");
    const dialog = await screen.findByRole("dialog", {}, { timeout: 15_000 });
    const write = await within(dialog).findByRole(
      "button",
      { name: /write full answer with ai/i },
      { timeout: 15_000 }
    );
    expect(
      within(dialog).getByRole("button", { name: /improve my answer with ai/i })
    ).toBeDisabled();
    fireEvent.click(write);
    const box = within(dialog).getByRole("textbox", {
      name: /your answer/i,
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value.length).toBeGreaterThan(10), { timeout: 30_000 });
    expect(within(dialog).getByText(/ai can make mistakes/i)).toBeInTheDocument();
    // Nothing was sent yet.
    expect((await apiAs("TEACHER", `/qa/questions/${qid}`)).data.status).toBe("OPEN");
    fireEvent.change(box, { target: { value: `${box.value}\n(checked by teacher)` } });
    fireEvent.click(within(dialog).getByRole("button", { name: /send answer/i }));
    await waitFor(
      async () =>
        expect((await apiAs("TEACHER", `/qa/questions/${qid}`)).data.status).toBe("ANSWERED"),
      { timeout: 15_000 }
    );
    const q = (await apiAs("TEACHER", `/qa/questions/${qid}`)).data;
    expect(q.aiAssisted).toBe(true);
    expect(q.answer).toMatch(/checked by teacher/);
  });

  it("student: subscribe (mock gateway) then check & explain with AI", async () => {
    const st = await apiAs("STUDENT", "/billing/student-ai");
    if (!st.data.active) {
      const c = await apiAs("STUDENT", "/billing/student-ai/checkout", {
        method: "POST",
        body: "{}",
      });
      expect(c.data.checkoutUrl).toMatch(/\/payments\/mock\//);
      const ok = await apiAs("STUDENT", `/billing/payments/${c.data.paymentId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ success: true }),
      });
      expect(ok.data.status).toBe("COMPLETED");
    }
    await renderPage("STUDENT", "/student/questions", StudentQuestions, "en");
    const buttons = await screen.findAllByRole(
      "button",
      { name: /check & explain with ai/i },
      { timeout: 15_000 }
    );
    fireEvent.click(buttons[0]!);
    const card = await screen.findByTestId("ai-verify-card", {}, { timeout: 30_000 });
    expect(card.textContent).toMatch(/Correct|Partly correct|Teacher will review/);
    expect(card.textContent).toMatch(/today — after that answers continue with a simpler AI model|checks today — today's/);
    expect(card.textContent).not.toMatch(BROKEN);
    expect(screen.getAllByTestId("ai-assisted-badge").length).toBeGreaterThan(0);
  });

  it("super admin: the settings form round-trips through the strict PUT", async () => {
    const before = await apiAs("SUPER_ADMIN", "/super-admin/ai/settings");
    const form = toForm(before.data);
    expect(form.providers.length).toBeGreaterThan(0);
    form.tiers.BASIC.monthlyRequests = String(Number(form.tiers.BASIC.monthlyRequests) + 1);
    const put = await apiAs("SUPER_ADMIN", "/super-admin/ai/settings", {
      method: "PUT",
      body: JSON.stringify(toBody(form)),
    });
    expect(put.status, JSON.stringify(put).slice(0, 300)).toBe(200);
    expect(put.data.tiers.BASIC.monthlyRequests).toBe(Number(form.tiers.BASIC.monthlyRequests));
    // Put it back.
    const restore = await apiAs("SUPER_ADMIN", "/super-admin/ai/settings", {
      method: "PUT",
      body: JSON.stringify(toBody(toForm(before.data))),
    });
    expect(restore.status).toBe(200);
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { call, failures, installFetchSpy, renderPage, signIn, textProblems } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

const SA = process.env.LIVE_SA_ID || "SA-0001";
const PRN = process.env.LIVE_PRINCIPAL_ID || "PRN-LHR001-0001";
const ADM = process.env.LIVE_ADMIN_ID || "ADM-LHR001-0001";

type Mod = { default: React.ComponentType };
const PAGES: Array<{ who: string; path: string; load: () => Promise<Mod>; params?: () => Promise<Record<string, string>> }> = [
  { who: SA, path: "/super-admin", load: () => import("@/app/(app)/super-admin/page") },
  { who: SA, path: "/super-admin/schools", load: () => import("@/app/(app)/super-admin/schools/page") },
  {
    who: SA,
    path: "/super-admin/schools/[id]",
    load: () => import("@/app/(app)/super-admin/schools/[id]/page"),
    params: async () => {
      const r = await call<Array<{ id: string; code: string }>>(SA, "GET", "/super-admin/schools?limit=50");
      return { id: r.data.find((s) => s.code === "LHR001")!.id };
    },
  },
  { who: SA, path: "/super-admin/subscriptions", load: () => import("@/app/(app)/super-admin/subscriptions/page") },
  { who: SA, path: "/super-admin/analytics", load: () => import("@/app/(app)/super-admin/analytics/page") },
  { who: SA, path: "/super-admin/broadcast", load: () => import("@/app/(app)/super-admin/broadcast/page") },
  { who: SA, path: "/super-admin/ads", load: () => import("@/app/(app)/super-admin/ads/page") },
  { who: SA, path: "/super-admin/users", load: () => import("@/app/(app)/super-admin/users/page") },
  { who: SA, path: "/super-admin/team", load: () => import("@/app/(app)/super-admin/team/page") },
  { who: SA, path: "/super-admin/audit", load: () => import("@/app/(app)/super-admin/audit/page") },
  { who: PRN, path: "/principal", load: () => import("@/app/(app)/principal/page") },
  { who: PRN, path: "/principal/send", load: () => import("@/app/(app)/principal/send/page") },
  { who: PRN, path: "/principal/reports", load: () => import("@/app/(app)/principal/reports/page") },
  { who: PRN, path: "/principal/teachers", load: () => import("@/app/(app)/principal/teachers/page") },
  { who: PRN, path: "/principal/students", load: () => import("@/app/(app)/principal/students/page") },
  { who: PRN, path: "/principal/parents", load: () => import("@/app/(app)/principal/parents/page") },
  { who: PRN, path: "/principal/timetable", load: () => import("@/app/(app)/principal/timetable/page") },
  { who: PRN, path: "/principal/fees", load: () => import("@/app/(app)/principal/fees/page") },
  { who: PRN, path: "/principal/exams", load: () => import("@/app/(app)/principal/exams/page") },
  { who: PRN, path: "/principal/grading", load: () => import("@/app/(app)/principal/grading/page") },
  { who: PRN, path: "/notices", load: () => import("@/app/(app)/notices/page") },
  { who: PRN, path: "/messages", load: () => import("@/app/(app)/messages/page") },
  { who: ADM, path: "/admin", load: () => import("@/app/(app)/admin/page") },
  { who: ADM, path: "/admin/teachers", load: () => import("@/app/(app)/admin/teachers/page") },
  { who: ADM, path: "/admin/students", load: () => import("@/app/(app)/admin/students/page") },
  { who: ADM, path: "/admin/parents", load: () => import("@/app/(app)/admin/parents/page") },
  { who: ADM, path: "/admin/classes", load: () => import("@/app/(app)/admin/classes/page") },
  { who: ADM, path: "/admin/subjects", load: () => import("@/app/(app)/admin/subjects/page") },
  { who: ADM, path: "/admin/timetable", load: () => import("@/app/(app)/admin/timetable/page") },
  { who: ADM, path: "/admin/attendance", load: () => import("@/app/(app)/admin/attendance/page") },
  { who: ADM, path: "/admin/exams", load: () => import("@/app/(app)/admin/exams/page") },
  { who: ADM, path: "/admin/grading", load: () => import("@/app/(app)/admin/grading/page") },
  { who: ADM, path: "/admin/fees", load: () => import("@/app/(app)/admin/fees/page") },
  { who: ADM, path: "/admin/analytics", load: () => import("@/app/(app)/admin/analytics/page") },
  { who: ADM, path: "/admin/teacher-activity", load: () => import("@/app/(app)/admin/teacher-activity/page") },
  { who: ADM, path: "/admin/send", load: () => import("@/app/(app)/admin/send/page") },
  { who: ADM, path: "/admin/settings", load: () => import("@/app/(app)/admin/settings/page") },
  { who: ADM, path: "/notices", load: () => import("@/app/(app)/notices/page") },
];

const ONLY = process.env.LIVE_ONLY;

describe("staff pages render against the live API", () => {
  beforeAll(() => installFetchSpy());
  afterAll(() => cleanup());

  for (const locale of ["en", "ur"] as const) {
    for (const p of PAGES.filter((x) => !ONLY || x.path.includes(ONLY))) {
      it(`${locale} ${p.who} ${p.path}`, async () => {
        const errors: string[] = [];
        const origError = console.error;
        console.error = (...a: unknown[]) => {
          errors.push(a.map(String).join(" ").slice(0, 300));
        };
        try {
          await signIn(p.who);
          const params = p.params ? await p.params() : {};
          failures.length = 0;
          const mod = await p.load();
          const layout = p.path.startsWith("/super-admin") ? (await import("@/app/(app)/super-admin/layout")).default : undefined;
          const r = await renderPage(mod.default, { path: p.path.replace("[id]", params.id ?? ""), params, locale, layout });
          const problems = [
            ...textProblems(r.container),
            ...failures.map((f) => `API ${f.status} ${f.method} ${f.url} ${f.body}`),
            ...errors.filter((e) => !/act\(|not wrapped in act|ReactDOMTestUtils|socket|Encountered a script tag/i.test(e)).map((e) => `console.error: ${e}`),
          ];
          if (process.env.LIVE_DUMP) console.log(`\n==== ${p.path} [${locale}]\n${(r.container.textContent ?? "").slice(0, 3000)}`);
          expect(problems, problems.join("\n")).toEqual([]);
        } finally {
          console.error = origError;
        }
      });
    }
  }
});

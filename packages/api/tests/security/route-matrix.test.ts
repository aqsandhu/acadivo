/**
 * Authorization matrix (OWASP ASVS V4 / API Top 10: BOLA + BFLA).
 *
 * Walks the live Express router and, for EVERY route:
 *   1. it must be listed in route-matrix.data.ts (public allow-list or role matrix);
 *   2. protected routes answer 401 without a token, with a garbage token and with a token
 *      signed by the wrong key;
 *   3. every role outside the route's allowed list is refused by the role guard (403
 *      RBAC_FORBIDDEN) and every allowed role gets past it.
 */
import { randomUUID } from "crypto";
import { app, request, getApp, loginAs, bearer, Session } from "../helpers";
import { signToken } from "../../src/utils/jwt";
import jwt from "jsonwebtoken";
import { listRoutes, concretePath, routeKey, RouteInfo } from "./routes";
import { PUBLIC_ROUTES, ROLE_MATRIX } from "./route-matrix.data";

const SHORT: Record<string, string> = { SA: "SUPER_ADMIN", PR: "PRINCIPAL", AD: "ADMIN", TE: "TEACHER", ST: "STUDENT", PA: "PARENT", DR: "DRIVER", AL: "ALUMNI", CA: "CASHIER", SC: "SUPER_CASHIER" };
const ROLES = Object.values(SHORT);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (r: RouteInfo, headers: Record<string, string> = {}) => (request(app) as any)[r.method.toLowerCase()](concretePath(r.path)).set(headers);

/** Refused by authentication or by the role guard (ownership 403s carry other codes). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const refusedByRoleGuard = (res: any) => res.status === 401 || (res.status === 403 && res.body?.error?.code === "RBAC_FORBIDDEN");

describe("authorization matrix — every route", () => {
  let routes: RouteInfo[];
  let protectedRoutes: RouteInfo[];
  const sessions: Record<string, Session> = {};

  beforeAll(async () => {
    routes = listRoutes(getApp());
    protectedRoutes = routes.filter((r) => !PUBLIC_ROUTES.includes(routeKey(r)));
    for (const role of ROLES) sessions[role] = await loginAs(role as never);
  });

  it("finds the whole API (sanity check on the route walker)", () => {
    expect(routes.length).toBeGreaterThan(350);
    for (const prefix of ["auth", "super-admin", "principal", "school-admin", "teacher", "student", "parent", "fee", "result", "report", "communication", "advertisement", "upload", "qa", "exams", "homework", "timetable", "attendance", "marks", "export", "import", "notifications", "users"]) {
      expect([prefix, routes.some((r) => r.path.startsWith(`/api/v1/${prefix}`))]).toEqual([prefix, true]);
    }
  });

  it("every route is declared in the reviewed matrix, and the matrix has no stale entries", () => {
    const live = new Set(routes.map(routeKey));
    const undeclared = [...live].filter((k) => !PUBLIC_ROUTES.includes(k) && !(k in ROLE_MATRIX));
    const stale = [...PUBLIC_ROUTES, ...Object.keys(ROLE_MATRIX)].filter((k) => !live.has(k));
    expect({ undeclared, stale }).toEqual({ undeclared: [], stale: [] });
  });

  it("the public allow-list contains only health, sign-in/recovery, API description and metrics endpoints", () => {
    for (const key of PUBLIC_ROUTES) {
      expect(key).toMatch(/^(GET \/(health)?$|GET \/api\/v1\/health(\/(live|db|redis|deep))?$|GET \/api\/docs\/openapi\.(json|yaml)$|GET \/api\/v1\/metrics(\/json)?$|POST \/api\/v1\/auth\/(login|refresh|2fa\/verify|2fa\/login|verify-2fa|forgot-password|reset-password(\/check)?|first-login\/(request-otp|set-password)|parent\/(initiate-password-setup|verify-otp-set-password)|setup-parent-password)$)/);
    }
  });

  it("no protected route is reachable without a valid access token", async () => {
    const forged = jwt.sign({ userId: sessions.SUPER_ADMIN.user.id, role: "SUPER_ADMIN", tenantId: sessions.SUPER_ADMIN.user.tenantId, uniqueId: "SA-0001", type: "access" }, "not-the-real-secret-not-the-real-secret", { expiresIn: "5m" });
    const unsigned = jwt.sign({ userId: sessions.SUPER_ADMIN.user.id, role: "SUPER_ADMIN", type: "access" }, "", { algorithm: "none" });
    const leaks: string[] = [];
    for (const r of protectedRoutes) {
      const attempts: Array<[string, Record<string, string>]> = [
        ["no token", {}],
        ["garbage token", { Authorization: "Bearer not.a.jwt" }],
        ["wrong signing key", { Authorization: `Bearer ${forged}` }],
        ["alg=none", { Authorization: `Bearer ${unsigned}` }],
      ];
      for (const [label, headers] of attempts) {
        const res = await call(r, headers);
        if (res.status !== 401) leaks.push(`${routeKey(r)} [${label}] → ${res.status}`);
      }
    }
    expect(leaks).toEqual([]);
  }, 300000);

  it("every route refuses the roles it is not meant for, and admits the roles it is", async () => {
    const wrong: string[] = [];
    for (const r of protectedRoutes) {
      const allowed = (ROLE_MATRIX[routeKey(r)] ?? "").split(" ").filter(Boolean).map((s) => SHORT[s]);
      for (const role of ROLES) {
        // logout revokes the access token it is called with → give those probes a throw-away token
        const auth = /\/auth\/logout/.test(r.path) ? bearer(signToken({ userId: sessions[role].user.id, role, tenantId: sessions[role].user.tenantId, uniqueId: sessions[role].user.uniqueId, type: "access" }, { jwtid: randomUUID() })) : sessions[role].auth;
        const res = await call(r, auth);
        const refused = refusedByRoleGuard(res);
        if (allowed.includes(role) && refused) wrong.push(`${routeKey(r)}: ${role} should be allowed, got ${res.status} ${res.body?.error?.code ?? ""}`);
        if (!allowed.includes(role) && !refused) wrong.push(`${routeKey(r)}: ${role} must be refused, got ${res.status}`);
        if (res.status >= 500) wrong.push(`${routeKey(r)}: ${role} → ${res.status} (server error on a probe request)`);
      }
    }
    expect(wrong).toEqual([]);
  }, 600000);
});

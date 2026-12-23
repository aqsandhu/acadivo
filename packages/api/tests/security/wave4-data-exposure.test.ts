/**
 * Wave 4 security review — data exposure sweep extended to the new roles and modules.
 * Every GET route of the API is called by a van driver, an alumnus, and by roles that must not
 * see a van's position; responses are scanned for secrets, provider keys, other people's
 * addresses / identity numbers and live coordinates.
 */
import "../setup/env";
import { app, request, getApp, prisma, loginAs, bearer, tokenFor, Session } from "../helpers";
import { listRoutes } from "./routes";
import { resolve } from "./resolve";
import { seedSchool, SeededSchool } from "./fixtures";
import { protectCnic } from "../../src/modules/auth/identity.utils";

const API = "/api/v1";
const PROVIDER_KEY = "sk-provider-SENTINEL-4c2b0f";
const JITSI_SECRET = "jitsi-SENTINEL-secret-77aa";
const CNIC = "35202-7654321-9";

const FORBIDDEN_KEYS = /^(passwordHash|password|twoFactorSecret|twoFactorTempSecret|twoFactorBackupCodes|codeHash|tokenHash|cnicHash|otp|otpCode|refreshTokenHash|resetToken|apiKey|secret)$/i;
function scan(value: unknown, where: string, out: string[], trail = ""): void {
  if (Array.isArray(value)) return value.forEach((v, i) => scan(v, where, out, `${trail}[${i > 0 ? "n" : 0}]`));
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.test(k) && v !== null && v !== undefined) out.push(`${where}: key ${trail}.${k}`);
      scan(v, where, out, `${trail}.${k}`);
    }
  }
}

describe("wave 4 data exposure sweep", () => {
  let S: SeededSchool;
  let owner: Session;
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const [k, v] of Object.entries({ AI_PROVIDER_DEEPSEEK_API_KEY: PROVIDER_KEY, AI_PROVIDER_ANTHROPIC_API_KEY: PROVIDER_KEY, AI_PROVIDER_CUSTOM_API_KEY: PROVIDER_KEY, JITSI_APP_SECRET: JITSI_SECRET, JITSI_APP_ID: "acadivo" })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    S = await seedSchool();
    owner = await loginAs("SUPER_ADMIN");
    // every person of the school carries a CNIC: none may reach a driver or an alumnus
    await prisma.user.updateMany({ where: { tenantId: S.tenantId }, data: protectCnic(CNIC) });
  }, 120000);
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await prisma.$disconnect();
  });

  it("no GET response of a driver, alumnus, teacher, other family or platform admin leaks secrets, keys, identity numbers, addresses or a van's position", async () => {
    const u = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
    const [driver, alumnus] = await Promise.all([u(S.ids.driver), u(S.ids.alumnus)]);
    const actors: Array<{ role: string; token: string; qs: string; mayLocate: boolean; narrow: boolean }> = [
      { role: "DRIVER", token: tokenFor(driver), qs: "", mayLocate: true, narrow: true },
      { role: "ALUMNI", token: tokenFor(alumnus), qs: "", mayLocate: false, narrow: true },
      { role: "TEACHER", token: S.mathTeacher.token, qs: "", mayLocate: false, narrow: false },
      { role: "PARENT (child not on the van)", token: S.parent2.token, qs: "", mayLocate: false, narrow: false },
      { role: "STUDENT (not on the van)", token: S.s2.token, qs: "", mayLocate: false, narrow: false },
      { role: "SUPER_ADMIN", token: owner.token, qs: `tenantId=${S.tenantId}`, mayLocate: true, narrow: false },
    ];
    const routes = listRoutes(getApp()).filter((r) => r.method === "GET" && r.path.startsWith(API) && !/\/(health|metrics)/.test(r.path));
    const problems: string[] = [];
    let bodies = 0;
    for (const r of routes) {
      const superAdminArea = /\/(super-admin|advertisement\/admin)/.test(r.path);
      let url = r.path;
      if (r.path.includes(":")) {
        const params = superAdminArea ? { id: /schools/.test(r.path) ? S.tenantId : /users/.test(r.path) ? S.principal.id : S.ids.student } : resolve(r.path, S.ids);
        if (!params) continue;
        url = r.path.replace(/:([A-Za-z]+)/g, (_m, n) => (params as Record<string, string>)[n] ?? (params as Record<string, string>).id);
      }
      const ownAccount = /\/(auth|users|user|notifications)\b/.test(r.path) || /\/alumni\/me$/.test(r.path);
      // The platform's audited single-profile view shows the full number on purpose (wave 2, F4).
      const fullCnicAllowed = r.path === `${API}/super-admin/users/:id`;
      for (const a of actors) {
        const res = await request(app).get(a.qs ? `${url}?${a.qs}&limit=100` : `${url}?limit=100`).set(bearer(a.token));
        const where = `GET ${r.path.replace(API, "")} as ${a.role}`;
        if (res.status >= 500) problems.push(`${where} → ${res.status}`);
        if (a.narrow && res.status === 200 && !/^\/api\/v1\/(transport|alumni|auth|users|user|notifications)\b/.test(r.path)) problems.push(`${where} → 200 outside the role's modules`);
        if (res.status !== 200 || !/json/.test(String(res.headers["content-type"]))) continue;
        bodies++;
        const text = JSON.stringify(res.body);
        scan(res.body, where, problems);
        for (const [label, needle] of [["provider key", PROVIDER_KEY], ["Jitsi secret", JITSI_SECRET], ["CNIC", CNIC], ["CNIC digits", "7654321"], ["encrypted blob", "enc:v1:"]] as const) {
          if (text.includes(needle) && !(fullCnicAllowed && label.startsWith("CNIC"))) problems.push(`${where}: ${label}`);
        }
        if (!ownAccount && (a.role === "DRIVER" || a.role === "ALUMNI") && text.includes(`${S.marker} house`)) problems.push(`${where}: someone's home address`);
        if (!a.mayLocate && /"(lat|lastLat)":31\.5\b/.test(text)) problems.push(`${where}: live van position`);
        if (a.role === "ALUMNI" && /"(phone|email)":"[^"]+"/.test(text) && !ownAccount) problems.push(`${where}: contact details`);
      }
    }
    expect([...new Set(problems)]).toEqual([]);
    expect(bodies).toBeGreaterThan(300);
  }, 600000);
});

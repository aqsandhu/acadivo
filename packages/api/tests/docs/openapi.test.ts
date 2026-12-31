/**
 * The OpenAPI spec (docs/openapi.yaml) must describe every route the app really mounts, with the
 * same role guards — so the documentation cannot drift from the code.
 * When this fails: run `npm run docs:openapi` in packages/api and commit docs/openapi.yaml.
 */
import fs from "fs";
import YAML from "yaml";
import request from "supertest";
import { installRouteTags, collectRoutes, RouteInfo } from "../../scripts/openapi/route-inspector";
import { SPEC_PATH } from "../../scripts/openapi/generate";

installRouteTags();
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require("../../src/app");

const METHODS = ["get", "post", "put", "patch", "delete"];
const ALL_ROLES = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"];

describe("OpenAPI spec (docs/openapi.yaml)", () => {
  const spec = YAML.parse(fs.readFileSync(SPEC_PATH, "utf8"));
  const routes: RouteInfo[] = collectRoutes(app).filter((r) => !r.path.startsWith("/api/docs"));
  const key = (m: string, p: string) => `${m.toUpperCase()} ${p}`;

  it("is OpenAPI 3.1 with bearer auth and the shared envelopes", () => {
    expect(spec.openapi).toMatch(/^3\.1\./);
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({ type: "http", scheme: "bearer" });
    for (const s of ["ApiSuccess", "ApiError", "PaginationMeta"]) expect(spec.components.schemas[s]).toBeDefined();
  });

  it("finds the mounted routes", () => {
    expect(routes.length).toBeGreaterThan(300);
  });

  it("documents every mounted route (method + path)", () => {
    const missing = routes.filter((r) => !spec.paths?.[r.path]?.[r.method]).map((r) => key(r.method, r.path));
    expect(missing).toEqual([]);
  });

  it("documents no route that no longer exists", () => {
    const live = new Set(routes.map((r) => key(r.method, r.path)));
    const stale: string[] = [];
    for (const [p, item] of Object.entries<any>(spec.paths)) {
      for (const m of Object.keys(item)) if (METHODS.includes(m) && !live.has(key(m, p))) stale.push(key(m, p));
    }
    expect(stale).toEqual([]);
  });

  it("states the same roles (x-roles) and auth as the code", () => {
    const wrong: string[] = [];
    for (const r of routes) {
      const op = spec.paths?.[r.path]?.[r.method];
      if (!op) continue;
      const expected = r.auth ? [...(r.roles ?? ALL_ROLES)].sort() : [];
      const actual = [...(op["x-roles"] ?? [])].sort();
      const secured = Array.isArray(op.security) && op.security.length > 0;
      if (JSON.stringify(expected) !== JSON.stringify(actual) || secured !== r.auth) {
        wrong.push(`${key(r.method, r.path)}: code=${expected.join(",") || "public"} spec=${actual.join(",") || "public"}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("declares every path parameter", () => {
    const bad: string[] = [];
    for (const [p, item] of Object.entries<any>(spec.paths)) {
      const names = [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      for (const [m, op] of Object.entries<any>(item)) {
        const declared = (op.parameters ?? []).filter((x: any) => x.in === "path").map((x: any) => x.name);
        for (const n of names) if (!declared.includes(n)) bad.push(`${key(m, p)} :${n}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("serves Swagger UI and the spec outside production", async () => {
    const json = await request(app).get("/api/docs/openapi.json");
    expect(json.status).toBe(200);
    expect(json.body.openapi).toMatch(/^3\.1\./);
    const ui = await request(app).get("/api/docs/");
    expect(ui.status).toBe(200);
    expect(ui.text).toContain("swagger-ui");
  });
});

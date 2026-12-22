/**
 * @file scripts/openapi/route-inspector.ts
 * @description Reads the real Express router stack of the API so the OpenAPI spec is generated
 * from code (and a test can prove the spec has not drifted).
 *
 *   installRouteTags()  — call BEFORE the app is imported. Wraps the middleware factories
 *                         (authorize, validate*, requireSuperAdminPermission…) so every handler
 *                         they return carries a marker (__roles / __schema / __saPermissions).
 *   collectRoutes(app)  — walks app._router.stack recursively and returns one entry per
 *                         method + path with the roles, auth flag and validation schemas found.
 *
 * Only the tagging touches module exports; nothing changes at runtime for the real server.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import path from "path";

export type Source = "body" | "query" | "params";

export interface RouteValidator {
  source: Source;
  schema: any;
}

export interface RouteInfo {
  method: string; // lower case
  /** Express style, e.g. /api/v1/teacher/classes/:classId/students */
  expressPath: string;
  /** OpenAPI style, e.g. /api/v1/teacher/classes/{classId}/students */
  path: string;
  /** Effective roles (intersection of every role guard on the way), null = no role guard. */
  roles: string[] | null;
  /** True when a bearer token is required. */
  auth: boolean;
  /** Super-admin granular permissions required (any of / all of as tagged). */
  saPermissions: string[];
  validators: RouteValidator[];
  multipart: boolean;
}

const SRC = path.resolve(__dirname, "../../src");
let installed = false;

function tag(fn: any, key: string, value: unknown) {
  if (typeof fn === "function") {
    try {
      Object.defineProperty(fn, key, { value, enumerable: false, configurable: true });
    } catch {
      /* frozen — ignore */
    }
  }
  return fn;
}

/** Wraps a module export (factory) so its result gets tagged. */
function wrapFactory(mod: any, name: string, tagger: (result: any, args: any[]) => void) {
  const original = mod?.[name];
  if (typeof original !== "function" || original.__openapiWrapped) return;
  const wrapped = function (this: any, ...args: any[]) {
    const result = original.apply(this, args);
    tagger(result, args);
    return result;
  };
  Object.defineProperty(wrapped, "__openapiWrapped", { value: true });
  try {
    mod[name] = wrapped;
  } catch {
    /* read-only export — leave as is */
  }
}

export function installRouteTags(): void {
  if (installed) return;
  installed = true;

  const auth = require(path.join(SRC, "middleware/auth"));
  const authTagger = (result: any, args: any[]) => tag(result, "__roles", (args as any[]).flat());
  wrapFactory(auth, "authorize", authTagger);
  wrapFactory(auth, "requireRoles", authTagger);
  tag(auth.authMiddleware, "__auth", true);
  for (const [name, roles] of Object.entries({
    requireSuperAdmin: ["SUPER_ADMIN"],
    requireAdmin: ["ADMIN", "SUPER_ADMIN"],
    requirePrincipal: ["PRINCIPAL", "SUPER_ADMIN"],
    requireTeacher: ["TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"],
    requireStudent: ["STUDENT", "SUPER_ADMIN"],
    requireParent: ["PARENT", "SUPER_ADMIN"],
  })) {
    tag(auth[name], "__roles", roles);
  }

  try {
    const rbac = require(path.join(SRC, "middleware/rbac"));
    wrapFactory(rbac, "requireRole", authTagger);
    wrapFactory(rbac, "rbacMiddleware", (r, a) => tag(r, "__roles", (a[0] ?? []).slice()));
    for (const [name, roles] of Object.entries({
      requireSuperAdmin: ["SUPER_ADMIN"],
      requireAdmin: ["ADMIN", "SUPER_ADMIN"],
      requirePrincipal: ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"],
      requireTeacher: ["TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"],
      requireStudent: ["STUDENT", "TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"],
      requireParent: ["PARENT", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"],
    })) {
      tag(rbac[name], "__roles", roles);
    }
  } catch {
    /* optional module */
  }

  try {
    const access = require(path.join(SRC, "modules/communication/access"));
    tag(access.ensureAuth, "__auth", true);
  } catch {
    /* optional */
  }

  const v = require(path.join(SRC, "middleware/validate"));
  const vTagger = (source?: Source) => (result: any, args: any[]) =>
    tag(result, "__validator", { schema: args[0], source: source ?? (args[1] as Source) ?? "body" });
  wrapFactory(v, "validate", vTagger());
  if (v.default === v.validate || v.default?.name === "validate") {
    wrapFactory(v, "default", vTagger());
  }
  wrapFactory(v, "validateBody", vTagger("body"));
  wrapFactory(v, "validateQuery", vTagger("query"));
  wrapFactory(v, "validateParams", vTagger("params"));

  try {
    const sa = require(path.join(SRC, "middleware/superAdminPermissions"));
    wrapFactory(sa, "requireSuperAdminPermission", (r, a) => tag(r, "__saPermissions", { mode: "all", keys: a.flat() }));
    wrapFactory(sa, "requireAnySuperAdminPermission", (r, a) => tag(r, "__saPermissions", { mode: "any", keys: a.flat() }));
    tag(sa.requireSuperAdminOwner, "__saPermissions", { mode: "owner", keys: ["OWNER"] });
  } catch {
    /* optional */
  }
}

// ── Router walking ──────────────────────────────

interface Scoped {
  prefix: string;
  roles?: string[];
  auth?: boolean;
  sa?: { mode: string; keys: string[] };
}

/** Turns an Express 4 layer regexp back into its mount path ("" for "/"). */
function layerPath(layer: any): string {
  if (layer.path !== undefined && typeof layer.path === "string" && layer.route) return layer.path;
  const re: RegExp | undefined = layer.regexp;
  if (!re) return "";
  if ((re as any).fast_slash) return "";
  let src = re.source;
  // ^\/api\/v1\/auth\/?(?=\/|$)   (router mounts)   or   ^\/foo\/?$  (routes)
  src = src.replace(/^\^/, "").replace(/\\\/\?\(\?=\\\/\|\$\)$/, "").replace(/\\\/\?\$$/, "").replace(/\$$/, "");
  let i = 0;
  const keys: any[] = layer.keys ?? [];
  src = src.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${keys[i++]?.name ?? `param${i}`}`);
  src = src.replace(/\\\//g, "/").replace(/\\\./g, ".").replace(/\\-/g, "-");
  return src === "/" ? "" : src;
}

function joinPath(a: string, b: string): string {
  const joined = `${a}/${b}`.replace(/\/+/g, "/");
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

function under(full: string, prefix: string): boolean {
  if (!prefix || prefix === "/") return true;
  return full === prefix || full.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

export function toOpenApiPath(p: string): string {
  return p.replace(/:([A-Za-z0-9_]+)\??/g, "{$1}");
}

function scopedFrom(handle: any, prefix: string): Scoped | null {
  const s: Scoped = { prefix };
  let any = false;
  if (handle?.__roles) {
    s.roles = handle.__roles;
    any = true;
  }
  if (handle?.__auth) {
    s.auth = true;
    any = true;
  }
  if (handle?.__saPermissions) {
    s.sa = handle.__saPermissions;
    any = true;
  }
  return any ? s : null;
}

function intersect(sets: string[][]): string[] | null {
  if (!sets.length) return null;
  return sets.reduce((acc, s) => acc.filter((r) => s.includes(r)));
}

function walk(stack: any[], base: string, inherited: Scoped[], out: RouteInfo[]) {
  const local: Scoped[] = [];
  for (const layer of stack) {
    const lp = layerPath(layer);
    const full = joinPath(base, lp);
    if (layer.route) {
      const route = layer.route;
      const routePaths: string[] = Array.isArray(route.path) ? route.path : [route.path];
      for (const rp of routePaths) {
        if (typeof rp !== "string") continue;
        const p = joinPath(base, rp);
        const scopes = [...inherited, ...local].filter((s) => under(p, s.prefix));
        const routeScopes: Scoped[] = [];
        const validators: RouteValidator[] = [];
        let multipart = false;
        for (const l of route.stack) {
          const sc = scopedFrom(l.handle, p);
          if (sc) routeScopes.push(sc);
          if (l.handle?.__validator) validators.push(l.handle.__validator);
          if (l.handle?.name === "multerMiddleware") multipart = true;
        }
        const all = [...scopes, ...routeScopes];
        const roles = intersect(all.filter((s) => s.roles).map((s) => s.roles!));
        const sa = all.filter((s) => s.sa).flatMap((s) => s.sa!.keys);
        const methods = Object.keys(route.methods).filter((m) => route.methods[m] && m !== "_all");
        for (const method of methods) {
          out.push({
            method,
            expressPath: p,
            path: toOpenApiPath(p),
            roles,
            auth: all.some((s) => s.auth) || !!roles,
            saPermissions: [...new Set(sa)],
            validators,
            multipart,
          });
        }
      }
    } else if (layer.handle?.stack && Array.isArray(layer.handle.stack)) {
      const scopes = [...inherited, ...local].filter((s) => under(full, s.prefix) || s.prefix.startsWith(full));
      walk(layer.handle.stack, full, scopes, out);
    } else {
      const sc = scopedFrom(layer.handle, full);
      if (sc) local.push(sc);
    }
  }
}

export function collectRoutes(app: any): RouteInfo[] {
  const router = app._router ?? app.router;
  const out: RouteInfo[] = [];
  walk(router.stack, "", [], out);
  // de-duplicate (same method + path registered twice keeps the first, as Express does)
  const seen = new Set<string>();
  return out.filter((r) => {
    const k = `${r.method} ${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * @file scripts/openapi/generate.ts
 * @description Generates docs/openapi.yaml (OpenAPI 3.1) from the real Express app.
 *
 *   npm run docs:openapi            (from packages/api)
 *
 * Method + path, role guards (x-roles), super-admin permissions (x-permissions) and request
 * bodies / query / path parameters come from the router stack and the Zod schemas the routes
 * validate with. Response schemas are hand-written in ./components.ts.
 * tests/docs/openapi.test.ts fails when a mounted route is missing from the spec, so run this
 * script after adding or changing a route.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from "fs";
import path from "path";

// Importing the app needs these; the real values are never used (no DB/Redis connection is opened).
process.env.NODE_ENV = process.env.NODE_ENV || "development";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://localhost:5432/acadivo";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "openapi-generator";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "openapi-generator";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "openapi-generator";

import YAML from "yaml";
import { z } from "zod";
import { installRouteTags, collectRoutes, RouteInfo } from "./route-inspector";
import { schemas, responseRules, deprecatedPaths, tagInfo, summaries, ROLES } from "./components";

export const SPEC_PATH = path.resolve(__dirname, "../../../../docs/openapi.yaml");
const API_V1 = "/api/v1";

// ── Zod → JSON Schema ──────────────────────────

function toJsonSchema(zod: any): any {
  // Zod 4's native converter. io "input" documents what a client sends (pre-transform,
  // defaults make a field optional); anything not representable (transforms, dates) becomes {}.
  const js: any = z.toJSONSchema(zod, { target: "draft-2020-12", io: "input", unrepresentable: "any", reused: "inline", cycles: "ref",
    override: (ctx) => {
      // Dates travel as ISO strings in JSON.
      const def = (ctx.zodSchema as any)._zod?.def;
      if (def?.type === "date") Object.assign(ctx.jsonSchema, { type: "string", format: "date-time" });
      // `z.string().transform(normalise).pipe(z.enum([...]))`: the input is any string, but list
      // the values the normalised string must match (as zod-to-json-schema's allOf did).
      if (def?.type === "pipe" && def.out?._zod?.def?.type === "enum" && ctx.jsonSchema.type === "string" && !ctx.jsonSchema.enum) {
        ctx.jsonSchema.enum = Object.values(def.out._zod.def.entries);
      }
    },
  });
  delete js.$schema;
  return clean(js);
}

/** Drops empty `{}` noise and turns `default: undefined` away. */
function clean(node: any): any {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== "object") return node;
  const out: any = {};
  // draft-4 style booleans → JSON Schema 2020-12 numbers (OpenAPI 3.1)
  if (node.exclusiveMinimum === true && typeof node.minimum === "number") {
    node = { ...node, exclusiveMinimum: node.minimum };
    delete node.minimum;
  }
  if (node.exclusiveMaximum === true && typeof node.maximum === "number") {
    node = { ...node, exclusiveMaximum: node.maximum };
    delete node.maximum;
  }
  // Zod 4 spells out the regex behind a format (uuid, email, …) and the safe-integer bounds of
  // .int(); the format / integer type already say that, so keep the spec readable.
  const FORMATS_WITH_BUILTIN_PATTERN = ["uuid", "email", "uri", "date-time", "date", "time", "duration", "ipv4", "ipv6", "cidrv4", "cidrv6", "base64", "base64url", "cuid", "cuid2", "ulid", "emoji", "e164", "nanoid", "guid"];
  for (const [k, v] of Object.entries(node)) {
    if (v === undefined) continue;
    if (k === "pattern" && typeof node.format === "string" && FORMATS_WITH_BUILTIN_PATTERN.includes(node.format)) continue;
    if ((k === "maximum" && v === Number.MAX_SAFE_INTEGER) || (k === "minimum" && v === Number.MIN_SAFE_INTEGER)) continue;
    out[k] = clean(v);
  }
  return out;
}

function isWrapped(zod: any): boolean {
  const shape = zod?.shape;
  return !!shape && typeof shape === "object" && ("body" in shape || "query" in shape || "params" in shape) && Object.keys(shape).every((k) => ["body", "query", "params"].includes(k));
}

interface Split {
  body?: any;
  query?: any;
  params?: any;
}

function splitValidators(route: RouteInfo): Split {
  const s: Split = {};
  for (const v of route.validators) {
    if (!v.schema || typeof v.schema.safeParse !== "function") continue;
    if (isWrapped(v.schema)) {
      const shape = v.schema.shape;
      for (const k of ["body", "query", "params"] as const) if (shape[k]) s[k] = toJsonSchema(shape[k]);
    } else {
      s[v.source] = toJsonSchema(v.schema);
    }
  }
  return s;
}

function objectProps(js: any): { props: Record<string, any>; required: string[] } {
  // unwrap allOf/anyOf with a single object
  let node = js;
  if (node?.allOf?.length === 1) node = node.allOf[0];
  if (node?.type === "object" || node?.properties) return { props: node.properties ?? {}, required: node.required ?? [] };
  return { props: {}, required: [] };
}

// ── Naming ─────────────────────────────────────

const camel = (s: string) => s.replace(/[-_.]+([a-zA-Z0-9])/g, (_m, c: string) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, "");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function operationId(method: string, p: string, used: Set<string>): string {
  const parts = p
    .replace(API_V1, "")
    .split("/")
    .filter(Boolean)
    .map((seg) => (seg.startsWith("{") ? `By${cap(camel(seg.slice(1, -1)))}` : cap(camel(seg))));
  let base = method + (parts.join("") || "Root");
  let n = base;
  let i = 2;
  while (used.has(n)) n = `${base}${i++}`;
  used.add(n);
  return n;
}

const ACTIONS = new Set([
  "login", "logout", "logout-all", "refresh", "verify", "publish", "unpublish", "compile", "archive", "unarchive", "pin", "unpin",
  "activate", "deactivate", "unlock", "reset-password", "change-password", "forgot-password", "restore", "remind", "notify", "submit",
  "grade", "answer", "share", "close", "complete", "reject", "confirm", "waive", "generate", "send", "run-check", "resolve", "read",
  "read-all", "impression", "view", "click", "enable", "disable", "setup", "preview", "check-clashes", "expire-due", "recalculate-grades",
  "pay-online", "request-otp", "set-password", "default", "audience-preview", "initiate-password-setup", "verify-otp-set-password",
  "setup-parent-password", "verify-2fa", "setup-2fa",
]);

const words = (seg: string) => seg.replace(/[-_]/g, " ").replace(/\.pdf$/, " PDF");

function summary(method: string, rel: string): string {
  const segs = rel.split("/").filter(Boolean);
  const last = segs[segs.length - 1] ?? "";
  const lastIsParam = last.startsWith("{");
  const noun = [...segs].reverse().find((s) => !s.startsWith("{")) ?? "service";
  const what = words(noun);

  if (!lastIsParam && ACTIONS.has(last) && method !== "get") {
    const target = segs.length > 2 ? segs.slice(0, -1).filter((s) => !s.startsWith("{")).pop() : undefined;
    return cap(`${words(last)}${target ? ` (${words(target)})` : ""}`);
  }
  switch (method) {
    case "get":
      return lastIsParam ? `Get ${what} by ${last.slice(1, -1)}` : cap(what);
    case "post":
      return `Create / send ${what}`;
    case "put":
    case "patch":
      return `Update ${what}`;
    case "delete":
      return `Delete ${what}`;
    default:
      return cap(what);
  }
}

// ── Responses ──────────────────────────────────

const ok = (schemaName: string | null, list: boolean, paginated: boolean): any => {
  const data = schemaName ? (list ? { type: "array", items: { $ref: `#/components/schemas/${schemaName}` } } : { $ref: `#/components/schemas/${schemaName}` }) : {};
  const props: any = { data };
  if (paginated) props.meta = { $ref: "#/components/schemas/PaginationMeta" };
  return {
    allOf: [{ $ref: "#/components/schemas/ApiSuccess" }, { type: "object", properties: props, ...(paginated ? { required: ["data", "meta"] } : {}) }],
  };
};

function responsesFor(route: RouteInfo, rel: string, hasQueryPage: boolean): any {
  const rule = responseRules.find((r) => r.test.test(rel) && (!r.methods || r.methods.includes(route.method)));
  const segs = rel.split("/").filter(Boolean);
  const last = segs[segs.length - 1] ?? "";
  // POST to a collection creates a record (201); POST to an action endpoint returns 200.
  const status = route.method === "post" && !last.startsWith("{") && !ACTIONS.has(last) && !/^(bulk|multiple|sibling|feed)$/.test(last) && !rule?.media ? "201" : "200";
  const res: any = {};
  if (route.path === "/health" || route.path === "/") {
    res["200"] = { description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/Health" } } } };
  } else if (rule?.media) {
    res["200"] = { description: "File download", content: { [rule.media]: { schema: { type: "string", format: "binary" } } } };
  } else {
    const list = !!rule?.list;
    res[status] = {
      description: list ? "List" + (hasQueryPage ? " (paginated)" : "") : "Success",
      content: { "application/json": { schema: ok(rule?.schema || null, list, list && hasQueryPage) } },
    };
  }
  const hasInput = route.validators.length > 0 || route.multipart;
  if (hasInput) res["400"] = { $ref: "#/components/responses/ValidationError" };
  if (route.auth) {
    res["401"] = { $ref: "#/components/responses/Unauthorized" };
    res["403"] = { $ref: "#/components/responses/Forbidden" };
  }
  if (/\{[^}]+\}/.test(route.path)) res["404"] = { $ref: "#/components/responses/NotFound" };
  if (rel.startsWith("/auth") || route.method !== "get") res["429"] = { $ref: "#/components/responses/RateLimited" };
  res["500"] = { $ref: "#/components/responses/ServerError" };
  return res;
}

// ── Build ──────────────────────────────────────

export function buildSpec(routes: RouteInfo[]): any {
  const paths: Record<string, any> = {};
  const usedIds = new Set<string>();
  const usedTags = new Set<string>();

  const sorted = [...routes].sort((a, b) => a.path.localeCompare(b.path) || order(a.method) - order(b.method));
  for (const route of sorted) {
    const rel = route.path.startsWith(API_V1) ? route.path.slice(API_V1.length) || "/" : route.path;
    const first = route.path.startsWith(API_V1) ? rel.split("/").filter(Boolean)[0] ?? "" : "";
    const tag = (tagInfo[first] ?? { name: cap(words(first)) }).name;
    usedTags.add(first);

    const split = splitValidators(route);
    const parameters: any[] = [];

    // path params
    const pathParams = [...route.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    const pSchema = objectProps(split.params);
    for (const name of pathParams) {
      parameters.push({ name, in: "path", required: true, schema: pSchema.props[name] ?? { type: "string" } });
    }
    // query params
    const q = objectProps(split.query);
    for (const [name, schema] of Object.entries(q.props)) {
      const { description, ...rest } = schema as any;
      parameters.push({ name, in: "query", required: q.required.includes(name), schema: rest, ...(description ? { description } : {}) });
    }
    const hasQueryPage = "page" in q.props || "limit" in q.props;

    const op: any = {
      tags: [tag],
      summary: summaries[`${route.method} ${rel}`] ?? summary(route.method, rel),
      operationId: operationId(route.method, route.path, usedIds),
    };
    const roles = route.auth ? route.roles ?? [...ROLES] : [];
    const descr: string[] = [];
    if (!route.auth) descr.push("Public endpoint (no token).");
    else descr.push(`Roles: ${roles.join(", ")}${route.roles ? "" : " (any signed-in user)"}.`);
    if (route.saPermissions.length) descr.push(`Super-admin permission required: ${route.saPermissions.join(" or ")} (owners have all).`);
    if (route.auth && !roles.includes("SUPER_ADMIN") && first !== "notifications" && first !== "users" && first !== "user" && first !== "upload")
      descr.push("Scoped to the caller's own school (tenant).");
    op.description = descr.join(" ");
    if (deprecatedPaths.has(`${route.method} ${route.path}`)) {
      op.deprecated = true;
      op.description += " Kept for older app versions; use the newer endpoint.";
    }
    op["x-roles"] = roles;
    if (route.saPermissions.length) op["x-permissions"] = route.saPermissions;
    op.security = route.auth ? [{ bearerAuth: [] }] : [];
    if (parameters.length) op.parameters = parameters;

    if (["post", "put", "patch", "delete"].includes(route.method)) {
      if (route.multipart) {
        const multi = /multiple$/.test(rel);
        op.requestBody = {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                properties: multi
                  ? { files: { type: "array", items: { type: "string", format: "binary" }, maxItems: 5 } }
                  : { file: { type: "string", format: "binary" } },
                required: [multi ? "files" : "file"],
              },
            },
          },
        };
      } else if (split.body) {
        op.requestBody = { required: route.method !== "delete", content: { "application/json": { schema: split.body } } };
      }
    }
    op.responses = responsesFor(route, rel, hasQueryPage);

    (paths[route.path] ||= {})[route.method] = op;
  }

  const tags = [...usedTags]
    .map((k) => tagInfo[k] ?? { name: cap(words(k)), description: "" })
    .filter((t, i, all) => all.findIndex((x) => x.name === t.name) === i);

  return {
    openapi: "3.1.0",
    info: {
      title: "Acadivo API",
      version: "1.0.0",
      summary: "Multi-tenant school, college and university platform for Pakistan.",
      description: [
        "REST API behind the Acadivo website and mobile app. Generated from the code by `npm run docs:openapi` (packages/api).",
        "",
        "**Auth** — `POST /api/v1/auth/login` with `{ identifier, password }` (identifier = login ID such as `STD-LHR001-0001`, or email/phone). Send the access token as `Authorization: Bearer <token>`; renew with `POST /api/v1/auth/refresh`. New accounts have no password: they call `/auth/first-login/request-otp` then `/auth/first-login/set-password` (OTP to the phone on record).",
        "",
        "**Roles** — `x-roles` on each operation lists who may call it: SUPER_ADMIN, PRINCIPAL, ADMIN (school/college administration), TEACHER, STUDENT, PARENT, and the narrow roles DRIVER, ALUMNI, CASHIER (a school's cash desk) and SUPER_CASHIER (the platform's plan sales). Super-admin sub-accounts also need the permission in `x-permissions`.",
        "",
        "**Tenancy** — every non-super-admin request is limited to the caller's own school. Students see only themselves, parents only their linked children, teachers only their assigned classes.",
        "",
        "**Envelope** — success: `{ success: true, message, data, meta? }`; error: `{ success: false, message, error: { code, details? } }`. Lists return `meta: { page, limit, total, totalPages }` when they take `page`/`limit`.",
        "",
        "**Realtime** — Socket.io on the same host (path `/socket.io`, auth `{ token }`). Events: `message:new`, `message:read`, `notification:new`, `typing`, `presence`.",
      ].join("\n"),
      contact: { name: "Acadivo" },
    },
    servers: [
      { url: "http://localhost:5000", description: "Local development" },
      { url: "{origin}", description: "Your deployment", variables: { origin: { default: "https://your-api-host" } } },
    ],
    tags,
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Access token from /api/v1/auth/login (15 minutes by default)." },
      },
      responses: {
        ValidationError: errorResponse("Invalid input (VALIDATION_ERROR / INVALID_QUERY / INVALID_PARAMS). `error.details` maps each field to its messages."),
        Unauthorized: errorResponse("Missing, expired, revoked or wrong-type token (AUTH_NO_TOKEN, TOKEN_EXPIRED, AUTH_INVALID_TOKEN, AUTH_TOKEN_REVOKED, AUTH_PASSWORD_CHANGED)."),
        Forbidden: errorResponse("Role not allowed (RBAC_FORBIDDEN), school suspended (TENANT_SUSPENDED), missing super-admin permission (SA_PERMISSION_DENIED) or record belongs to someone else."),
        NotFound: errorResponse("Record not found in the caller's school (NOT_FOUND)."),
        RateLimited: errorResponse("Too many requests (RATE_LIMITED). See the RateLimit-* headers."),
        ServerError: errorResponse("Unexpected error (INTERNAL_ERROR). Details are logged, never returned."),
      },
      schemas,
    },
  };
}

function errorResponse(description: string) {
  return { description, content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } } };
}

function order(m: string) {
  return ["get", "post", "put", "patch", "delete"].indexOf(m);
}

export function loadAppRoutes(): RouteInfo[] {
  installRouteTags();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { app } = require("../../src/app");
  return collectRoutes(app).filter((r) => !r.path.startsWith("/api/docs"));
}

if (require.main === module) {
  const routes = loadAppRoutes();
  const spec = buildSpec(routes);
  const header =
    "# Acadivo API — OpenAPI 3.1\n# GENERATED by packages/api/scripts/openapi/generate.ts (npm run docs:openapi). Do not edit by hand:\n# change the route / Zod schema (or scripts/openapi/components.ts for responses) and regenerate.\n";
  fs.writeFileSync(SPEC_PATH, header + YAML.stringify(spec, { aliasDuplicateObjects: false, lineWidth: 0 }));
  const ops = Object.values(spec.paths).reduce((n: number, p: any) => n + Object.keys(p).length, 0);
  // eslint-disable-next-line no-console
  console.log(`OpenAPI written to ${path.relative(process.cwd(), SPEC_PATH)}: ${Object.keys(spec.paths).length} paths, ${ops} operations.`);
  process.exit(0);
}

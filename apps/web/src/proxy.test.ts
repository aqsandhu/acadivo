// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy, routeFor } from "./proxy";
import { buildCsp, createNonce, originOf, parseOrigins, requestOrigin } from "@/lib/security/csp";

function req(path: string, role?: string) {
  const headers = new Headers();
  if (role) headers.set("cookie", `acadivo_role=${role}`);
  return new NextRequest(new URL(path, "http://localhost:3000"), { headers });
}

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .filter((p) => p[0])
      .map(([k, ...v]) => [k!, v])
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy security headers", () => {
  it("sends a nonce-based CSP and the security headers on a page", () => {
    const res = proxy(req("/teacher", "TEACHER"));
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toBeTruthy();
    const d = directives(csp);
    const nonce = d["script-src"]!.find((s) => s.startsWith("'nonce-"))!;
    expect(nonce).toMatch(/^'nonce-[A-Za-z0-9+/=]{20,}'$/);
    expect(d["script-src"]).toContain("'strict-dynamic'");
    expect(d["script-src"]).not.toContain("'unsafe-inline'");
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
    expect(d["font-src"]).toContain("'self'");
    expect(d["img-src"]).toEqual(expect.arrayContaining(["'self'", "data:", "blob:", "http://localhost:5000"]));
    expect(d["connect-src"]).toEqual(expect.arrayContaining(["'self'", "http://localhost:5000", "ws://localhost:5000"]));
    // transport tracking: OpenStreetMap tiles are plain images (img-src only, never script/connect)
    expect(d["img-src"]).toContain("https://tile.openstreetmap.org");
    expect(d["connect-src"]).not.toContain("https://tile.openstreetmap.org");
    // embedded live classes: the Jitsi room is the only frame allowed
    expect(d["frame-src"]).toEqual(["https://meet.jit.si"]);

    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    // camera / microphone only for the embedded Jitsi room (online classes), nowhere else
    expect(res.headers.get("permissions-policy")).toContain('camera=("https://meet.jit.si")');
    expect(res.headers.get("x-frame-options")).toBe("DENY");

    // The nonce is handed to Next.js (request CSP header) and to the layout (x-nonce).
    expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce.slice(7, -1));
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  });

  it("uses a fresh nonce on every request", () => {
    const a = proxy(req("/login")).headers.get("content-security-policy");
    const b = proxy(req("/login")).headers.get("content-security-policy");
    expect(a).not.toBe(b);
  });

  it("keeps the headers on redirects", () => {
    const res = proxy(req("/principal"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fprincipal");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("allows the API origin from NEXT_PUBLIC_API_URL and upgrades requests on https in production", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.acadivo.pk/api/v1");
    vi.stubEnv("NEXT_PUBLIC_MEDIA_ORIGINS", "https://cdn.acadivo.pk, not a url");
    vi.stubEnv("NODE_ENV", "production");
    const d = directives(proxy(req("/login")).headers.get("content-security-policy")!);
    expect(d["connect-src"]).toEqual(["'self'", "https://api.acadivo.pk", "wss://api.acadivo.pk"]);
    expect(d["img-src"]).toContain("https://cdn.acadivo.pk");
    expect(d["script-src"]).not.toContain("'unsafe-eval'");
    expect(d["upgrade-insecure-requests"]).toEqual([]);
  });

  it("API on the website's own address (NEXT_PUBLIC_API_URL=/api/v1): 'self' plus the page's own websocket origin, from the visitor's host", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "/api/v1");
    vi.stubEnv("NODE_ENV", "production");
    const behindProxy = (headers: Record<string, string>) => proxy(new NextRequest(new URL("/login", "http://127.0.0.1:3000"), { headers: new Headers(headers) }));

    // behind the single-port gateway / a load balancer: Host + X-Forwarded-Proto say what the visitor used
    const res = behindProxy({ host: "acadivo.onrender.com", "x-forwarded-proto": "https" });
    const csp = res.headers.get("content-security-policy")!;
    const d = directives(csp);
    expect(d["connect-src"]).toEqual(["'self'", "wss://acadivo.onrender.com"]);
    expect(d["img-src"]).toEqual(expect.arrayContaining(["'self'", "data:", "blob:"]));
    expect(d["upgrade-insecure-requests"]).toEqual([]);
    expect(csp).not.toMatch(/127\.0\.0\.1|localhost/);

    // plain http (a LAN test box): ws://, and no upgrade that would break it
    const plain = directives(behindProxy({ host: "192.168.1.20:8080" }).headers.get("content-security-policy")!);
    expect(plain["connect-src"]).toEqual(["'self'", "ws://192.168.1.20:8080"]);
    expect(plain["upgrade-insecure-requests"]).toBeUndefined();

    // a forged Host can never put text into the policy
    for (const host of ["evil.example; script-src *", "a b", "x,y", "host/path", "'self'", ""]) {
      const forged = behindProxy({ host, "x-forwarded-proto": "https" }).headers.get("content-security-policy")!;
      expect(directives(forged)["connect-src"]).toEqual(["'self'"]);
      expect(directives(forged)["script-src"]).not.toContain("*");
    }
  });

  it("requestOrigin: host[:port] only, scheme from the proxy header or the request", () => {
    expect(requestOrigin("Acadivo.PK", "https")).toBe("https://acadivo.pk");
    expect(requestOrigin("acadivo.pk:8443", "https, http")).toBe("https://acadivo.pk:8443");
    expect(requestOrigin("acadivo.pk", null, "https:")).toBe("https://acadivo.pk");
    expect(requestOrigin("acadivo.pk", undefined)).toBe("http://acadivo.pk");
    expect(requestOrigin("acadivo.pk", "gopher")).toBe("http://acadivo.pk");
    expect(requestOrigin("[::1]:3000", "http")).toBe("http://[::1]:3000");
    for (const bad of [null, undefined, "", "a b", "a;b", "a/b", "a@b", "-a.pk", "a..pk", "a.pk:999999", "a.pk:", "*.pk"]) expect(requestOrigin(bad, "https")).toBeNull();
  });

  it("an absolute API URL keeps the old behaviour whatever the request host is", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.acadivo.pk/api/v1");
    vi.stubEnv("NODE_ENV", "production");
    const res = proxy(new NextRequest(new URL("/login", "http://127.0.0.1:3000"), { headers: new Headers({ host: "acadivo.pk", "x-forwarded-proto": "https" }) }));
    expect(directives(res.headers.get("content-security-policy")!)["connect-src"]).toEqual(["'self'", "https://api.acadivo.pk", "wss://api.acadivo.pk"]);
    expect(buildCsp({ nonce: "n", apiUrl: "/api/v1" })).toContain("connect-src 'self';"); // no request origin known → just 'self'
    expect(buildCsp({ nonce: "n", apiUrl: "/api/v1", selfOrigin: "https://acadivo.pk" })).toContain("connect-src 'self' wss://acadivo.pk;");
    expect(buildCsp({ nonce: "n", apiUrl: "/api/v1", selfOrigin: "https://acadivo.pk", dev: true })).not.toContain("upgrade-insecure-requests");
  });

  it("follows a self-hosted map tile server from NEXT_PUBLIC_MAP_TILE_URL (subdomain shards included)", () => {
    vi.stubEnv("NEXT_PUBLIC_MAP_TILE_URL", "https://{s}.tiles.acadivo.pk/{z}/{x}/{y}.png");
    const d = directives(proxy(req("/login")).headers.get("content-security-policy")!);
    expect(d["img-src"]).toContain("https://*.tiles.acadivo.pk");
    expect(d["img-src"]).not.toContain("https://tile.openstreetmap.org");
    vi.stubEnv("NEXT_PUBLIC_MAP_TILE_URL", "https://maps.acadivo.pk/tiles/{z}/{x}/{y}.png");
    expect(directives(proxy(req("/login")).headers.get("content-security-policy")!)["img-src"]).toContain("https://maps.acadivo.pk");
  });

  it("adds only what React Fast Refresh needs in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const d = directives(proxy(req("/login")).headers.get("content-security-policy")!);
    expect(d["script-src"]).toContain("'unsafe-eval'");
    expect(d["connect-src"]).toContain("ws://localhost:*");
    expect(d["upgrade-insecure-requests"]).toBeUndefined();
  });
});

describe("proxy routing (role cookie is only a routing hint)", () => {
  it("sends signed-out visitors to the login page", () => {
    expect(routeFor("/", undefined)).toBe("/login");
    expect(routeFor("/teacher/marks", undefined)).toBe("/login?next=%2Fteacher%2Fmarks");
    expect(routeFor("/messages", undefined)).toBe("/login?next=%2Fmessages");
    expect(routeFor("/login", undefined)).toBeNull();
  });
  it("sends people to their own area", () => {
    expect(routeFor("/", "PARENT")).toBe("/parent");
    expect(routeFor("/super-admin/schools", "TEACHER")).toBe("/teacher?denied=1");
    expect(routeFor("/teacher/marks", "TEACHER")).toBeNull();
    expect(routeFor("/messages", "STUDENT")).toBeNull();
  });
  it("knows the van driver and alumni roles (W5 review: no /login loop)", () => {
    expect(routeFor("/notifications", "DRIVER")).toBeNull();
    expect(routeFor("/profile", "ALUMNI")).toBeNull();
    expect(routeFor("/", "DRIVER")).toBe("/driver");
    expect(routeFor("/", "ALUMNI")).toBe("/alumni");
    expect(routeFor("/driver", "STUDENT")).toBe("/student?denied=1");
    expect(routeFor("/teacher", "ALUMNI")).toBe("/alumni?denied=1");
  });
  it("knows the school cashier and the platform's super cashier", () => {
    expect(routeFor("/", "CASHIER")).toBe("/cashier");
    expect(routeFor("/", "SUPER_CASHIER")).toBe("/super-cashier");
    expect(routeFor("/cashier/collect", "CASHIER")).toBeNull();
    expect(routeFor("/super-cashier/drawer", "SUPER_CASHIER")).toBeNull();
    expect(routeFor("/notifications", "CASHIER")).toBeNull();
    expect(routeFor("/profile", "SUPER_CASHIER")).toBeNull();
    // Each stays out of the other's area and out of the office's.
    expect(routeFor("/super-cashier", "CASHIER")).toBe("/cashier?denied=1");
    expect(routeFor("/cashier/drawer", "SUPER_CASHIER")).toBe("/super-cashier?denied=1");
    expect(routeFor("/admin/cash", "CASHIER")).toBe("/cashier?denied=1");
    expect(routeFor("/principal/fees", "CASHIER")).toBe("/cashier?denied=1");
    expect(routeFor("/super-admin/cash", "SUPER_CASHIER")).toBe("/super-cashier?denied=1");
    expect(routeFor("/cashier", "ADMIN")).toBe("/admin?denied=1");
    expect(routeFor("/super-cashier", "SUPER_ADMIN")).toBe("/super-admin?denied=1");
    // Signed out: to the login page, and back afterwards.
    expect(routeFor("/cashier/collect", undefined)).toBe("/login?next=%2Fcashier%2Fcollect");
    expect(routeFor("/super-cashier", undefined)).toBe("/login?next=%2Fsuper-cashier");
  });
  it("treats an unknown role value as signed out", () => {
    expect(routeFor("/admin", "HACKER")).toBe("/login?next=%2Fadmin");
  });
});

describe("csp helpers", () => {
  it("makes 128-bit base64 nonces", () => {
    const n = createNonce();
    expect(atob(n)).toHaveLength(16);
    expect(createNonce()).not.toBe(n);
  });
  it("parses origins and ignores relative API URLs", () => {
    expect(originOf("https://api.acadivo.pk/api/v1")).toBe("https://api.acadivo.pk");
    expect(originOf("/api/v1")).toBeNull();
    expect(originOf("javascript:alert(1)")).toBeNull();
    expect(parseOrigins("https://a.pk/x, ftp://b.pk  https://c.pk")).toEqual(["https://a.pk", "https://c.pk"]);
    const d = buildCsp({ nonce: "abc", apiUrl: "/api/v1" });
    expect(d).toContain("connect-src 'self';");
  });
});

import { NextResponse, type NextRequest } from "next/server";
import { CSP_HEADER, NONCE_HEADER, SECURITY_HEADERS, createNonce, cspFromEnv, requestOrigin } from "@/lib/security/csp";

/**
 * Runs before every page (Next.js 16 "proxy", formerly middleware):
 *  1. Early redirect for signed-out users and wrong-role areas, using the non-secret
 *     `acadivo_role` cookie. This is only routing — real access control is enforced by the API
 *     (and the client AppShell re-checks the role from the verified session).
 *  2. A strict Content-Security-Policy with a fresh nonce per request, plus security headers.
 */
const AREA: Record<string, string> = {
  "super-admin": "SUPER_ADMIN",
  principal: "PRINCIPAL",
  admin: "ADMIN",
  teacher: "TEACHER",
  student: "STUDENT",
  parent: "PARENT",
  driver: "DRIVER",
  alumni: "ALUMNI",
  cashier: "CASHIER",
  "super-cashier": "SUPER_CASHIER",
};
// Every role that can sign in (lib/auth/roles ROLE_HOME). A role missing here reads as signed
// out: a van driver or an alumnus opening /notifications would bounce between it and /login.
const HOME: Record<string, string> = {
  SUPER_ADMIN: "/super-admin",
  PRINCIPAL: "/principal",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
  DRIVER: "/driver",
  ALUMNI: "/alumni",
  CASHIER: "/cashier",
  SUPER_CASHIER: "/super-cashier",
};
const SHARED = ["notifications", "messages", "notices", "offers", "profile", "payments"];

/** Where to send this request first, or null to render it. */
export function routeFor(pathname: string, role: string | undefined): string | null {
  const seg = pathname.split("/").filter(Boolean)[0] ?? "";
  const known = role && HOME[role] ? role : undefined;
  if (pathname === "/") return known ? HOME[known]! : "/login";
  const owner = AREA[seg];
  if (owner || SHARED.includes(seg)) {
    if (!known) return `/login?next=${encodeURIComponent(pathname)}`;
    // Another role's area: back to their own home, flagged so the page can say why.
    if (owner && owner !== known) return `${HOME[known]!}?denied=1`;
  }
  return null;
}

function withSecurityHeaders(res: NextResponse, csp: string): NextResponse {
  res.headers.set(CSP_HEADER, csp);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  return res;
}

export function proxy(req: NextRequest) {
  const nonce = createNonce();
  // The address the visitor used (behind a proxy: its Host + X-Forwarded-Proto), for the CSP.
  const csp = cspFromEnv(nonce, requestOrigin(req.headers.get("host"), req.headers.get("x-forwarded-proto"), req.nextUrl.protocol));

  const target = routeFor(req.nextUrl.pathname, req.cookies.get("acadivo_role")?.value);
  if (target) return withSecurityHeaders(NextResponse.redirect(new URL(target, req.url)), csp);

  // Next.js reads the nonce from the request's CSP header and adds it to its own scripts;
  // the root layout reads x-nonce for next-themes' inline script.
  const headers = new Headers(req.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set(CSP_HEADER, csp);
  return withSecurityHeaders(NextResponse.next({ request: { headers } }), csp);
}

export const config = {
  matcher: ["/((?!_next|api|favicon|.*\\..*).*)"],
};

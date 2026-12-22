import { NextResponse, type NextRequest } from "next/server";

/**
 * Early redirect for signed-out users and wrong-role areas, using the
 * non-secret role cookie. Real access control is enforced by the API;
 * the client AppShell also checks the role.
 */
const AREA: Record<string, string> = {
  "super-admin": "SUPER_ADMIN",
  principal: "PRINCIPAL",
  admin: "ADMIN",
  teacher: "TEACHER",
  student: "STUDENT",
  parent: "PARENT",
};
const HOME: Record<string, string> = {
  SUPER_ADMIN: "/super-admin",
  PRINCIPAL: "/principal",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
};
const SHARED = ["notifications", "messages", "notices", "offers", "profile", "payments"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const seg = pathname.split("/").filter(Boolean)[0] ?? "";
  const role = req.cookies.get("acadivo_role")?.value;

  if (pathname === "/") {
    return NextResponse.redirect(new URL(role && HOME[role] ? HOME[role]! : "/login", req.url));
  }
  const owner = AREA[seg];
  if (owner || SHARED.includes(seg)) {
    if (!role) {
      const url = new URL("/login", req.url);
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }
    if (owner && owner !== role && HOME[role]) {
      return NextResponse.redirect(new URL(HOME[role]!, req.url));
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next|api|favicon|.*\\..*).*)"],
};

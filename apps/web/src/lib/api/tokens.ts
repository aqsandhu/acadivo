/**
 * Where the web session lives.
 *
 *  - Access token: in memory only (this module). Never in localStorage / sessionStorage, so an
 *    XSS bug or a shared computer cannot lift a stored token. A page load restores it by calling
 *    POST /auth/refresh, which reads the HttpOnly `acadivo_rt` cookie the API set at sign-in.
 *  - Refresh token: only in that HttpOnly cookie (Path=/api/v1/auth). Script never sees it.
 *  - `acadivo_role` cookie: NOT a secret and never trusted for authorization. It only lets the
 *    Next.js proxy send people to the right area before any JS runs, and tells this tab whether a
 *    session restore is worth a request.
 */

export const ROLE_COOKIE = "acadivo_role";

/** Keys older builds kept in localStorage; removed on start so no token lingers on the device. */
const LEGACY_KEYS = ["acadivo.accessToken", "acadivo.refreshToken", "acadivo.user"];

const hasWindow = () => typeof window !== "undefined";

let accessToken: string | null = null;

function writeRoleCookie(role: string | null) {
  if (!hasWindow()) return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = role
    ? `${ROLE_COOKIE}=${encodeURIComponent(role)}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax${secure}`
    : `${ROLE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export const tokenStore = {
  getAccess: (): string | null => accessToken,
  setAccess(token: string | null) {
    accessToken = token || null;
  },
  /** Kept for callers/tests that pass a pair: only the access token is kept (in memory). */
  setTokens(access: string, _refresh?: string | null) {
    accessToken = access || null;
  },
  /** Routing hint for the proxy (see top of file). */
  setRoleHint(role: string | null) {
    writeRoleCookie(role);
  },
  /** True when this browser signed in before (role hint present) — worth trying a cookie refresh. */
  hasSessionHint(): boolean {
    if (!hasWindow()) return false;
    return document.cookie.split(";").some((c) => c.trim().startsWith(`${ROLE_COOKIE}=`) && c.trim().length > ROLE_COOKIE.length + 1);
  },
  clear() {
    accessToken = null;
    writeRoleCookie(null);
  },
  /** Remove tokens that older builds stored in localStorage. */
  purgeLegacyStorage() {
    if (!hasWindow()) return;
    try {
      for (const k of LEGACY_KEYS) window.localStorage.removeItem(k);
    } catch {
      /* storage disabled */
    }
  },
};

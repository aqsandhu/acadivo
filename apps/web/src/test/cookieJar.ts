/**
 * A tiny browser-like cookie jar for live tests. Node's fetch keeps no cookies, so this wraps
 * fetch the way a browser treats a credentialed cross-origin request (credentials: "include"):
 * it stores Set-Cookie (HttpOnly included — script in the page still cannot read them, only the
 * jar can) and sends matching cookies (domain + path prefix, not expired) back.
 */
export interface JarCookie {
  name: string;
  value: string;
  host: string;
  path: string;
  expires: number | null;
  httpOnly: boolean;
  sameSite: string | null;
  secure: boolean;
}

export function parseSetCookie(header: string, url: URL): JarCookie | null {
  const [pair, ...attrs] = header.split(";").map((s) => s.trim());
  const eq = pair?.indexOf("=") ?? -1;
  if (!pair || eq <= 0) return null;
  const c: JarCookie = { name: pair.slice(0, eq), value: pair.slice(eq + 1), host: url.hostname, path: "/", expires: null, httpOnly: false, sameSite: null, secure: false };
  const defaultPath = url.pathname.replace(/\/[^/]*$/, "") || "/";
  c.path = defaultPath;
  for (const a of attrs) {
    const [k, ...rest] = a.split("=");
    const key = k!.toLowerCase();
    const v = rest.join("=");
    if (key === "path") c.path = v || "/";
    else if (key === "max-age") c.expires = Date.now() + Number(v) * 1000;
    else if (key === "expires" && c.expires === null) c.expires = Date.parse(v);
    else if (key === "httponly") c.httpOnly = true;
    else if (key === "samesite") c.sameSite = v;
    else if (key === "secure") c.secure = true;
  }
  return c;
}

export function createCookieJar() {
  const cookies = new Map<string, JarCookie>();
  const key = (c: Pick<JarCookie, "host" | "path" | "name">) => `${c.host}|${c.path}|${c.name}`;
  const live = (c: JarCookie) => c.expires === null || c.expires > Date.now();

  function store(res: Response, url: URL) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const h of list) {
      const c = parseSetCookie(h, url);
      if (!c) continue;
      if (live(c) && c.value !== "") cookies.set(key(c), c);
      else cookies.delete(key(c));
    }
  }

  function header(url: URL): string {
    return Array.from(cookies.values())
      .filter((c) => live(c) && c.host === url.hostname && (url.pathname === c.path || url.pathname.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`)))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  /** Wrap a fetch: credentialed requests send and receive cookies through the jar. */
  function wrap(inner: typeof fetch): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
      const withCreds = init?.credentials === "include";
      let nextInit = init;
      if (withCreds) {
        const h = new Headers(init?.headers);
        const cookie = header(url);
        if (cookie) h.set("Cookie", cookie);
        // A browser always sends Origin on a cross-origin fetch (the API checks it for cookie refresh).
        const pageOrigin = typeof location !== "undefined" ? location.origin : undefined;
        if (pageOrigin && pageOrigin !== url.origin && !h.has("Origin")) h.set("Origin", pageOrigin);
        nextInit = { ...init, headers: h };
      }
      const res = await inner(input, nextInit);
      if (withCreds) store(res, url);
      return res;
    }) as typeof fetch;
  }

  return {
    wrap,
    get: (name: string) => Array.from(cookies.values()).find((c) => c.name === name && live(c)) ?? null,
    all: () => Array.from(cookies.values()).filter(live),
    clear: () => cookies.clear(),
  };
}

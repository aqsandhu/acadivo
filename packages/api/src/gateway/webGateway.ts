/**
 * @file src/gateway/webGateway.ts
 * @description One public port for the website AND the API (single-service hosting, e.g. a free
 * Render web service where only one port is public).
 *
 * Active only when WEB_INTERNAL_ORIGIN is set (e.g. http://127.0.0.1:3000 — the Next.js standalone
 * server running beside the API). Then, on the API's port:
 *
 *   /api/*  /uploads/*  /socket.io/*  /health   → the API itself (Express / Socket.io)
 *   everything else (including "/")             → streamed to the website, untouched
 *
 * The split happens BEFORE Express: the API's helmet CSP, rate limiter, body parsers and logging
 * never see a website request, and the website's own headers (its nonce CSP) reach the browser
 * as the website sent them. Because both live on one origin, the SameSite=Lax refresh cookie
 * simply works (docs/DEPLOYMENT.md → "Domains, CORS and the web session cookie").
 *
 * Without the variable nothing changes: index.ts serves the Express app directly.
 */

import http, { type IncomingMessage, type OutgoingHttpHeaders, type RequestListener, type ServerResponse } from "http";

/** Path prefixes the API answers itself ("/health" is matched exactly). */
const API_PREFIXES = ["/api", "/uploads", "/socket.io"];

/** True when this request URL belongs to the API (REST, files, realtime, liveness). */
export function isApiPath(url: string | undefined): boolean {
  const raw = url || "/";
  const q = raw.indexOf("?");
  const path = q === -1 ? raw : raw.slice(0, q);
  if (path === "/health") return true;
  return API_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Parsed WEB_INTERNAL_ORIGIN, or null when unset. Throws on anything but a plain http origin. */
export function parseWebOrigin(value: string | undefined | null): { hostname: string; port: number } | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error("WEB_INTERNAL_ORIGIN must be an http origin such as http://127.0.0.1:3000");
  }
  if (u.protocol !== "http:" || (u.pathname !== "/" && u.pathname !== "") || u.search || u.username) {
    throw new Error("WEB_INTERNAL_ORIGIN must be an http origin such as http://127.0.0.1:3000");
  }
  return { hostname: u.hostname.replace(/^\[|\]$/g, ""), port: u.port ? Number(u.port) : 80 };
}

// RFC 9110 §7.6.1: these describe one connection and must not be forwarded.
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

/** Headers without the hop-by-hop ones (and without those the Connection header names). */
export function forwardableHeaders(headers: http.IncomingHttpHeaders): OutgoingHttpHeaders {
  const named = new Set<string>();
  const connection = headers.connection;
  for (const token of (Array.isArray(connection) ? connection.join(",") : connection ?? "").split(",")) {
    const t = token.trim().toLowerCase();
    if (t) named.add(t);
  }
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || named.has(lower)) continue;
    out[lower] = value;
  }
  return out;
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "").split(",")[0].trim();

export interface WebGatewayOptions {
  /** The website's internal address (WEB_INTERNAL_ORIGIN). */
  target: { hostname: string; port: number };
  /** Handles API requests (the Express app). */
  api: RequestListener;
  /**
   * Whether a proxy in front of this server is trusted to say "the visitor used https"
   * (X-Forwarded-Proto / X-Forwarded-For). Same meaning as the API's TRUST_PROXY.
   */
  trustProxy?: boolean;
  /** Send Strict-Transport-Security with website responses that were served over https. */
  hsts?: boolean;
  /** Give up on a website response after this long without any data (default 60 s). */
  timeoutMs?: number;
  onError?: (message: string) => void;
}

const STARTING_HTML = `<!doctype html>
<html lang="ur" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="4">
<meta name="robots" content="noindex">
<title>Acadivo</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f8f7;color:#16302b;font-family:system-ui,-apple-system,"Segoe UI","Noto Naskh Arabic",Tahoma,sans-serif;text-align:center}
main{padding:2rem;max-width:30rem}
h1{font-size:1.5rem;margin:0 0 1rem}
p{margin:.4rem 0;line-height:1.9;font-size:1.05rem}
p[dir=ltr]{color:#4d635e;font-size:.95rem}
</style>
</head>
<body>
<main>
<h1>Acadivo</h1>
<p>ویب سائٹ شروع ہو رہی ہے۔ چند سیکنڈ میں یہ صفحہ خود کھل جائے گا۔</p>
<p dir="ltr" lang="en">The website is starting. This page will open by itself in a few seconds.</p>
</main>
</body>
</html>
`;

/** The page a browser sees while the website process is still starting. */
export function startingPage(): string {
  return STARTING_HTML;
}

function wantsHtml(req: IncomingMessage): boolean {
  const accept = String(req.headers.accept ?? "");
  return (req.method === "GET" || req.method === "HEAD") && accept.includes("text/html");
}

function unavailable(req: IncomingMessage, res: ServerResponse, status: 502 | 503 | 504): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const html = wantsHtml(req);
  const body = html ? STARTING_HTML : JSON.stringify({ success: false, message: "The website is starting. Try again in a few seconds.", error: { code: "WEB_UNAVAILABLE" } });
  res.writeHead(status, {
    "Content-Type": html ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "Retry-After": "5",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    ...(html ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" } : {}),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

export interface WebGateway {
  /** Request listener for http.createServer. */
  handler: RequestListener;
  /** Close idle connections to the website (shutdown). */
  close(): void;
}

export function createWebGateway(opts: WebGatewayOptions): WebGateway {
  const { target, api } = opts;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 8, keepAliveMsecs: 15_000 });

  const proxy = (req: IncomingMessage, res: ServerResponse): void => {
    const headers = forwardableHeaders(req.headers);
    const encrypted = Boolean((req.socket as { encrypted?: boolean }).encrypted);
    const forwardedProto = opts.trustProxy ? first(req.headers["x-forwarded-proto"]).toLowerCase() : "";
    const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : encrypted ? "https" : "http";
    const remote = req.socket.remoteAddress ?? "";
    const priorFor = opts.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").trim() : "";
    headers["x-forwarded-proto"] = proto;
    headers["x-forwarded-for"] = priorFor && remote ? `${priorFor}, ${remote}` : priorFor || remote;
    // The website builds absolute URLs (redirects) from the host: always the one the visitor used,
    // never one a client slipped into X-Forwarded-Host.
    if (req.headers.host) headers["x-forwarded-host"] = req.headers.host;
    else delete headers["x-forwarded-host"];
    delete headers["x-forwarded-port"];

    let settled = false;
    const upstream = http.request({ hostname: target.hostname, port: target.port, method: req.method, path: req.url || "/", headers, agent }, (upRes) => {
      settled = true;
      const out = forwardableHeaders(upRes.headers);
      if (opts.hsts && proto === "https" && out["strict-transport-security"] === undefined) {
        out["strict-transport-security"] = "max-age=31536000; includeSubDomains";
      }
      res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, out);
      upRes.pipe(res);
      upRes.on("error", () => res.destroy());
    });

    upstream.setTimeout(timeoutMs, () => upstream.destroy(Object.assign(new Error("website response timed out"), { code: "ETIMEDOUT" })));
    upstream.on("error", (err: NodeJS.ErrnoException) => {
      if (res.destroyed || res.writableEnded) return; // the visitor left; nothing to answer
      if (settled || res.headersSent) {
        res.destroy();
        return;
      }
      settled = true;
      const notReady = err.code === "ECONNREFUSED" || err.code === "ECONNRESET" || err.code === "EHOSTUNREACH";
      if (!notReady) opts.onError?.(`[gateway] website request failed: ${err.code ?? err.message}`);
      unavailable(req, res, notReady ? 503 : err.code === "ETIMEDOUT" ? 504 : 502);
    });

    // The visitor went away: stop the website's work for them.
    res.on("close", () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
  };

  return {
    handler(req, res) {
      if (isApiPath(req.url)) api(req, res);
      else proxy(req, res);
    },
    close() {
      agent.destroy();
    },
  };
}

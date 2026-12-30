/**
 * Content-Security-Policy for every HTML page, built per request with a fresh nonce
 * (src/proxy.ts). Next.js reads the nonce from the request's CSP header and puts it on its
 * own <script> tags; anything else that renders an inline script (next-themes) gets the
 * nonce through the "x-nonce" request header.
 *
 *   script-src  'nonce-…' 'strict-dynamic'  → only scripts Next itself loads can run
 *   connect-src 'self' + the API origin and its websocket (Socket.io); with a relative API URL
 *               (website and API on one address) the page's own wss:// origin
 *   img-src     'self' data: blob: + the API origin (local /uploads) + media origins + the map tile host
 *   frame-src   only the Jitsi server (embedded online classes)
 *   frame-ancestors 'none', object-src 'none', base-uri 'self', form-action 'self'
 *
 * Styles allow 'unsafe-inline': server-rendered style="" attributes (Radix popovers, progress
 * bars) cannot carry a nonce, and style injection cannot run code.
 */

export const NONCE_HEADER = "x-nonce";
export const CSP_HEADER = "Content-Security-Policy";

/**
 * Jitsi Meet origin for online classes / online parent-teacher meetings embedded in the page
 * (NEXT_PUBLIC_JITSI_DOMAIN, default meet.jit.si — the same server as the API's JITSI_DOMAIN).
 */
export function jitsiOrigin(domain: string | undefined = process.env.NEXT_PUBLIC_JITSI_DOMAIN): string {
  const host = (domain || "meet.jit.si").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  return /^[a-z0-9.-]+(:\d{2,5})?$/i.test(host) ? `https://${host.toLowerCase()}` : "https://meet.jit.si";
}

/** Camera, microphone and screen sharing only for the embedded Jitsi room; everything else off. */
export function permissionsPolicy(jitsi: string = jitsiOrigin()): string {
  const room = `("${jitsi}")`;
  return `geolocation=(self), microphone=${room}, camera=${room}, display-capture=${room}, payment=(), usb=(), interest-cohort=()`;
}

/** Static headers sent with every page (also set in next.config.js for /_next and /public). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": permissionsPolicy(),
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/**
 * Map tiles for transport tracking (Leaflet). OpenStreetMap's public tile server by default — no
 * key, no account; a school with heavy use points NEXT_PUBLIC_MAP_TILE_URL at its own tile host.
 */
export const DEFAULT_MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export function mapTileOrigin(url: string | undefined = process.env.NEXT_PUBLIC_MAP_TILE_URL): string {
  const template = url || DEFAULT_MAP_TILE_URL;
  // "{s}." is Leaflet's subdomain placeholder (a./b./c.): allow every subdomain of that host.
  const sharded = template.includes("{s}.");
  const origin = originOf(template.replace("{s}.", "s."));
  if (!origin) return "https://tile.openstreetmap.org";
  return sharded ? origin.replace("://s.", "://*.") : origin;
}

/** Origins that serve uploaded pictures besides the API itself (Cloudinary by default). */
const DEFAULT_MEDIA_ORIGINS = ["https://res.cloudinary.com"];

export interface CspOptions {
  nonce: string;
  /** NEXT_PUBLIC_API_URL — absolute (https://api.example.pk/api/v1) or relative (/api/v1). */
  apiUrl?: string;
  /** Extra origins for pictures (comma separated in NEXT_PUBLIC_MEDIA_ORIGINS), e.g. an S3/CDN host. */
  mediaOrigins?: string[];
  /** Development adds what React Fast Refresh / HMR need ('unsafe-eval', dev websocket). */
  dev?: boolean;
  /** Origins allowed in <iframe> (the Jitsi server for embedded live classes). */
  frameOrigins?: string[];
  /**
   * The page's own public origin (https://host), from the request. Used when the API shares the
   * website's address (relative apiUrl): its websocket origin is listed explicitly, because
   * browsers older than about 2022 do not let 'self' cover ws:// / wss://, and an https page
   * gets upgrade-insecure-requests.
   */
  selfOrigin?: string | null;
}

/**
 * The public origin of a request from its Host and X-Forwarded-Proto headers, or null when the
 * host is not a plain host[:port] (it ends up in a response header, so nothing else is accepted).
 */
export function requestOrigin(host: string | null | undefined, forwardedProto: string | null | undefined, fallbackProtocol = "http:"): string | null {
  const h = (host ?? "").trim().toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/.test(h) || h.length > 253) return null;
  const proto = (forwardedProto ?? "").split(",")[0]!.trim().toLowerCase();
  const scheme = proto === "https" || proto === "http" ? proto : fallbackProtocol.replace(/:$/, "") === "https" ? "https" : "http";
  return `${scheme}://${h}`;
}

/** Origin of an absolute URL, or null for relative / invalid ones. */
export function originOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** ws(s):// origin matching an http(s):// origin (Socket.io's websocket transport). */
export function wsOriginOf(origin: string): string {
  return origin.replace(/^http/, "ws");
}

export function parseOrigins(list: string | undefined | null): string[] {
  if (!list) return [];
  return list
    .split(/[\s,]+/)
    .map((s) => originOf(s.trim()))
    .filter((s): s is string => !!s);
}

/** A random base64 nonce (128 bits) using Web Crypto (works in the Node and Edge runtimes). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function buildCsp({ nonce, apiUrl, mediaOrigins = [], dev = false, frameOrigins = [jitsiOrigin()], selfOrigin = null }: CspOptions): string {
  const api = originOf(apiUrl);
  // API on the website's own address (relative NEXT_PUBLIC_API_URL): REST is 'self'; Socket.io's
  // websocket is the same host over ws(s).
  const self = api ? null : originOf(selfOrigin);
  const unique = (xs: (string | null | undefined | false)[]) => Array.from(new Set(xs.filter(Boolean) as string[]));

  // Map tiles are plain <img> requests: img-src only (nothing is fetched from the tile host by script).
  const tiles = mapTileOrigin();
  const connect = unique(["'self'", api, api && wsOriginOf(api), self && wsOriginOf(self), dev && "ws://localhost:*", dev && "ws://127.0.0.1:*"]);
  const img = unique(["'self'", "data:", "blob:", api, ...DEFAULT_MEDIA_ORIGINS, ...mediaOrigins, tiles]);
  const media = unique(["'self'", "blob:", api, ...DEFAULT_MEDIA_ORIGINS, ...mediaOrigins]);
  const script = unique([`'nonce-${nonce}'`, "'strict-dynamic'", dev && "'unsafe-eval'"]);

  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", img],
    ["media-src", media],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", connect],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["frame-src", frameOrigins.length ? unique(frameOrigins) : ["'none'"]],
    ["frame-ancestors", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
  ];
  const parts = directives.map(([k, v]) => `${k} ${v.join(" ")}`);
  // Upgrade only in production behind https (it would break a plain-http API on localhost).
  if (!dev && (api ?? self)?.startsWith("https://")) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Build the CSP for this deployment from the public env vars. */
export function cspFromEnv(nonce: string, selfOrigin: string | null = null): string {
  return buildCsp({
    nonce,
    selfOrigin,
    apiUrl: process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1",
    mediaOrigins: parseOrigins(process.env.NEXT_PUBLIC_MEDIA_ORIGINS),
    dev: process.env.NODE_ENV === "development",
  });
}

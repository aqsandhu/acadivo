/**
 * The single-port web gateway (src/gateway/webGateway.ts): API paths stay with the API handler,
 * everything else is streamed to the website untouched — before any Express middleware.
 */
import http, { type IncomingMessage, type RequestListener, type Server } from "http";
import type { AddressInfo } from "net";
import express from "express";
import helmet from "helmet";
import { createWebGateway, forwardableHeaders, isApiPath, parseWebOrigin, startingPage, type WebGateway } from "../../src/gateway/webGateway";

const listen = (handler: RequestListener): Promise<Server> =>
  new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
const portOf = (s: Server) => (s.address() as AddressInfo).port;
const close = (s: Server) =>
  new Promise<void>((resolve) => {
    s.closeAllConnections?.();
    s.close(() => resolve());
  });

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}
function call(port: number, path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: opts.method ?? "GET", headers: opts.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(opts.body);
  });
}

describe("gateway: which paths belong to the API", () => {
  it("keeps /api, /uploads, /socket.io and /health; everything else is the website", () => {
    for (const p of ["/api", "/api/v1/health/live", "/api/docs", "/uploads/public/a.png?x=1", "/socket.io/?EIO=4&transport=polling", "/socket.io", "/health", "/health?probe=1"]) expect(isApiPath(p)).toBe(true);
    for (const p of ["/", "", undefined, "/login", "/apiary", "/api-docs", "/uploadsx/a", "/healthz", "/health/x", "/socket.iox", "/_next/static/chunks/a.js", "/teacher?next=/api/v1", "/favicon.svg"]) expect(isApiPath(p)).toBe(false);
  });

  it("reads WEB_INTERNAL_ORIGIN strictly", () => {
    expect(parseWebOrigin(undefined)).toBeNull();
    expect(parseWebOrigin("  ")).toBeNull();
    expect(parseWebOrigin("http://127.0.0.1:3000")).toEqual({ hostname: "127.0.0.1", port: 3000 });
    expect(parseWebOrigin("http://web/")).toEqual({ hostname: "web", port: 80 });
    for (const bad of ["127.0.0.1:3000", "https://example.pk", "http://127.0.0.1:3000/app", "http://user@127.0.0.1:3000", "http://127.0.0.1:3000/?a=1"]) expect(() => parseWebOrigin(bad)).toThrow(/WEB_INTERNAL_ORIGIN/);
  });

  it("drops hop-by-hop headers, including the ones Connection names", () => {
    expect(forwardableHeaders({ host: "a.pk", connection: "keep-alive, X-Secret-Hop", "x-secret-hop": "1", "keep-alive": "timeout=5", "transfer-encoding": "chunked", upgrade: "websocket", te: "trailers", cookie: "a=1", "set-cookie": ["a=1", "b=2"] })).toEqual({
      host: "a.pk",
      cookie: "a=1",
      "set-cookie": ["a=1", "b=2"],
    });
  });
});

describe("gateway: proxying the website", () => {
  let web: Server;
  let front: Server;
  let gateway: WebGateway;
  const seen: Array<{ url: string; method: string; headers: http.IncomingHttpHeaders; body: string }> = [];
  const errors: string[] = [];
  let webHandler: (req: IncomingMessage, res: http.ServerResponse, body: string) => void;

  // The API side is a real Express app with the middleware that must NOT touch website responses.
  const api = express();
  api.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } }));
  api.use(express.json({ limit: "1kb" }));
  api.get("/api/v1/ping", (_req, res) => res.json({ api: true }));
  api.get("/health", (_req, res) => res.json({ status: "ok" }));
  api.use((_req, res) => res.status(404).json({ api: true, notFound: true }));

  beforeAll(async () => {
    web = await listen((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        seen.push({ url: req.url ?? "", method: req.method ?? "", headers: req.headers, body });
        webHandler(req, res, body);
      });
    });
    gateway = createWebGateway({ target: { hostname: "127.0.0.1", port: portOf(web) }, api, trustProxy: true, hsts: true, timeoutMs: 400, onError: (m) => errors.push(m) });
    front = await listen(gateway.handler);
  });
  afterAll(async () => {
    gateway.close();
    await close(front);
    await close(web);
  });
  beforeEach(() => {
    seen.length = 0;
    errors.length = 0;
    webHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "script-src 'nonce-abc'", "Set-Cookie": ["a=1; Path=/", "b=2; Path=/"], Connection: "keep-alive", "Keep-Alive": "timeout=5" });
      res.end("<html>site</html>");
    };
  });

  it("API paths are answered by the API with its own headers; the website never sees them", async () => {
    const res = await call(portOf(front), "/api/v1/ping");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ api: true });
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect((await call(portOf(front), "/health")).status).toBe(200);
    expect(JSON.parse((await call(portOf(front), "/api/nope")).body)).toEqual({ api: true, notFound: true });
    expect(seen).toHaveLength(0);
  });

  it("pages (also \"/\") come from the website untouched: its CSP, its cookies, no API headers", async () => {
    for (const path of ["/", "/login?next=%2Fteacher", "/_next/static/chunks/app.js"]) {
      const res = await call(portOf(front), path, { headers: { Host: "acadivo.example.pk", "X-Forwarded-Proto": "https", "X-Forwarded-For": "203.0.113.7", Cookie: "acadivo_role=TEACHER" } });
      expect(res.status).toBe(200);
      expect(res.body).toBe("<html>site</html>");
      expect(res.headers["content-security-policy"]).toBe("script-src 'nonce-abc'"); // not helmet's
      expect(res.headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2; Path=/"]);
      expect(res.headers["x-dns-prefetch-control"]).toBeUndefined(); // a helmet header
      expect(res.headers["keep-alive"]).not.toBe("timeout=5, max=1000"); // hop-by-hop is the front server's own
      expect(res.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    }
    expect(seen.map((s) => s.url)).toEqual(["/", "/login?next=%2Fteacher", "/_next/static/chunks/app.js"]);
    const h = seen[0].headers;
    expect(h.host).toBe("acadivo.example.pk"); // the visitor's host, not 127.0.0.1
    expect(h["x-forwarded-host"]).toBe("acadivo.example.pk");
    expect(h["x-forwarded-proto"]).toBe("https");
    expect(h["x-forwarded-for"]).toMatch(/^203\.0\.113\.7, (::ffff:)?127\.0\.0\.1$/);
    expect(h.cookie).toBe("acadivo_role=TEACHER");
  });

  it("a client cannot choose the forwarded host; plain http stays http and gets no HSTS", async () => {
    const res = await call(portOf(front), "/login", { headers: { Host: "acadivo.example.pk", "X-Forwarded-Host": "evil.example", "X-Forwarded-Port": "1" } });
    expect(seen[0].headers["x-forwarded-host"]).toBe("acadivo.example.pk");
    expect(seen[0].headers["x-forwarded-port"]).toBeUndefined();
    expect(seen[0].headers["x-forwarded-proto"]).toBe("http");
    expect(res.headers["strict-transport-security"]).toBeUndefined();
  });

  it("without a trusted proxy, forwarded headers from the client are ignored", async () => {
    const g = createWebGateway({ target: { hostname: "127.0.0.1", port: portOf(web) }, api, trustProxy: false, hsts: true });
    const s = await listen(g.handler);
    try {
      const res = await call(portOf(s), "/login", { headers: { "X-Forwarded-Proto": "https", "X-Forwarded-For": "203.0.113.7" } });
      expect(seen[0].headers["x-forwarded-proto"]).toBe("http");
      expect(seen[0].headers["x-forwarded-for"]).toMatch(/^(::ffff:)?127\.0\.0\.1$/);
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    } finally {
      g.close();
      await close(s);
    }
  });

  it("passes request bodies of any size and status codes / redirects through as they are", async () => {
    webHandler = (req, res, body) => {
      if (req.method === "POST") {
        res.writeHead(201, { "Content-Type": "text/plain" });
        res.end(String(body.length));
      } else {
        res.writeHead(307, { Location: "/login" });
        res.end();
      }
    };
    const big = "x".repeat(300_000); // far over the API's 1 kb JSON limit: its body parser is not in the way
    const post = await call(portOf(front), "/some/form", { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": String(big.length) }, body: big });
    expect(post.status).toBe(201);
    expect(post.body).toBe("300000");
    const redirect = await call(portOf(front), "/");
    expect(redirect.status).toBe(307);
    expect(redirect.headers.location).toBe("/login"); // relative: never an internal address
  });

  it("streams: the first bytes arrive before the website has finished", async () => {
    let finish: () => void = () => undefined;
    webHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.write("<html>first");
      finish = () => res.end("last</html>");
    };
    const got = await new Promise<string>((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port: portOf(front), path: "/slow" }, (res) => {
        let text = "";
        res.on("data", (c) => {
          text += c;
          if (text === "<html>first") finish();
        });
        res.on("end", () => resolve(text));
      });
      req.on("error", reject);
    });
    expect(got).toBe("<html>firstlast</html>");
  });

  it("a visitor who leaves stops the website's work for them", async () => {
    let upstreamClosed: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => (upstreamClosed = resolve));
    webHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.write("partial");
      res.on("close", () => upstreamClosed());
    };
    await new Promise<void>((resolve) => {
      const req = http.get({ host: "127.0.0.1", port: portOf(front), path: "/abandoned" }, (res) => {
        res.once("data", () => {
          req.destroy();
          resolve();
        });
      });
      req.on("error", () => undefined);
    });
    await closed; // would time the test out if the upstream request were left running
  });

  it("answers 504 when the website does not answer in time", async () => {
    webHandler = () => undefined; // never answers
    const res = await call(portOf(front), "/stuck", { headers: { Accept: "application/json" } });
    expect(res.status).toBe(504);
    expect(JSON.parse(res.body).error.code).toBe("WEB_UNAVAILABLE");
    expect(errors.join()).toMatch(/ETIMEDOUT/);
  });
});

describe("gateway: the website is not up yet", () => {
  let front: Server;
  let gateway: WebGateway;
  const errors: string[] = [];

  beforeAll(async () => {
    // A port nothing listens on: bind, note the number, close.
    const tmp = await listen(() => undefined);
    const dead = portOf(tmp);
    await close(tmp);
    gateway = createWebGateway({ target: { hostname: "127.0.0.1", port: dead }, api: (_req, res) => res.end("api"), onError: (m) => errors.push(m) });
    front = await listen(gateway.handler);
  });
  afterAll(async () => {
    gateway.close();
    await close(front);
  });

  it("browsers get a small Urdu + English page that reloads itself (503, Retry-After, not cached)", async () => {
    const res = await call(portOf(front), "/login", { headers: { Accept: "text/html,application/xhtml+xml" } });
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("5");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.body).toBe(startingPage());
    expect(res.body).toContain('lang="ur" dir="rtl"');
    expect(res.body).toContain("ویب سائٹ شروع ہو رہی ہے");
    expect(res.body).toContain("The website is starting");
    expect(res.body).toContain('http-equiv="refresh"');
    expect(res.body).not.toMatch(/<script/i);
    expect(errors).toHaveLength(0); // "not up yet" is expected during start, not an error
  });

  it("other clients get JSON; POSTs are never answered with the HTML page; the API keeps working", async () => {
    const res = await call(portOf(front), "/_next/data.json", { headers: { Accept: "*/*" } });
    expect(res.status).toBe(503);
    expect(JSON.parse(res.body)).toMatchObject({ success: false, error: { code: "WEB_UNAVAILABLE" } });
    const post = await call(portOf(front), "/login", { method: "POST", headers: { Accept: "text/html" }, body: "a=1" });
    expect(post.status).toBe(503);
    expect(post.headers["content-type"]).toContain("application/json");
    const head = await call(portOf(front), "/login", { method: "HEAD", headers: { Accept: "text/html" } });
    expect(head.status).toBe(503);
    expect(head.body).toBe("");
    expect((await call(portOf(front), "/api/v1/anything")).body).toBe("api");
  });
});

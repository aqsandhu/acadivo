/**
 * Enumerates every route of the Express app by walking the router stack.
 * Used by the authorization matrix (route-matrix.test.ts).
 */
export interface RouteInfo {
  method: string;
  /** Full path with `:param` placeholders, e.g. /api/v1/fee/records/:id */
  path: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function mountPath(layer: any): string {
  if (layer.regexp?.fast_slash) return "";
  if (layer.regexp?.fast_star) return "/*";
  let src: string = layer.regexp?.source ?? "";
  // Express 4 compiles a mount path to  ^\/api\/v1\/fee\/?(?=\/|$)
  src = src.replace(/^\^/, "").replace(/\\\/\?\(\?=\\\/\|\$\)$/, "").replace(/\$$/, "");
  let i = 0;
  const keys: any[] = layer.keys ?? [];
  src = src.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${keys[i++]?.name ?? "param"}`);
  return src.replace(/\\(.)/g, "$1");
}

function walk(stack: any[], prefix: string, out: RouteInfo[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        for (const method of Object.keys(layer.route.methods)) {
          if (method === "_all") continue;
          out.push({ method: method.toUpperCase(), path: (prefix + (p === "/" ? "" : p)) || "/" });
        }
      }
    } else if (layer.name === "router" && layer.handle?.stack) {
      walk(layer.handle.stack, prefix + mountPath(layer), out);
    }
  }
}

export function listRoutes(app: any): RouteInfo[] {
  const out: RouteInfo[] = [];
  walk(app._router.stack, "", out);
  const seen = new Set<string>();
  return out.filter((r) => {
    const k = `${r.method} ${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const routeKey = (r: RouteInfo) => `${r.method} ${r.path}`;

/** Replace `:param` placeholders with a syntactically valid id that matches nothing. */
export function concretePath(path: string, id = "00000000-0000-4000-8000-000000000000"): string {
  return path.replace(/:[A-Za-z0-9_]+\??/g, id);
}

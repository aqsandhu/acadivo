/**
 * @file src/docs/apiDocs.ts
 * @description Interactive API docs (Swagger UI) at /api/docs, from docs/openapi.yaml.
 *
 *   GET /api/docs               Swagger UI
 *   GET /api/docs/openapi.json  the spec as JSON
 *   GET /api/docs/openapi.yaml  the spec as YAML
 *
 * Mounted only when NODE_ENV !== "production", or when API_DOCS_ENABLED=true.
 * The spec is found at API_DOCS_PATH, else docs/openapi.yaml of the repo (from src or dist),
 * else ./docs/openapi.yaml or ./openapi.yaml under the working directory. When no spec file is
 * found the docs are simply not mounted (a warning is logged).
 * Regenerate the spec with `npm run docs:openapi` in packages/api.
 */

import fs from "fs";
import path from "path";
import { Express, Request, Response, NextFunction } from "express";
import YAML from "yaml";
import swaggerUi from "swagger-ui-express";
import { logger } from "../utils/logger";

export const API_DOCS_PATH = "/api/docs";

export function apiDocsEnabled(): boolean {
  const flag = String(process.env.API_DOCS_ENABLED ?? "").toLowerCase();
  if (["1", "true", "yes", "on"].includes(flag)) return true;
  if (["0", "false", "no", "off"].includes(flag)) return false;
  return process.env.NODE_ENV !== "production";
}

export function findSpecFile(): string | null {
  const candidates = [
    process.env.API_DOCS_PATH,
    path.resolve(__dirname, "../../../../docs/openapi.yaml"), // src/docs or dist/docs inside packages/api
    path.resolve(process.cwd(), "docs/openapi.yaml"),
    path.resolve(process.cwd(), "../../docs/openapi.yaml"),
    path.resolve(process.cwd(), "openapi.yaml"),
  ].filter((p): p is string => !!p);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** Swagger UI needs scripts/styles from 'self'; the API's default CSP is `default-src 'none'`. */
function docsCsp(_req: Request, res: Response, next: NextFunction) {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'"
  );
  next();
}

export function mountApiDocs(app: Express): boolean {
  if (!apiDocsEnabled()) return false;
  const file = findSpecFile();
  if (!file) {
    logger.warn("API docs: docs/openapi.yaml not found — /api/docs not mounted (set API_DOCS_PATH).");
    return false;
  }
  let spec: Record<string, unknown>;
  const raw = fs.readFileSync(file, "utf8");
  try {
    spec = YAML.parse(raw);
  } catch (err: any) {
    logger.warn(`API docs: cannot parse ${file}: ${err.message}`);
    return false;
  }

  app.get(`${API_DOCS_PATH}/openapi.json`, (_req, res) => res.json(spec));
  app.get(`${API_DOCS_PATH}/openapi.yaml`, (_req, res) => res.type("application/yaml").send(raw));
  app.use(
    API_DOCS_PATH,
    docsCsp,
    swaggerUi.serve,
    swaggerUi.setup(spec, {
      customSiteTitle: "Acadivo API docs",
      swaggerOptions: { persistAuthorization: true, docExpansion: "none", filter: true, tagsSorter: "alpha" },
    })
  );
  return true;
}

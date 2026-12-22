// ─────────────────────────────────────────────
// Report file storage abstraction.
// Current driver: local disk under REPORT_STORAGE_DIR (default
// ./storage/reports, gitignored). A cloud driver (S3/Cloudinary) can implement
// the same interface; reports are also regenerated from stored data if lost.
// ─────────────────────────────────────────────

import fs from "fs/promises";
import path from "path";

export interface ReportStorage {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer | null>;
}

const SAFE_KEY = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.pdf$/;

function assertKey(key: string) {
  if (!SAFE_KEY.test(key)) throw new Error(`Invalid storage key: ${key}`);
}

class LocalReportStorage implements ReportStorage {
  constructor(private readonly root: string) {}

  async save(key: string, data: Buffer) {
    assertKey(key);
    const file = path.join(this.root, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }

  async read(key: string) {
    assertKey(key);
    try {
      return await fs.readFile(path.join(this.root, key));
    } catch (err: any) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }
}

let instance: ReportStorage | null = null;

export function reportStorage(): ReportStorage {
  if (!instance) {
    const root = path.resolve(process.env.REPORT_STORAGE_DIR || path.join(process.cwd(), "storage", "reports"));
    instance = new LocalReportStorage(root);
  }
  return instance;
}

export function reportKey(tenantId: string, requestId: string) {
  return `${tenantId}/${requestId}.pdf`;
}

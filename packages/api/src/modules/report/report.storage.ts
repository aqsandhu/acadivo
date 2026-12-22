// ─────────────────────────────────────────────
// Report file storage: the shared object storage (src/services/storage), "reports" area —
// local disk under REPORT_STORAGE_DIR by default, or a private S3-compatible bucket prefix when
// STORAGE_DRIVER=s3. Reports are private: the API streams them after its ownership check.
// Reports are also regenerated from stored data if a file is lost.
// ─────────────────────────────────────────────

import { getStorage } from "../../services/storage";

export interface ReportStorage {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer | null>;
}

const SAFE_KEY = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.pdf$/;

function assertKey(key: string) {
  if (!SAFE_KEY.test(key)) throw new Error(`Invalid storage key: ${key}`);
}

export function reportStorage(): ReportStorage {
  const store = getStorage("reports");
  return {
    async save(key, data) {
      assertKey(key);
      await store.put(key, data, { contentType: "application/pdf" });
    },
    async read(key) {
      assertKey(key);
      return store.get(key);
    },
  };
}

export function reportKey(tenantId: string, requestId: string) {
  return `${tenantId}/${requestId}.pdf`;
}

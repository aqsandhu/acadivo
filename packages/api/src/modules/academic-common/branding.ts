// ─────────────────────────────────────────────
// School branding for printed documents (fee receipts, result cards, progress
// report PDFs): name, motto, contact lines and the school's own logo.
// ─────────────────────────────────────────────

import { prisma } from "../../config/database";
import { getStorage } from "../../services/storage";
import { isPublicKey, keyFromFileUrl } from "../../utils/fileUrl";
import { logger } from "../../utils/logger";

/** School details as printed (and as returned in receipt / result-card JSON). */
export interface SchoolInfo {
  name: string;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  motto?: string | null;
  /** Public logo URL (JSON only; PDFs get the bytes separately). */
  logoUrl?: string | null;
}

/** App brand colours (web `--primary` 161 84% 27%) used on every PDF. */
export const PDF_BRAND = {
  brand: "#0B7F5A",
  brandDark: "#075E43",
  accent: "#10B981",
  soft: "#E9F8F1",
  onBrandMuted: "#D1FAE5",
} as const;

/** True when the URL is a public logo stored by this API for this school. */
export function isOwnPublicLogo(url: string, tenantId: string): boolean {
  const key = keyFromFileUrl(url);
  return !!key && isPublicKey(key) && key.startsWith(`public/acadivo/${tenantId}/`);
}

function isPngOrJpeg(b: Buffer): boolean {
  if (b.length < 4) return false;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  return png || jpg;
}

/** Logo bytes for a stored logo URL; null for other hosts, missing files or formats pdfkit can't draw. */
export async function loadLogo(url: string | null | undefined): Promise<Buffer | null> {
  if (!url) return null;
  const key = keyFromFileUrl(url);
  // Only files stored by this API: never fetch an arbitrary address from the server.
  if (!key || !isPublicKey(key)) return null;
  try {
    const bytes = await getStorage("uploads").get(key);
    return bytes && isPngOrJpeg(bytes) ? bytes : null;
  } catch (err) {
    logger.warn(`School logo could not be read for a PDF: ${(err as Error).message}`);
    return null;
  }
}

export async function schoolInfo(tenantId: string): Promise<SchoolInfo> {
  const t = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, city: true, address: true, phone: true, email: true, website: true, motto: true, logo: true },
  });
  if (!t) return { name: "School" };
  return { name: t.name, city: t.city, address: t.address, phone: t.phone, email: t.email, website: t.website, motto: t.motto, logoUrl: t.logo };
}

/** One line of contact details: "address, city · phone · email · website". */
export function contactLine(s: SchoolInfo): string {
  const place = s.address && s.city && !s.address.toLowerCase().includes(s.city.toLowerCase()) ? `${s.address}, ${s.city}` : s.address || s.city || "";
  const web = s.website ? s.website.replace(/^https?:\/\//i, "").replace(/\/$/, "") : null;
  return [place, s.phone, s.email, web].filter((x) => !!x && String(x).trim()).join("  ·  ");
}

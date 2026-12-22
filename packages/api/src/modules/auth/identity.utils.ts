/**
 * @file src/modules/auth/identity.utils.ts
 * @description Pakistan-specific identity helpers: phone normalization (+92), CNIC / B-Form
 * validation, encryption-at-rest helpers and masking for display.
 */

import { encrypt, decrypt, hmacHash } from "../../utils/crypto";

/**
 * Normalize a Pakistani mobile number to E.164 (+923XXXXXXXXX).
 * Accepts 03XXXXXXXXX, 3XXXXXXXXX, 923XXXXXXXXX, +923XXXXXXXXX, 00923XXXXXXXXX, with spaces/dashes.
 * Returns null when the number is not a valid Pakistani mobile number.
 */
export function normalizePkPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = String(input).replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("92")) d = d.slice(2);
  else if (d.startsWith("0")) d = d.slice(1);
  if (!/^3\d{9}$/.test(d)) return null;
  return `+92${d}`;
}

export function isValidPkPhone(input: string | null | undefined): boolean {
  return normalizePkPhone(input) !== null;
}

/** +923001234567 → 0300*****67 (for telling the user where an OTP went). */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const n = normalizePkPhone(phone);
  const local = n ? `0${n.slice(3)}` : phone;
  if (local.length < 6) return "*".repeat(local.length);
  return `${local.slice(0, 4)}${"*".repeat(local.length - 6)}${local.slice(-2)}`;
}

/** a.khan@example.com → a****@example.com */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [name, domain] = email.split("@");
  if (!domain) return "***";
  return `${name.slice(0, 1)}${"*".repeat(Math.max(name.length - 1, 3))}@${domain}`;
}

/** CNIC / B-Form: 13 digits, usually written 12345-1234567-1. Returns digits only or null. */
export function normalizeCnic(input: string | null | undefined): string | null {
  if (!input) return null;
  const d = String(input).replace(/[\s-]/g, "");
  return /^\d{13}$/.test(d) ? d : null;
}

export function formatCnic(digits: string): string {
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

/** Encrypted value + lookup hash for a CNIC/B-Form, or nulls. */
export function protectCnic(input: string | null | undefined): { cnic: string | null; cnicHash: string | null } {
  const n = normalizeCnic(input);
  if (!n) return { cnic: null, cnicHash: null };
  return { cnic: encrypt(formatCnic(n)), cnicHash: cnicLookupHash(n) };
}

export function cnicLookupHash(input: string): string | null {
  const n = normalizeCnic(input);
  return n ? hmacHash(`cnic:${n}`) : null;
}

/** Decrypt for authorized display (admin screens). */
export function revealCnic(stored: string | null | undefined): string | null {
  if (!stored) return null;
  try {
    return decrypt(stored);
  } catch {
    return null;
  }
}

/** 35202-1234567-1 → 35202-*******-1 */
export function maskCnic(stored: string | null | undefined): string | null {
  const plain = revealCnic(stored);
  const n = normalizeCnic(plain);
  if (!n) return null;
  return `${n.slice(0, 5)}-*******-${n.slice(12)}`;
}

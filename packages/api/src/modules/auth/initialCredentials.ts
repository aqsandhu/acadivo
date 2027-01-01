/**
 * @file src/modules/auth/initialCredentials.ts
 * @description The password fields of a new account.
 *  - The school typed a password: it is temporary, the person must replace it at first sign-in.
 *  - No password typed, SMS works: the person makes one at first sign-in with the code we text them.
 *  - No password typed and this server cannot send SMS: a code would never arrive, so the account
 *    gets a random temporary password, returned once for the office to hand over with the ID.
 */

import { randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { hashPassword } from "../../utils/password";
import { smsDeliveryAvailable } from "../../services/providers/sms.provider";

/** Stored hash of an account that has no password yet (never matches anything). */
export const NO_PASSWORD = "!";

/** Easy to read out and type: no 0/O, 1/l/I. Always has letters and digits (password rule). */
export function makeTemporaryPassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += letters[randomInt(letters.length)];
  for (let i = 0; i < 4; i++) out += digits[randomInt(digits.length)];
  return out[0].toUpperCase() + out.slice(1);
}

export interface InitialCredentials {
  /** Columns of the User row. */
  fields: { passwordHash: string; passwordSetupRequired: boolean; mustChangePassword: boolean };
  /** Only when we made one: shown once to the office, stored nowhere in plain text. */
  temporaryPassword: string | null;
}

/**
 * `bulk`: a lighter hash for the random one-time passwords of an import. A file of 1,000 students makes up
 * to 2,000 accounts, which at the normal cost takes many minutes; the person's own password is hashed
 * at the normal cost when they replace this one at first sign-in.
 */
export async function initialCredentials(chosen?: string, bulk = false): Promise<InitialCredentials> {
  if (chosen) return { fields: { passwordHash: await hashPassword(chosen), passwordSetupRequired: false, mustChangePassword: true }, temporaryPassword: null };
  if (smsDeliveryAvailable()) return { fields: { passwordHash: NO_PASSWORD, passwordSetupRequired: true, mustChangePassword: false }, temporaryPassword: null };
  const temporaryPassword = makeTemporaryPassword();
  const passwordHash = bulk ? await bcrypt.hash(temporaryPassword, 8) : await hashPassword(temporaryPassword);
  return { fields: { passwordHash, passwordSetupRequired: false, mustChangePassword: true }, temporaryPassword };
}

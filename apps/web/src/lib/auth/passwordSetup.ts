/**
 * Hand-over from the login page to the set-password page when the API answers a login with
 * 403 PASSWORD_SETUP_REQUIRED + a short-lived setupToken (a temporary password given by the
 * school). Kept in memory only — it is a credential for ~10 minutes — so a reload simply falls
 * back to the SMS-code flow.
 */
interface PendingSetup {
  uniqueId: string;
  setupToken: string;
  expiresAt: number;
}

let pending: PendingSetup | null = null;

export function rememberPasswordSetup(uniqueId: string, setupToken: string, expiresInSeconds = 600) {
  pending = { uniqueId: uniqueId.trim().toUpperCase(), setupToken, expiresAt: Date.now() + Math.max(30, expiresInSeconds - 15) * 1000 };
}

/** The setup token for this ID, if still valid. */
export function pendingPasswordSetup(uniqueId: string): string | null {
  if (!pending || pending.expiresAt <= Date.now() || pending.uniqueId !== uniqueId.trim().toUpperCase()) return null;
  return pending.setupToken;
}

export function clearPasswordSetup() {
  pending = null;
}

/**
 * Who may see whose typing indicator and presence: the same people who may chat.
 *
 * 1. A cheap role matrix (same school; no student↔student, parent↔parent or
 *    student↔parent; super admins do not chat).
 * 2. When the communication module exposes `canStartConversation` (teacher must
 *    actually teach the student / the parent's child), that decides. Results are
 *    cached briefly because typing events are frequent.
 */
import { logger } from "../utils/logger";
import { DirectoryUser, InteractionPolicy, RealtimeUser } from "./types";

const STAFF = new Set(["PRINCIPAL", "ADMIN"]);
/** Platform accounts do not chat with schools. */
const PLATFORM = new Set(["SUPER_ADMIN", "SUPER_CASHIER"]);
const NARROW = new Set(["DRIVER", "ALUMNI", "CASHIER"]);

/** Pure role/tenant check. Symmetric. */
export function rolesMayInteract(a: { role: string; tenantId: string; userId?: string; id?: string }, b: { role: string; tenantId: string; id?: string }): boolean {
  if (!a.tenantId || a.tenantId !== b.tenantId) return false;
  if ((a.userId ?? a.id) === b.id) return false;
  if (PLATFORM.has(a.role) || PLATFORM.has(b.role)) return false;
  if (STAFF.has(a.role) || STAFF.has(b.role)) return true;
  // Narrow roles (van driver, alumni) are not part of class chat: only school staff may see them.
  if (NARROW.has(a.role) || NARROW.has(b.role)) return false;
  const pair = new Set([a.role, b.role]);
  if (pair.size === 1) return a.role === "TEACHER"; // teacher↔teacher only
  return pair.has("TEACHER"); // teacher↔student, teacher↔parent
}

type FineCheck = (
  sender: { userId: string; role: string; tenantId: string },
  receiver: { id: string; role: string; tenantId: string }
) => Promise<boolean>;

let fineCheckResolved = false;
let fineCheck: FineCheck | null = null;

function resolveFineCheck(): FineCheck | null {
  if (fineCheckResolved) return fineCheck;
  fineCheckResolved = true;
  try {
    // Lazy so realtime never breaks if the communication module is being rebuilt.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require("../modules/communication/access");
    if (mod && typeof mod.canStartConversation === "function") fineCheck = mod.canStartConversation as FineCheck;
  } catch (err) {
    logger.warn(`[realtime] communication access policy unavailable, using role matrix: ${(err as Error)?.message}`);
  }
  return fineCheck;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 10_000;
const cache = new Map<string, { value: boolean; expires: number }>();

function cacheGet(key: string): boolean | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(key: string, value: boolean): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}

export function clearPolicyCache(): void {
  cache.clear();
}

/** Default policy used by the realtime server. */
export const defaultInteractionPolicy: InteractionPolicy = async (a: RealtimeUser, b: DirectoryUser) => {
  if (!b.isActive) return false;
  if (!rolesMayInteract(a, b)) return false;
  const check = resolveFineCheck();
  if (!check) return true;
  const key = `${a.userId}>${b.id}`;
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;
  try {
    const allowed = Boolean(await check({ userId: a.userId, role: a.role, tenantId: a.tenantId }, b));
    cacheSet(key, allowed);
    return allowed;
  } catch (err) {
    logger.warn(`[realtime] interaction check failed: ${(err as Error)?.message}`);
    return false;
  }
};

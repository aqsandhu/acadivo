export const ROLES = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

export interface SessionUser {
  id: string;
  uniqueId: string;
  role: Role;
  tenantId?: string | null;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  avatar?: string | null;
  twoFactorEnabled?: boolean;
  language?: string | null;
  permissions?: string[] | null;
  tenant?: { id: string; name: string; code?: string; city?: string; logo?: string | null } | null;
  [key: string]: unknown;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data?: T;
  meta?: PageMeta;
  error?: { code?: string; details?: unknown };
  errors?: unknown;
}

export interface ApiResult<T> {
  data: T;
  meta?: PageMeta;
  message?: string;
}

/** Loosely typed API record — the API is evolving, pages read fields defensively. */
export type Rec = Record<string, any>;

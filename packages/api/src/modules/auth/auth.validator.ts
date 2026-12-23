/**
 * @file src/modules/auth/auth.validator.ts
 * @description Zod schemas for the identity endpoints.
 * Legacy field names (uniqueId / email / phone / parentId / tempToken / otp) are accepted
 * and normalized so older clients keep working.
 */

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";

/** 8–128 chars, at least one letter and one digit. Urdu letters count as letters. */
export const passwordSchema = z
  .string({ error: (iss) => (iss.input === undefined ? "Password is required" : undefined) })
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters")
  .refine((v) => /\p{L}/u.test(v) && /\d/.test(v), "Password must contain at least one letter and one number");

const identifier = z.string().trim().min(3, "ID is required").max(254);
const otpCode = z.string().trim().regex(/^\d{6}$/, "Code must be 6 digits");

/** Accepts { identifier } or legacy { uniqueId } / { email } / { phone } / { parentId } / { id }. */
function withIdentifier<T extends z.ZodRawShape>(shape: T) {
  return z
    .object({
      identifier: identifier.optional(),
      uniqueId: identifier.optional(),
      id: identifier.optional(),
      parentId: identifier.optional(),
      email: identifier.optional(),
      phone: identifier.optional(),
      ...shape,
    })
    .transform((v) => {
      const { uniqueId, id, parentId, email, phone, ...rest } = v as Record<string, unknown>;
      return { ...rest, identifier: (rest.identifier ?? uniqueId ?? id ?? parentId ?? email ?? phone) as string | undefined };
    })
    .refine((v) => !!v.identifier, { message: "ID is required", path: ["identifier"] });
}

export const loginSchema = withIdentifier({
  password: z.string().min(1, "Password is required").max(128),
});

/**
 * Body token (mobile) — optional because the web sends the refresh token in the httpOnly
 * `acadivo_rt` cookie instead. The controller answers 401 when neither is present.
 */
export const refreshSchema = z.object({
  refreshToken: z.string().min(10, "Refresh token is required").max(4000).optional(),
});

export const logoutSchema = z.object({
  refreshToken: z.string().optional(),
  allDevices: z.boolean().optional().default(false),
});

export const requestSetupSchema = withIdentifier({});

export const completeSetupSchema = withIdentifier({
  otp: otpCode.optional(),
  code: otpCode.optional(),
  /** Returned by a login with a temporary password (403 PASSWORD_SETUP_REQUIRED, error.details.setupToken). */
  setupToken: z.string().min(20).max(1000).optional(),
  newPassword: passwordSchema.optional(),
  password: passwordSchema.optional(),
})
  .transform((v: Record<string, any>) => ({
    identifier: v.identifier as string,
    code: (v.code ?? v.otp) as string | undefined,
    setupToken: v.setupToken as string | undefined,
    newPassword: (v.newPassword ?? v.password) as string,
  }))
  .refine((v) => !!v.code || !!v.setupToken, { message: "Code must be 6 digits", path: ["code"] })
  .refine((v) => !!v.newPassword, { message: "Password is required", path: ["newPassword"] });

export const forgotPasswordSchema = withIdentifier({
  channel: z.enum(["sms", "email"]).optional(),
});

/** Either { identifier, code, newPassword } (SMS OTP) or { token, newPassword } (email link). */
export const resetTokenCheckSchema = z.object({ token: z.string().trim().min(1).max(200) }).strict();

export const resetPasswordSchema = z
  .object({
    identifier: identifier.optional(),
    uniqueId: identifier.optional(),
    email: identifier.optional(),
    phone: identifier.optional(),
    code: otpCode.optional(),
    otp: otpCode.optional(),
    token: z.string().min(20).max(200).optional(),
    newPassword: passwordSchema,
  })
  .transform((v) => ({
    identifier: v.identifier ?? v.uniqueId ?? v.email ?? v.phone,
    code: v.code ?? v.otp,
    token: v.token,
    newPassword: v.newPassword,
  }))
  .refine((v) => !!v.token || (!!v.identifier && !!v.code), {
    message: "Provide either the reset link token, or your ID with the 6-digit code",
    path: ["code"],
  });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required").max(128),
  newPassword: passwordSchema,
});

export const twoFactorCodeSchema = z.object({
  code: z.string().trim().min(6).max(20),
});

export const twoFactorVerifySchema = z
  .object({
    twoFactorToken: z.string().min(10).optional(),
    tempToken: z.string().min(10).optional(),
    code: z.string().trim().min(6).max(20),
  })
  .transform((v) => ({ twoFactorToken: (v.twoFactorToken ?? v.tempToken) as string, code: v.code }))
  .refine((v) => !!v.twoFactorToken, { message: "twoFactorToken is required", path: ["twoFactorToken"] });

export const twoFactorDisableSchema = z.object({
  password: z.string().min(1, "Password is required").max(128),
  code: z.string().trim().min(6).max(20),
});

export const updateProfileSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    avatar: z.string().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE).nullable().optional(),
    language: z.enum(["en", "ur"]).optional(),
    darkMode: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
  })
  .strict();

export const sessionIdParam = z.object({ id: z.string().uuid() });

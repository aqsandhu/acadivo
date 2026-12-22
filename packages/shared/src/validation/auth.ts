/**
 * Authentication validation schemas
 */

import { z } from "zod";
import { emailSchema, passwordSchema } from "./common";

/**
 * Login: mirrors the API (POST /api/v1/auth/login). Users normally sign in with
 * their Acadivo ID (e.g. STD-LHR001-0123); email is accepted as an alternative.
 */
export const loginSchema = z
  .object({
    uniqueId: z.string().trim().min(1).optional(),
    email: emailSchema.optional(),
    password: z.string().min(1, "Password is required"),
  })
  .refine((data) => Boolean(data.uniqueId || data.email), {
    message: "Either uniqueId or email is required",
    path: ["uniqueId"],
  });

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  firstName: z.string().min(2).max(100),
  lastName: z.string().min(2).max(100),
  role: z.enum(["SUPER_ADMIN", "ADMIN", "PRINCIPAL", "TEACHER", "STUDENT", "PARENT"]),
  tenantId: z.string().uuid().optional(),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: passwordSchema,
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"],
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
  confirmPassword: z.string(),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"],
});

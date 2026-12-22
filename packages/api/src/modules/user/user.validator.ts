import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";

export const SUPPORTED_LANGUAGES = ["en", "ur"] as const;
export const THEMES = ["light", "dark", "system"] as const;

export const updateMeSchema = z
  .object({
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    avatar: z.string().url().max(500).refine(isHttpUrl, HTTP_URL_MESSAGE).nullable().optional(),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().optional(),
    dateOfBirth: z.coerce.date().max(new Date(), "Date of birth cannot be in the future").nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    language: z.enum(SUPPORTED_LANGUAGES).optional(),
    /** "system" is stored as a preference; darkMode mirrors light/dark for older clients. */
    theme: z.enum(THEMES).optional(),
    darkMode: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
  })
  .strict();

export const preferencesSchema = z
  .object({
    language: z.enum(SUPPORTED_LANGUAGES).optional(),
    theme: z.enum(THEMES).optional(),
    darkMode: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
    /** Free-form UI preferences (string values, small). */
    extra: z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
  })
  .strict();

export type UpdateMeInput = z.infer<typeof updateMeSchema>;
export type PreferencesInput = z.infer<typeof preferencesSchema>;

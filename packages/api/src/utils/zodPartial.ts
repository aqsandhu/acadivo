// ─────────────────────────────────────────────
// Zod helpers shared by the module validators.
// ─────────────────────────────────────────────

import { z } from "zod";

/**
 * `.partial()` for update (PATCH/PUT) schemas. In Zod 4 a `.default()` inside `.partial()` still
 * fills an absent key, so an update that names one field would also reset every defaulted field.
 * This drops the defaults: a key the client did not send stays absent.
 */
export function partialUpdate<Shape extends z.ZodRawShape, Config extends z.core.$ZodObjectConfig>(
  schema: z.ZodObject<Shape, Config>
): z.ZodObject<{ -readonly [K in keyof Shape]: z.ZodOptional<Shape[K]> }, Config> {
  const stripped: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    let inner = field as z.ZodType;
    while (["default", "prefault"].includes(inner._zod.def.type)) inner = (inner._zod.def as unknown as { innerType: z.ZodType }).innerType;
    stripped[key] = inner;
  }
  return schema.extend(stripped).partial() as unknown as z.ZodObject<{ -readonly [K in keyof Shape]: z.ZodOptional<Shape[K]> }, Config>;
}

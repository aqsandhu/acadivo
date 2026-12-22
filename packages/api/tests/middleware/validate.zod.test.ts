/**
 * Zod 4 + the validate middleware: 400 responses keep `error.details` as { field: [messages] }
 * and the short messages the web/mobile clients translate (apps/web/src/lib/i18n/validation.ts).
 */
import express from "express";
import request from "supertest";
import { z } from "zod";
import { validate, validateQuery, formatZodErrors } from "../../src/middleware/validate";
import { errorHandler } from "../../src/middleware/errorHandler";
import { legacyZodMessage } from "../../src/utils/zodErrors";
import { partialUpdate } from "../../src/utils/zodPartial";
import { updateAnnouncementSchema } from "../../src/modules/school-admin/school-admin.validator";
import { updatePlanSchema } from "../../src/modules/super-admin/super-admin.validator";

const messages = (schema: z.ZodTypeAny, input: unknown) => {
  const r = schema.safeParse(input);
  if (r.success) throw new Error("expected failure");
  return formatZodErrors(r.error);
};

describe("Zod messages (Zod 3 wording kept on Zod 4)", () => {
  it("required, type, size, format and enum messages", () => {
    const schema = z.object({
      name: z.string().min(2),
      bio: z.string().max(3).optional(),
      age: z.coerce.number().int().min(5).max(20),
      email: z.string().email(),
      site: z.string().url().optional(),
      id: z.string().uuid().optional(),
      role: z.enum(["TEACHER", "STUDENT"]),
      tags: z.array(z.string()).min(1),
      kind: z.literal("x").optional(),
    });
    expect(messages(schema, { bio: "long", age: "abc", email: "nope", site: "x", id: "1", role: "X", tags: [], kind: "y" })).toEqual({
      name: ["Required"],
      bio: ["String must contain at most 3 character(s)"],
      age: ["Expected number, received nan"],
      email: ["Invalid email"],
      site: ["Invalid url"],
      id: ["Invalid uuid"],
      role: ["Invalid enum value. Expected 'TEACHER' | 'STUDENT', received 'X'"],
      tags: ["Array must contain at least 1 element(s)"],
      kind: ['Invalid literal value, expected "x"'],
    });
    expect(messages(z.object({ n: z.number().min(1) }), { n: 0 })).toEqual({ n: ["Number must be greater than or equal to 1"] });
    expect(messages(z.object({ n: z.number().max(10) }), { n: 11 })).toEqual({ n: ["Number must be less than or equal to 10"] });
    expect(messages(z.object({ n: z.number().positive() }), { n: 0 })).toEqual({ n: ["Number must be greater than 0"] });
    expect(messages(z.object({ s: z.string() }), { s: 5 })).toEqual({ s: ["Expected string, received number"] });
    expect(messages(z.object({ s: z.string().min(1) }), { s: "" })).toEqual({ s: ["String must contain at least 1 character(s)"] });
    expect(messages(z.object({ d: z.coerce.date() }), { d: "not a date" })).toEqual({ d: ["Invalid date"] });
    expect(messages(z.object({ a: z.object({ b: z.string() }) }), { a: {} })).toEqual({ "a.b": ["Required"] });
    expect(messages(z.object({}).strict(), { x: 1 })).toEqual({ root: ["Unrecognized key(s) in object: 'x'"] });
  });

  it("a schema's own message always wins", () => {
    expect(messages(z.object({ p: z.string().min(8, "Password must be at least 8 characters") }), { p: "x" })).toEqual({ p: ["Password must be at least 8 characters"] });
    const refined = z.object({ a: z.number(), b: z.number() }).refine((v) => v.b > v.a, { message: "endDate must be after startDate", path: ["b"] });
    expect(messages(refined, { a: 2, b: 1 })).toEqual({ b: ["endDate must be after startDate"] });
    const required = z.object({ p: z.string({ error: (iss) => (iss.input === undefined ? "Password is required" : undefined) }) });
    expect(messages(required, {})).toEqual({ p: ["Password is required"] });
    expect(messages(required, { p: 1 })).toEqual({ p: ["Expected string, received number"] });
  });

  it("unknown issue codes fall back to Zod's own text", () => {
    expect(legacyZodMessage({ code: "something_new" })).toBeUndefined();
  });
});

describe("partialUpdate (update schemas never invent values)", () => {
  it("keeps absent keys absent instead of filling defaults", () => {
    const create = z.object({ title: z.string().min(2), priority: z.enum(["LOW", "HIGH"]).default("LOW"), tags: z.array(z.string()).default([]) }).strict();
    expect(create.partial().parse({ title: "Hi" })).toEqual({ title: "Hi", priority: "LOW", tags: [] }); // the Zod 4 trap
    const update = partialUpdate(create);
    expect(update.parse({ title: "Hi" })).toEqual({ title: "Hi" });
    expect(update.parse({ priority: "HIGH" })).toEqual({ priority: "HIGH" });
    expect(update.safeParse({ title: "x" }).success).toBe(false); // field rules still apply
    expect(update.safeParse({ other: 1 }).success).toBe(false); // object config (strict) kept
  });

  it("is used by the module update schemas that had defaults", () => {
    expect(updateAnnouncementSchema.parse({ title: "New title" })).toEqual({ title: "New title" });
    expect(updatePlanSchema.safeParse({}).success).toBe(false); // "Nothing to update" still fires
    expect(updatePlanSchema.parse({ sortOrder: 2 })).toEqual({ sortOrder: 2 });
  });
});

describe("validate middleware with Zod 4", () => {
  const app = express();
  app.use(express.json());
  app.post("/body", validate(z.object({ name: z.string().trim().min(2), count: z.coerce.number().default(1) })), (req, res) => res.json(req.body));
  app.get("/query", validateQuery(z.object({ page: z.coerce.number().int().min(1).default(1), q: z.string().optional() })), (req, res) => res.json(req.query));
  app.post(
    "/wrapped/:id",
    validate(z.object({ params: z.object({ id: z.string().uuid() }), body: z.object({ ok: z.boolean() }) })),
    (req, res) => res.json({ id: req.params.id, body: req.body })
  );
  app.post("/prefault", validate(z.object({ source: z.enum(["FEED", "DETAIL"]).default("FEED") }).prefault({})), (req, res) => res.json(req.body));
  app.use(errorHandler);

  it("parses, applies defaults and strips unknown keys", async () => {
    const res = await request(app).post("/body").send({ name: "  Ali  ", extra: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: "Ali", count: 1 });
    const q = await request(app).get("/query?page=3&q=x");
    expect(q.body).toEqual({ page: 3, q: "x" });
  });

  it("returns 400 with details { field: [messages] }", async () => {
    const res = await request(app).post("/body").send({ name: "A" });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: "Validation failed", error: { code: "VALIDATION_ERROR", details: { name: ["String must contain at least 2 character(s)"] } } });
    const q = await request(app).get("/query?page=0");
    expect(q.status).toBe(400);
    expect(q.body.error).toMatchObject({ code: "INVALID_QUERY", details: { page: ["Number must be greater than or equal to 1"] } });
  });

  it("supports schemas wrapping { params, body }", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const ok = await request(app).post(`/wrapped/${id}`).send({ ok: true });
    expect(ok.body).toEqual({ id, body: { ok: true } });
    const bad = await request(app).post("/wrapped/nope").send({});
    expect(bad.status).toBe(400);
    expect(bad.body.error.details).toEqual({ "params.id": ["Invalid uuid"], "body.ok": ["Required"] });
  });

  it("prefault({}) fills inner defaults for an empty body (Zod 3 .default({}) behaviour)", async () => {
    const res = await request(app).post("/prefault").send();
    expect(res.body).toEqual({ source: "FEED" });
  });
});

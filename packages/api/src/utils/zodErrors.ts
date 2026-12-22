// ─────────────────────────────────────────────
// Zod error messages — Zod 4 changed every default message ("Required" became
// "Invalid input: expected string, received undefined", and so on). The web and mobile
// clients translate the API's plain English messages into friendly English/Urdu text
// (apps/web/src/lib/i18n/validation.ts), so the API keeps the short, stable wording here.
// Messages a schema sets itself ({ message } / { error }) always win over this map.
// ─────────────────────────────────────────────

import { z } from "zod";

function receivedType(input: unknown): string {
  if (input === undefined) return "undefined";
  if (input === null) return "null";
  if (Array.isArray(input)) return "array";
  if (input instanceof Date) return "date";
  if (typeof input === "number") {
    if (Number.isNaN(input)) return "nan";
    if (!Number.isFinite(input)) return "infinity";
    return Number.isInteger(input) ? "number" : "float";
  }
  return typeof input;
}

function quote(v: unknown): string {
  return typeof v === "string" ? `'${v}'` : String(v);
}

function sizeMessage(iss: any, small: boolean): string | undefined {
  const bound = small ? iss.minimum : iss.maximum;
  const exact = iss.exact === true;
  const inclusive = iss.inclusive !== false;
  const value = typeof bound === "bigint" ? bound.toString() : bound;
  switch (iss.origin) {
    case "string":
      if (exact) return `String must contain exactly ${value} character(s)`;
      return small
        ? `String must contain ${inclusive ? "at least" : "over"} ${value} character(s)`
        : `String must contain ${inclusive ? "at most" : "under"} ${value} character(s)`;
    case "array":
    case "set":
      if (exact) return `Array must contain exactly ${value} element(s)`;
      return small
        ? `Array must contain ${inclusive ? "at least" : "more than"} ${value} element(s)`
        : `Array must contain ${inclusive ? "at most" : "fewer than"} ${value} element(s)`;
    case "number":
    case "int":
    case "bigint":
      if (exact) return `Number must be exactly ${value}`;
      return small
        ? `Number must be greater than ${inclusive ? "or equal to " : ""}${value}`
        : `Number must be less than ${inclusive ? "or equal to " : ""}${value}`;
    case "date": {
      const d = new Date(Number(value)).toISOString();
      return small ? `Date must be greater than ${inclusive ? "or equal to " : ""}${d}` : `Date must be smaller than ${inclusive ? "or equal to " : ""}${d}`;
    }
    case "file":
      return small ? `File must be at least ${value} bytes` : `File must be at most ${value} bytes`;
    default:
      return undefined;
  }
}

const FORMAT_MESSAGES: Record<string, string> = {
  email: "Invalid email",
  url: "Invalid url",
  uuid: "Invalid uuid",
  guid: "Invalid uuid",
  cuid: "Invalid cuid",
  cuid2: "Invalid cuid2",
  ulid: "Invalid ulid",
  datetime: "Invalid datetime",
  date: "Invalid date",
  time: "Invalid time",
  regex: "Invalid",
  emoji: "Invalid emoji",
  e164: "Invalid phone number",
};

/** Error map that reproduces Zod 3's short default messages. */
export function legacyZodMessage(iss: any): string | undefined {
  switch (iss.code) {
    case "invalid_type": {
      if (iss.input === undefined) return "Required";
      if (iss.expected === "date" && iss.input instanceof Date) return "Invalid date";
      const expected = iss.expected === "int" ? "integer" : iss.expected;
      return `Expected ${expected}, received ${receivedType(iss.input)}`;
    }
    case "invalid_value": {
      const values: unknown[] = iss.values ?? [];
      if (values.length === 1) return `Invalid literal value, expected ${JSON.stringify(values[0])}`;
      return `Invalid enum value. Expected ${values.map(quote).join(" | ")}, received ${quote(iss.input)}`;
    }
    case "too_small":
      return sizeMessage(iss, true);
    case "too_big":
      return sizeMessage(iss, false);
    case "invalid_format":
      if (iss.format === "starts_with") return `Invalid input: must start with "${iss.prefix}"`;
      if (iss.format === "ends_with") return `Invalid input: must end with "${iss.suffix}"`;
      if (iss.format === "includes") return `Invalid input: must include "${iss.includes}"`;
      return FORMAT_MESSAGES[iss.format] ?? `Invalid ${iss.format}`;
    case "not_multiple_of":
      return `Number must be a multiple of ${iss.divisor}`;
    case "unrecognized_keys":
      return `Unrecognized key(s) in object: ${(iss.keys ?? []).map((k: string) => `'${k}'`).join(", ")}`;
    case "invalid_union":
    case "invalid_key":
    case "invalid_element":
    case "custom":
      return "Invalid input";
    default:
      return undefined;
  }
}

let installed = false;

/** Install the message map once per process (Zod's config is global). */
export function installZodErrorMessages(): void {
  if (installed) return;
  installed = true;
  z.config({ customError: (iss) => legacyZodMessage(iss) });
}

installZodErrorMessages();

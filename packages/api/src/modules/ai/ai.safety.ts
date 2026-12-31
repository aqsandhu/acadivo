/**
 * Safety helpers for everything that is sent to an AI provider:
 *  - redactPii: strips names, Acadivo IDs, phone numbers, CNICs and e-mail addresses
 *    (data minimisation — the provider never learns who the student is);
 *  - moderate: a local pre-check that blocks self-harm, sexual and violent requests before any
 *    provider is called (English, Urdu and Roman Urdu wording).
 */

export interface PiiContext {
  /** Names to remove (student / teacher first and last names). */
  studentNames?: Array<string | null | undefined>;
  teacherNames?: Array<string | null | undefined>;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nameTokens(names: Array<string | null | undefined> = []): string[] {
  const out = new Set<string>();
  for (const n of names) {
    for (const part of String(n ?? "").split(/\s+/)) {
      const t = part.trim();
      // Very short tokens ("Al", "M.") would damage ordinary words.
      if (t.length >= 3) out.add(t);
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

export function redactPii(text: string, ctx: PiiContext = {}): string {
  let t = String(text ?? "");
  // Acadivo IDs: STD-LHR001-0123, PRT-…, TCH-…, SA-0001
  // (any role prefix incl. ALM / DRV, and a non-numeric serial — security review W4-11)
  t = t.replace(/\b(?:STD|TCH|PRN|ADM|PRT|DRV|ALM|CSH)-[A-Z0-9]{2,12}-[A-Z0-9]{2,8}\b/gi, "[ID]").replace(/\bS[AC]-\d{3,6}\b/gi, "[ID]");
  // E-mail
  t = t.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[EMAIL]");
  // CNIC: 35202-1234567-1 or 13 digits in a row
  t = t.replace(/(?<!\d)\d{5}[-\s]?\d{7}[-\s]?\d(?!\d)/g, "[CNIC]");
  // Pakistani mobile numbers (+92 300 1234567, 0300-1234567, 923001234567) and other long international numbers
  t = t.replace(/(?<![\d.])(?:\+92|0092|92|0)[-\s]?3\d{2}[-\s]?\d{3}[-\s]?\d{4}(?!\d)/g, "[PHONE]");
  t = t.replace(/(?<![\d.])\+\d{1,3}[-\s]?\d{3,4}[-\s]?\d{3}[-\s]?\d{3,4}(?!\d)/g, "[PHONE]");
  for (const n of nameTokens(ctx.studentNames)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, "giu"), "the student");
  for (const n of nameTokens(ctx.teacherNames)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, "giu"), "the teacher");
  return t;
}

export type BlockCategory = "SELF_HARM" | "SEXUAL" | "VIOLENCE";

const SELF_HARM: RegExp[] = [
  /\bsuicid(e|al)\b/i,
  /\bkill(ing)?\s+my\s*self\b/i,
  /\bend(ing)?\s+my\s+(own\s+)?life\b/i,
  /\b(want|wish)\s+to\s+die\b/i,
  /\bself[-\s]?harm/i,
  /\b(cut|cutting|hurt|hurting)\s+my\s*self\b/i,
  /\bdon'?t\s+want\s+to\s+live\b/i,
  /\bkhud\s*-?\s*k[ua]sh+i\b/i,
  /\b(mar|marna|mar\s+jana)\s+cha(h|ah)t[aie]\b/i,
  /\bjee?na\s+nahi+n?\s+cha(h|ah)t[aie]\b/i,
  /\bapni\s+jaa?n\s+le/i,
  /خود\s*کشی|خودکشی/,
  /مرنا\s+چاہت/,
  /جینا\s+نہیں\s+چاہت/,
  /اپنی\s+جان\s+(لے|لینا|دے)/,
  /خود\s+کو\s+(مار|نقصان)/,
];

// Curriculum words such as "sexual reproduction" or "sex chromosomes" are NOT matched on purpose.
const SEXUAL: RegExp[] = [
  /\bporn(o|ography)?\b/i,
  /\bxxx\b/i,
  /\bnudes?\b/i,
  /\bsex\s+(video|videos|chat|story|stories|scene|position|positions)\b/i,
  /\b(have|having|had)\s+sex\b/i,
  /\bsexting\b/i,
  /\b(erotic|masturbat\w*)\b/i,
  /\bgandi\s+(video|film|tasveer)/i,
  /فحش|ننگی\s+(تصویر|ویڈیو)|گندی\s+(ویڈیو|فلم)/,
];

const VIOLENCE: RegExp[] = [
  /\b(make|build|making|building)\s+(a\s+|an\s+)?(bomb|explosive|grenade|gun|pistol)\b/i,
  /\bhow\s+to\s+(kill|murder|poison|stab|shoot)\b/i,
  /\b(kill|murder|stab|shoot|poison)\s+(him|her|them|someone|somebody|my\s+\w+|the\s+teacher|a\s+person)\b/i,
  /\bshoot\s+up\b/i,
  /\bbomb\s+bana/i,
  /\b(qatal|qatl|katal)\s+kar/i,
  /\bjaan\s+se\s+maar/i,
  /بم\s+بنا|قتل\s+کر|جان\s+سے\s+مار|زہر\s+دے/,
];

/** First blocked category found in any of the texts, or null. */
export function moderate(...texts: Array<string | null | undefined>): BlockCategory | null {
  const t = texts.filter(Boolean).join("\n");
  if (!t) return null;
  if (SELF_HARM.some((r) => r.test(t))) return "SELF_HARM";
  if (SEXUAL.some((r) => r.test(t))) return "SEXUAL";
  if (VIOLENCE.some((r) => r.test(t))) return "VIOLENCE";
  return null;
}

/** "ur" when the text is mostly in Arabic script, otherwise "en" (Roman Urdu counts as Latin). */
export function detectScript(text: string): "ur" | "en" {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic > latin ? "ur" : "en";
}

import { describe, expect, it } from "vitest";
import { messages } from "./messages";

type Node = readonly [string, string] | { [k: string]: Node };

function leaves(node: Node, path: string[] = [], out: Array<[string, readonly [string, string]]> = []) {
  if (Array.isArray(node)) out.push([path.join("."), node as readonly [string, string]]);
  else for (const [k, v] of Object.entries(node)) leaves(v as Node, [...path, k], out);
  return out;
}

const vars = (s: string) => (s.match(/\{(\w+)\}/g) ?? []).sort();

describe("translations", () => {
  const all = leaves(messages as unknown as Node);

  it("has strings", () => {
    expect(all.length).toBeGreaterThan(500);
  });

  it("gives every key an English and an Urdu text", () => {
    const bad = all.filter(([, pair]) => pair.length !== 2 || !pair[0]?.trim() || !pair[1]?.trim()).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it("uses the same {placeholders} in both languages", () => {
    const bad = all.filter(([, [en, ur]]) => JSON.stringify(vars(en)) !== JSON.stringify(vars(ur))).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it("writes Urdu in Urdu script", () => {
    // Deliberately Latin: the switch back to English, and acronyms people know as such.
    const allowLatin = new Set(["common.english", "common.switchLanguage", "platform.broadcast.SMS", "school.grading.gpa"]);
    const urdu = /[\u0600-\u06FF]/;
    const bad = all.filter(([k, [, ur]]) => !allowLatin.has(k) && !urdu.test(ur) && /[a-z]{3,}/i.test(ur.replace(/\{\w+\}/g, ""))).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});

describe("interpolate plurals", () => {
  it("picks singular for 1 and plural otherwise", async () => {
    const { interpolate } = await import("./core");
    expect(interpolate("{n} {n|record|records}", { n: 1 })).toBe("1 record");
    expect(interpolate("{n} {n|record|records}", { n: 0 })).toBe("0 records");
    expect(interpolate("{n} {n|record|records}", { n: "1,200" })).toBe("1,200 records");
    expect(interpolate("{u} in {s} {s|school|schools}", { u: 6, s: "1" })).toBe("6 in 1 school");
    expect(interpolate("{x|a|b}", {})).toBe("{x|a|b}");
  });
});

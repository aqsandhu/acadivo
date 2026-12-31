/**
 * Short code for a subject, made from its name so nobody has to invent one:
 * "Mathematics" → "MATH", "Pakistan Studies" → "PS", "General Science" → "GS", "اردو" → "اردو".
 * One word gives its first four letters, several words their initials (at most six).
 */
export function subjectCode(name: string): string {
  const words = name
    .trim()
    .split(/[\s\-/&.,()]+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  const code = words.length === 1 ? Array.from(words[0]!).slice(0, 4).join("") : words.map((w) => Array.from(w)[0]).join("").slice(0, 6);
  return code.toLocaleUpperCase("en");
}

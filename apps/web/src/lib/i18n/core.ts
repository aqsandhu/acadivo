/**
 * Translation core. Every string is written once as [English, Urdu] so a
 * translation can never go missing; keys are type-checked at compile time.
 */
export type Pair = readonly [en: string, ur: string];
export type Tree = { readonly [k: string]: Pair | Tree };

export type Locale = "en" | "ur";
export const LOCALES: readonly Locale[] = ["en", "ur"];

type Join<K, P> = K extends string ? (P extends string ? `${K}.${P}` : never) : never;
export type KeysOf<T> = {
  [K in keyof T & string]: T[K] extends Pair ? K : T[K] extends Tree ? Join<K, KeysOf<T[K]>> : never;
}[keyof T & string];

export function lookup(tree: Tree, key: string): Pair | undefined {
  let cur: Pair | Tree | undefined = tree;
  for (const part of key.split(".")) {
    if (!cur || Array.isArray(cur)) return undefined;
    cur = (cur as Tree)[part];
  }
  return Array.isArray(cur) ? (cur as Pair) : undefined;
}

/**
 * "{n}" inserts a value; "{n|record|records}" picks the singular when n is 1, else the plural
 * (n may be a formatted number such as "1,200").
 */
export function interpolate(s: string, vars?: Record<string, string | number>): string {
  if (!vars) return s;
  return s
    .replace(/\{(\w+)\|([^|{}]*)\|([^{}]*)\}/g, (m, k: string, one: string, other: string) => {
      if (vars[k] === undefined) return m;
      const n = Number(String(vars[k]).replace(/[^\d.-]/g, ""));
      return n === 1 ? one : other;
    })
    .replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
}

/**
 * One colour per area of school life, the same on the website and in the mobile app
 * (docs/DESIGN_SYSTEM.md). A parent who reads little still finds "fees" by its colour.
 */
export type Area = "pine" | "leaf" | "sky" | "violet" | "marigold" | "teal" | "indigo" | "coral" | "rose" | "clay" | "slate";

/** Full class names, so Tailwind keeps them. */
export const AREA: Record<Area, { solid: string; soft: string; text: string; bar: string; ring: string; wash: string }> = {
  pine: { solid: "bg-area-pine", soft: "bg-area-pine/[.12] dark:bg-area-pine/[.16]", text: "text-area-pine", bar: "bg-area-pine", ring: "border-area-pine/35", wash: "bg-area-pine/[.06]" },
  leaf: { solid: "bg-area-leaf", soft: "bg-area-leaf/[.12] dark:bg-area-leaf/[.16]", text: "text-area-leaf", bar: "bg-area-leaf", ring: "border-area-leaf/35", wash: "bg-area-leaf/[.06]" },
  sky: { solid: "bg-area-sky", soft: "bg-area-sky/[.12] dark:bg-area-sky/[.16]", text: "text-area-sky", bar: "bg-area-sky", ring: "border-area-sky/35", wash: "bg-area-sky/[.06]" },
  violet: { solid: "bg-area-violet", soft: "bg-area-violet/[.12] dark:bg-area-violet/[.16]", text: "text-area-violet", bar: "bg-area-violet", ring: "border-area-violet/35", wash: "bg-area-violet/[.06]" },
  marigold: { solid: "bg-area-marigold", soft: "bg-area-marigold/[.14] dark:bg-area-marigold/[.16]", text: "text-area-marigold", bar: "bg-area-marigold", ring: "border-area-marigold/35", wash: "bg-area-marigold/[.07]" },
  teal: { solid: "bg-area-teal", soft: "bg-area-teal/[.12] dark:bg-area-teal/[.16]", text: "text-area-teal", bar: "bg-area-teal", ring: "border-area-teal/35", wash: "bg-area-teal/[.06]" },
  indigo: { solid: "bg-area-indigo", soft: "bg-area-indigo/[.12] dark:bg-area-indigo/[.16]", text: "text-area-indigo", bar: "bg-area-indigo", ring: "border-area-indigo/35", wash: "bg-area-indigo/[.06]" },
  coral: { solid: "bg-area-coral", soft: "bg-area-coral/[.12] dark:bg-area-coral/[.16]", text: "text-area-coral", bar: "bg-area-coral", ring: "border-area-coral/35", wash: "bg-area-coral/[.06]" },
  rose: { solid: "bg-area-rose", soft: "bg-area-rose/[.12] dark:bg-area-rose/[.16]", text: "text-area-rose", bar: "bg-area-rose", ring: "border-area-rose/35", wash: "bg-area-rose/[.06]" },
  clay: { solid: "bg-area-clay", soft: "bg-area-clay/[.12] dark:bg-area-clay/[.16]", text: "text-area-clay", bar: "bg-area-clay", ring: "border-area-clay/35", wash: "bg-area-clay/[.06]" },
  slate: { solid: "bg-area-slate", soft: "bg-area-slate/[.12] dark:bg-area-slate/[.16]", text: "text-area-slate", bar: "bg-area-slate", ring: "border-area-slate/35", wash: "bg-area-slate/[.06]" },
};

/** CSS colour of an area, for SVG charts. */
export const areaColor = (a: Area) => `hsl(var(--area-${a}))`;

const BY_SEGMENT: Record<string, Area> = {
  attendance: "leaf",
  homework: "sky",
  subjects: "sky",
  marks: "violet",
  exams: "violet",
  results: "violet",
  grading: "violet",
  reports: "violet",
  ai: "violet",
  "student-ai": "violet",
  fees: "marigold",
  billing: "marigold",
  payments: "marigold",
  subscriptions: "marigold",
  transport: "marigold",
  driver: "marigold",
  messages: "teal",
  "live-classes": "teal",
  timetable: "indigo",
  meetings: "indigo",
  analytics: "indigo",
  "teacher-activity": "indigo",
  alumni: "indigo",
  directory: "slate",
  jobs: "clay",
  mentorship: "coral",
  questions: "coral",
  send: "coral",
  broadcast: "coral",
  notices: "rose",
  notifications: "rose",
  offers: "rose",
  ads: "rose",
  library: "clay",
  canteen: "clay",
  students: "slate",
  teachers: "slate",
  parents: "slate",
  users: "slate",
  team: "slate",
  settings: "slate",
  audit: "slate",
  profile: "slate",
  classes: "pine",
  schools: "pine",
};

/** The area a page belongs to, from its address ("/parent/fees" → marigold). */
export function areaFor(path: string | null | undefined): Area {
  const parts = (path ?? "").split("?")[0]!.split("/").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const a = BY_SEGMENT[parts[i]!];
    if (a) return a;
  }
  return "pine";
}

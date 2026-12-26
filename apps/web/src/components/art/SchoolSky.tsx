"use client";

import { useEffect, useId, useState } from "react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import { RoleScene, type SkyScene } from "./RoleScene";

export type { SkyScene } from "./RoleScene";
export { sceneForRole } from "./RoleScene";

/**
 * The Acadivo signature: a school under a sky that follows the time of day
 * (docs/DESIGN_SYSTEM.md, "Skyline hero"). Purely decorative.
 *
 * Two layers so it fits any box, from a 200px phone banner to the tall login panel:
 *  - the sky (gradient, sun or moon, stars, clouds, kites, birds) is placed in percentages;
 *  - the ground (far roofs and domes, trees, the school) is one wide drawing anchored to the
 *    bottom end corner; a narrow box simply shows less of the far town.
 * In Urdu (RTL) the whole scene is mirrored, so the school stays on the end side.
 */
export type SkyPhase = "dawn" | "day" | "dusk" | "night";

/** dawn 5–8, day 8–16, dusk 16–19, night otherwise (local time). */
export function phaseForHour(hour: number): SkyPhase {
  if (hour >= 5 && hour < 8) return "dawn";
  if (hour >= 8 && hour < 16) return "day";
  if (hour >= 16 && hour < 19) return "dusk";
  return "night";
}

type Palette = {
  sky: [string, string, string];
  /** sun or moon: x %, y %, disc colour, glow colour */
  orb: [number, number, string, string];
  cloud: string;
  cloudOpacity: number;
  farA: string;
  farAOpacity: number;
  farB: string;
  farBOpacity: number;
  ground: string;
  groundLight: string;
  path: string;
  wall: string;
  wallShade: string;
  trim: string;
  roof: string;
  glass: string;
  lit: string | null;
  door: string;
  fence: string;
  fenceCap: string;
  tree: string;
  treeLight: string;
  trunk: string;
  pole: string;
};

const MARIGOLD = "#F6AE2D";

const PALETTE: Record<SkyPhase, Palette> = {
  dawn: {
    sky: ["#2F5D73", "#C98B79", "#F6C995"],
    orb: [56, 66, "#FFEFCB", "#FFD9A0"],
    cloud: "#FFE3D2",
    cloudOpacity: 0.7,
    farA: "#9A7186",
    farAOpacity: 0.38,
    farB: "#5C5878",
    farBOpacity: 0.62,
    ground: "#2B4756",
    groundLight: "#3A5F68",
    path: "#E7C9AE",
    wall: "#F8E5CF",
    wallShade: "#E2C2AA",
    trim: "#FFF4E6",
    roof: "#35506A",
    glass: "#48607A",
    lit: null,
    door: "#2E4860",
    fence: "#DDBFA6",
    fenceCap: "#BF9D88",
    tree: "#2B5560",
    treeLight: "#41737A",
    trunk: "#3B3F52",
    pole: "#F3E9DC",
  },
  day: {
    sky: ["#0E6B66", "#2C9A8A", "#A5DBBF"],
    orb: [55, 23, "#FFF7DA", "#FFF2B8"],
    cloud: "#FFFFFF",
    cloudOpacity: 0.86,
    farA: "#FFFFFF",
    farAOpacity: 0.3,
    farB: "#12736A",
    farBOpacity: 0.42,
    ground: "#0B4E48",
    groundLight: "#15695C",
    path: "#EADDBF",
    wall: "#FBF3E1",
    wallShade: "#E9DBBD",
    trim: "#FFFFFF",
    roof: "#0C5952",
    glass: "#1E6660",
    lit: null,
    door: "#0B4F4A",
    fence: "#E2D3B1",
    fenceCap: "#C6B48C",
    tree: "#0C5A4C",
    treeLight: "#1F8468",
    trunk: "#274A3E",
    pole: "#F6F1E4",
  },
  dusk: {
    sky: ["#343A6B", "#A05A78", "#F0A565"],
    orb: [57, 64, "#FFDFA6", "#FFB868"],
    cloud: "#FFC2A8",
    cloudOpacity: 0.55,
    farA: "#7C4B78",
    farAOpacity: 0.42,
    farB: "#473768",
    farBOpacity: 0.68,
    ground: "#22254A",
    groundLight: "#33305C",
    path: "#C89C8E",
    wall: "#EBC7A8",
    wallShade: "#C99A8A",
    trim: "#FBE3CB",
    roof: "#2B2D58",
    glass: "#2F2D5E",
    lit: "#FFDD8C",
    door: "#2B2D58",
    fence: "#D3A891",
    fenceCap: "#B28878",
    tree: "#272B52",
    treeLight: "#3B3D6B",
    trunk: "#1E2145",
    pole: "#EAD6C8",
  },
  night: {
    sky: ["#0A1C28", "#123A43", "#1D5751"],
    orb: [58, 21, "#FFF4CF", "#BFE6D8"],
    cloud: "#CFEDE4",
    cloudOpacity: 0.13,
    farA: "#3D8079",
    farAOpacity: 0.3,
    farB: "#0C343B",
    farBOpacity: 0.72,
    ground: "#07222A",
    groundLight: "#0D323A",
    path: "#3E6C69",
    wall: "#4E807C",
    wallShade: "#3A6664",
    trim: "#6C9C96",
    roof: "#0A2A33",
    glass: "#163F49",
    lit: "#FFD98A",
    door: "#0A2A33",
    fence: "#3D6B69",
    fenceCap: "#2D5755",
    tree: "#0A2F36",
    treeLight: "#134750",
    trunk: "#071F26",
    pole: "#9DBDB6",
  },
};

/* ----- ground drawing (viewBox 2800 x 300, ground line at y = 276) ----- */

const W = 2800;
const G = 276;
/** The school's own origin: it occupies x 0–420 of its group. */
const SX = 2292;
/** The role scene stands this far before the school (its own drawing is about 260 wide). */
const SCENE_GAP = 290;

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** A row of far roofs: flat roofs, a few domes, gables and water tanks, as one path. */
function skyline(seed: number, minH: number, maxH: number, gap: number): string {
  const r = rng(seed);
  let x = -10;
  let d = "";
  while (x < W) {
    const w = 28 + Math.round(r() * 44);
    const h = minH + Math.round(r() * (maxH - minH));
    const kind = r();
    const y = G - h;
    d += `M${x} ${G}V${y}`;
    if (kind < 0.15) {
      const rr = Math.round(Math.min(w / 2 - 3, 15));
      const cx = Math.round(x + w / 2);
      d += `H${cx - rr}a${rr} ${rr + 2} 0 0 1 ${rr * 2} 0H${x + w}V${G}z`;
      d += `M${cx - 1} ${y - rr - 8}h2v8h-2z`;
    } else if (kind < 0.3) {
      const half = Math.round(w / 2);
      d += `l${half} -${9 + (h % 7)}L${x + w} ${y}V${G}z`;
    } else if (kind < 0.42) {
      d += `H${x + w}V${G}z`;
      const tx = x + 6 + Math.round(r() * (w - 24));
      d += `M${tx} ${y - 5}h12v-9h-12zM${tx + 1} ${y}v-5h2v5zM${tx + 9} ${y}v-5h2v5z`;
    } else if (kind < 0.5) {
      const step = Math.round(w / 3);
      d += `H${x + step}v-9H${x + w}V${G}z`;
    } else {
      d += `H${x + w}V${G}z`;
    }
    x += w + (r() < gap ? 8 + Math.round(r() * 36) : 0);
  }
  return d;
}

/** A mosque far away: dome between two slim minarets. */
function mosque(x: number, s: number): string {
  const p = (n: number) => Math.round(n * s);
  const b = G;
  const minaret = (mx: number) =>
    `M${mx} ${b}V${b - p(104)}h${p(-2)}v${p(-4)}h${p(2)}v${p(-10)}q${p(4)} ${p(-12)} ${p(8)} 0v${p(10)}h${p(2)}v${p(4)}h${p(-2)}V${b}z`;
  return (
    minaret(x) +
    minaret(x + p(118)) +
    `M${x + p(14)} ${b}V${b - p(44)}H${x + p(30)}q${p(-6)} ${p(-34)} ${p(33)} ${p(-50)}q${p(39)} ${p(16)} ${p(33)} ${p(50)}H${x + p(112)}V${b}z`
  );
}

const FAR_A = skyline(7, 34, 86, 0.2) + mosque(1470, 1) + mosque(520, 0.72);
const FAR_B = skyline(23, 18, 52, 0.45);

/** Arch-topped openings of the same size, as one path. */
function arches(xs: number[], top: number, w: number, bottom: number, dx = 0): string {
  const r = w / 2;
  return xs.map((x) => `M${x + dx} ${bottom}V${top + r}a${r} ${r} 0 0 1 ${w} 0V${bottom}z`).join("");
}

const WING_L = [44, 66, 88, 110, 132];
const WING_R = [276, 298, 320, 342, 364];
const UPPER = arches([...WING_L, ...WING_R], 199, 12, 223);
const ARCADE = arches([...WING_L, ...WING_R], 238, 16, G, -2);
const CENTRE = arches([183, 204, 225], 168, 12, 192);
/** Windows with the lamp on at dusk and night. */
const LIT = arches([66, 110, 132, 298, 342], 199, 12, 223) + arches([204], 168, 12, 192);
const LIT_ARCADE = arches([88, 320], 238, 16, G, -2);

const POSTS = [-196, -150, -104, -58, -12, 34, 80, 126, 286, 332, 378, 424, 470, 516];
const FENCE_POSTS = POSTS.map((x) => `M${x} ${G}v-24h8v24z`).join("");
const FENCE_CAPS = POSTS.map((x) => `M${x - 2} 250h12v3h-12z`).join("");

function Tree({ x, s = 1, p, slim }: { x: number; s?: number; p: Palette; slim?: boolean }) {
  return (
    <g transform={`translate(${x} ${G}) scale(${s})`}>
      {slim ? (
        <>
          <rect x={-2} y={-12} width={4} height={12} fill={p.trunk} />
          <path d="M0 -92C11 -66 13 -34 9 -10H-9C-13 -34 -11 -66 0 -92z" fill={p.tree} />
          <path d="M0 -92C-9 -68 -12 -36 -9 -10H-3C-7 -40 -5 -68 0 -92z" fill={p.treeLight} opacity={0.75} />
        </>
      ) : (
        <>
          <path d="M-4 0L-3 -34H3L4 0zM0 -30L-14 -44M0 -26L13 -42" fill={p.trunk} stroke={p.trunk} strokeWidth={3} strokeLinecap="round" />
          <circle cx={-17} cy={-50} r={20} fill={p.tree} />
          <circle cx={17} cy={-48} r={21} fill={p.tree} />
          <circle cx={0} cy={-68} r={25} fill={p.tree} />
          <circle cx={-9} cy={-73} r={15} fill={p.treeLight} opacity={0.8} />
          <circle cx={-23} cy={-54} r={10} fill={p.treeLight} opacity={0.6} />
          <circle cx={12} cy={-55} r={9} fill={p.treeLight} opacity={0.45} />
        </>
      )}
    </g>
  );
}

function School({ p }: { p: Palette }) {
  const lit = p.lit;
  return (
    <g transform={`translate(${SX} 0)`}>
      {/* clock tower */}
      <rect x={189} y={96} width={42} height={64} fill={p.wall} />
      <rect x={220} y={96} width={11} height={64} fill={p.wallShade} />
      <path d="M184 91h52v7h-52zM190 91Q190 68 210 61Q230 68 230 91z" fill={p.roof} />
      <path d="M210 62V44" stroke={p.roof} strokeWidth={2.4} strokeLinecap="round" />
      <circle cx={210} cy={43} r={3} fill={MARIGOLD} />
      <circle cx={210} cy={121} r={13.5} fill={p.roof} />
      <circle cx={210} cy={121} r={10.5} fill={lit ?? "#FFF9EA"} />
      <path d="M210 121V113.5M210 121L215.5 124" stroke={p.roof} strokeWidth={2} strokeLinecap="round" fill="none" />
      <path d={arches([205], 141, 10, 154)} fill={p.glass} />

      {/* wings */}
      <rect x={30} y={190} width={360} height={G - 190} fill={p.wall} />
      <rect x={376} y={190} width={14} height={G - 190} fill={p.wallShade} />
      <path d="M24 184h136v7H24zM260 184h136v7H260z" fill={p.roof} />
      <path d="M26 184v-9h14v9zM380 184v-9h14v9z" fill={p.wall} />
      <path d="M24 176a9 9 0 0 1 18 0zM378 176a9 9 0 0 1 18 0z" fill={p.roof} />
      <rect x={30} y={229} width={360} height={3} fill={p.wallShade} />
      <path d={UPPER} fill={p.glass} />
      <path d={ARCADE} fill={p.glass} />
      {/* thin sills under the upper windows */}
      <path d={[...WING_L, ...WING_R].map((x) => `M${x - 2} 223h16v2.2h-16z`).join("")} fill={p.trim} opacity={0.9} />

      {/* centre block with the arched doorway */}
      <rect x={160} y={156} width={100} height={G - 156} fill={p.wall} />
      <rect x={246} y={156} width={14} height={G - 156} fill={p.wallShade} />
      <path d="M154 150h112v8H154z" fill={p.roof} />
      <path d="M160 150l50 -17l50 17z" fill={p.wall} />
      <path d="M156 151l54 -19l54 19h-7l-47 -16l-47 16z" fill={p.roof} />
      <path d={CENTRE} fill={p.glass} />
      <path d="M185 276V228a25 25 0 0 1 50 0V276z" fill={p.trim} />
      <path d="M190 276V228a20 20 0 0 1 40 0V276z" fill={p.door} />
      <path d="M193 228a17 17 0 0 1 34 0z" fill={lit ?? MARIGOLD} opacity={lit ? 1 : 0.92} />
      <path d="M210 228V211M210 228L198 216M210 228L222 216M210 232V276" stroke={p.door} strokeWidth={1.6} fill="none" />
      <path d="M178 270h64v6h-64z" fill={p.wallShade} />
      <path d="M172 273.5h76v3h-76z" fill={p.trim} opacity={0.85} />

      {lit && (
        <>
          <path d={LIT} fill={lit} />
          <path d={LIT_ARCADE} fill={lit} opacity={0.55} />
        </>
      )}

      {/* boundary wall with a gate in front of the door */}
      <path d="M-200 262H170V276H-200zM250 262H528V276H250z" fill={p.fence} />
      <path d="M-200 260H170v3H-200zM250 260H528v3H250z" fill={p.fenceCap} />
      <path d={FENCE_POSTS} fill={p.fence} />
      <path d={FENCE_CAPS} fill={p.fenceCap} />
      <path d="M166 276v-34h10v34zM244 276v-34h10v34z" fill={p.fence} />
      <path d="M164 239h14v4h-14zM242 239h14v4h-14z" fill={p.fenceCap} />
      <circle cx={171} cy={235.5} r={4} fill={p.fenceCap} />
      <circle cx={249} cy={235.5} r={4} fill={p.fenceCap} />
      {lit && (
        <>
          <circle cx={171} cy={235.5} r={3} fill={lit} />
          <circle cx={249} cy={235.5} r={3} fill={lit} />
        </>
      )}

      {/* flagpole with a plain marigold pennant */}
      <path d="M6 276V150" stroke={p.pole} strokeWidth={2.6} strokeLinecap="round" />
      <circle cx={6} cy={148} r={2.6} fill={p.pole} />
      <path className="sky-flag" d="M7.5 153Q22 152 40 161Q22 165 7.5 172z" fill={MARIGOLD} />
    </g>
  );
}

function Ground({ p, scene }: { p: Palette; scene?: SkyScene }) {
  return (
    <>
      <path d={FAR_A} fill={p.farA} opacity={p.farAOpacity} />
      <path d={FAR_B} fill={p.farB} opacity={p.farBOpacity} />
      {/* trees of the neighbourhood, between the town and the school */}
      <g opacity={0.9}>
        <Tree x={1180} s={0.62} p={p} />
        <Tree x={1610} s={0.7} p={p} slim />
        <Tree x={1640} s={0.58} p={p} slim />
        <Tree x={1905} s={0.78} p={p} />
        <Tree x={760} s={0.55} p={p} />
        <Tree x={330} s={0.66} p={p} slim />
      </g>
      <path d={`M0 ${G + 2}Q700 ${G - 10} 1400 ${G}T${W} ${G - 2}V300H0z`} fill={p.groundLight} />
      <Tree x={SX - 62} s={1.25} p={p} />
      <Tree x={SX + 468} s={1.12} p={p} />
      <School p={p} />
      <rect x={0} y={G} width={W} height={300 - G} fill={p.ground} />
      <path d={`M${SX + 186} ${G}h48l22 24h-92z`} fill={p.path} opacity={0.9} />
      <Tree x={SX - 118} s={0.8} p={p} slim />
      <Tree x={SX + 418} s={0.86} p={p} slim />
      <g fill={p.treeLight}>
        <ellipse cx={SX + 60} cy={G + 2} rx={22} ry={9} />
        <ellipse cx={SX + 322} cy={G + 2} rx={26} ry={10} />
        <ellipse cx={SX + 496} cy={G + 3} rx={18} ry={8} />
      </g>
      <g fill={p.tree}>
        <ellipse cx={SX + 84} cy={G + 4} rx={16} ry={7} />
        <ellipse cx={SX + 352} cy={G + 4} rx={15} ry={7} />
        <ellipse cx={SX - 20} cy={G + 4} rx={20} ry={8} />
      </g>
      {scene === "driver" && (
        <>
          <rect x={0} y={G + 6} width={W} height={15} fill="#000000" opacity={0.26} />
          <path d={`M0 ${G + 13.5}H${W}`} stroke={p.path} strokeOpacity={0.7} strokeWidth={1.6} strokeDasharray="22 16" />
        </>
      )}
      {/* the role's own picture, beside the school; drawn larger on phones, where the whole scene is small */}
      {scene && (
        <g transform={`translate(${SX - SCENE_GAP} ${G})`} data-scene={scene}>
          <g className="sky-scene">
            <RoleScene scene={scene} p={p} />
          </g>
        </g>
      )}
    </>
  );
}

/* ----- sky details, placed in percentages of the box ----- */

const STARS: [number, number, number][] = [
  [4, 12, 1.1], [9, 34, 0.8], [13, 7, 1.4], [18, 22, 0.9], [23, 41, 0.8], [27, 10, 1.2], [31, 28, 0.8], [36, 6, 1], [40, 19, 1.5],
  [44, 36, 0.8], [48, 9, 1], [52, 27, 0.8], [63, 8, 1.2], [67, 31, 0.9], [71, 15, 0.8], [76, 5, 1.3], [80, 24, 0.8], [85, 11, 1.1],
  [89, 30, 0.8], [93, 6, 1], [97, 19, 1.3], [7, 52, 0.7], [34, 50, 0.7], [58, 47, 0.7], [91, 46, 0.7], [20, 60, 0.6],
];

const CLOUD = "M10 30h58a11 11 0 0 0 1-22a14 14 0 0 0-25-6a17 17 0 0 0-30 8a10 10 0 0 0-4 20z";

function At({ x, y, children }: { x: number; y: number; children: React.ReactNode }) {
  return (
    <svg x={`${x}%`} y={`${y}%`} width={1} height={1} overflow="visible">
      <g className="sky-size">{children}</g>
    </svg>
  );
}

function Kite({ fill, tail, flip }: { fill: string; tail: string; flip?: boolean }) {
  return (
    <g className={cn("sky-sway", flip && "sky-sway-b")}>
      <path d="M0 4Q10 44 44 78" stroke="#FFFFFF" strokeOpacity={0.3} strokeWidth={0.9} fill="none" strokeDasharray="60 4 10 4 6 40" />
      <g transform={flip ? "rotate(20)" : "rotate(-22)"}>
        <path d="M0 26q-10 9 -1 19t-2 20t2 17" stroke={tail} strokeOpacity={0.9} strokeWidth={1.3} fill="none" strokeLinecap="round" />
        <path d="M-6 43l9 3l-8 4zM-7 62l9 3l-8 4zM-4 79l8 2l-7 4z" fill={tail} />
        <path d="M0 -22L15 0L0 26L-15 0z" fill={fill} />
        <path d="M0 -22L15 0L0 26z" fill="#000000" opacity={0.12} />
        <path d="M0 -22V26M-15 0Q0 -7 15 0" stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={0.9} fill="none" />
      </g>
    </g>
  );
}

type Layout = {
  /** sun or moon when high, and when low (dawn, dusk) */
  orb: [number, number];
  orbLow: [number, number];
  clouds: [number, number, number, number][];
  kites: [number, number][];
  birds: [number, number];
  birdsLow: [number, number];
};

/** Where things hang in the sky, in % of the box. The words of each screen stay clear of them. */
const LAYOUT: Record<"wide" | "compact" | "tall", Layout> = {
  // home banner on desktop: words on the start side, sky details from the middle on
  wide: { orb: [55, 23], orbLow: [57, 65], clouds: [[36, 11, 1.25, 1], [70, 30, 0.9, 0.8], [8, 38, 0.7, 0.55], [90, 7, 0.62, 0.7]], kites: [[66, 16], [44, 33]], birds: [71, 13], birdsLow: [30, 30] },
  // phones: the words take the whole width, so everything keeps to the end side
  compact: { orb: [89, 15], orbLow: [52, 90], clouds: [[60, 4, 0.8, 0.75], [96, 36, 0.7, 0.6]], kites: [[93, 44]], birds: [72, 12], birdsLow: [86, 30] },
  // tall login panel: the words sit in the top half, the sky details between them and the school
  tall: { orb: [76, 45], orbLow: [66, 60], clouds: [[66, 5, 1, 0.8], [6, 52, 1.1, 0.9], [78, 30, 0.8, 0.7], [48, 60, 0.7, 0.6]], kites: [[30, 55], [88, 35]], birds: [42, 53], birdsLow: [28, 52] },
};

function Sky({ phase, p, gid, layout }: { phase: SkyPhase; p: Palette; gid: string; layout: Layout }) {
  const night = phase === "night";
  const low = phase === "dawn" || phase === "dusk";
  const [, , disc, glow] = p.orb;
  const [ox, oy] = low ? layout.orbLow : layout.orb;
  const [bx, by] = low ? layout.birdsLow : layout.birds;
  const [k1, k2] = layout.kites;
  return (
    <>
      <defs>
        <radialGradient id={`${gid}g`}>
          <stop offset="0" stopColor={glow} stopOpacity={night ? 0.26 : low ? 0.55 : 0.34} />
          <stop offset="1" stopColor={glow} stopOpacity={0} />
        </radialGradient>
      </defs>

      {(night || phase === "dusk") && (
        <g fill="#FFFFFF" opacity={night ? 1 : 0.5}>
          {STARS.slice(0, night ? STARS.length : 12).map(([x, y, r], i) => (
            <circle key={i} cx={`${x}%`} cy={`${y}%`} r={r} opacity={0.45 + ((i * 37) % 50) / 100} className={i % 4 === 0 ? "sky-twinkle" : undefined} />
          ))}
        </g>
      )}

      {/* sun or moon with its glow */}
      <At x={ox} y={oy}>
        <circle r={low ? 150 : night ? 70 : 96} fill={`url(#${gid}g)`} />
        {night ? (
          <path d="M9 -19A20 20 0 1 0 19 9A16 16 0 0 1 9 -19z" fill={disc} />
        ) : (
          <circle r={low ? 30 : 21} fill={disc} opacity={low ? 0.95 : 0.9} />
        )}
      </At>

      {/* clouds, drifting very slowly */}
      <g fill={p.cloud} opacity={p.cloudOpacity}>
        {layout.clouds.map(([x, y, scale, opacity], i) => (
          <At key={i} x={x} y={y}>
            <g transform={`scale(${scale})`} opacity={opacity}>
              <path className={cn("sky-drift", i % 2 === 1 && "sky-drift-b")} d={CLOUD} />
            </g>
          </At>
        ))}
      </g>

      {/* two paper kites by day, one still up at dusk */}
      {phase === "day" && k1 && (
        <At x={k1[0]} y={k1[1]}>
          <g transform="scale(0.8)">
            <Kite fill="#F4727B" tail="#FFE3A6" flip />
          </g>
        </At>
      )}
      {phase === "day" && k2 && (
        <At x={k2[0]} y={k2[1]}>
          <Kite fill={MARIGOLD} tail="#FFFFFF" />
        </At>
      )}
      {phase === "dusk" && (
        <At x={(k2 ?? k1)![0]} y={(k2 ?? k1)![1]}>
          <g transform="scale(0.85)">
            <Kite fill="#FFD27A" tail="#FFE9C9" />
          </g>
        </At>
      )}

      {!night && (
        <At x={bx} y={by}>
          <path
            className="sky-drift"
            d="M0 0q5-6 10-1q5-5 10 1M26 -12q4-5 8-1q4-4 8 1M-20 -9q3-4 7-1q3-3 7 1M12 14q3-4 7-1q3-3 7 1"
            stroke={low ? "#2B2D58" : "#FFFFFF"}
            strokeOpacity={low ? 0.55 : 0.7}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        </At>
      )}
    </>
  );
}

export function SchoolSky({
  phase: fixed,
  variant = "banner",
  scene,
  className,
}: {
  /** A small drawing for the role whose home this is, beside the school (see RoleScene). */
  scene?: SkyScene;
  /** Fix the phase (tests, previews). Otherwise it follows the local hour, and the dark theme always shows night. */
  phase?: SkyPhase;
  /** banner: wide and low (home screens). panel: tall (login). header: phone header of the public pages. */
  variant?: "banner" | "panel" | "header";
  className?: string;
}) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { resolvedTheme } = useTheme();
  // The hour and the theme are only known in the browser: draw the calm sky first, then the scene.
  const [hourPhase, setHourPhase] = useState<SkyPhase | null>(null);
  useEffect(() => {
    const tick = () => setHourPhase(phaseForHour(new Date().getHours()));
    tick();
    const h = setInterval(tick, 5 * 60_000);
    return () => clearInterval(h);
  }, []);
  const phase: SkyPhase | null = fixed ?? (hourPhase ? (resolvedTheme === "dark" ? "night" : hourPhase) : null);
  const p = PALETTE[phase ?? "day"];

  return (
    <div aria-hidden data-phase={phase ?? undefined} data-testid="school-sky" className={cn("school-sky pointer-events-none absolute inset-0 select-none overflow-hidden rtl:-scale-x-100", className)}>
      <svg className="absolute inset-0 h-full w-full" focusable="false">
        <defs>
          <linearGradient id={`${gid}s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={p.sky[0]} />
            <stop offset="0.55" stopColor={p.sky[1]} />
            <stop offset="1" stopColor={p.sky[2]} />
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gid}s)`} />
        {phase && (
          <g className="sky-in">
            {variant === "panel" ? (
              <Sky phase={phase} p={p} gid={gid} layout={LAYOUT.tall} />
            ) : (
              <>
                <g className="sm:hidden">
                  <Sky phase={phase} p={p} gid={`${gid}c`} layout={LAYOUT.compact} />
                </g>
                <g className="hidden sm:block">
                  <Sky phase={phase} p={p} gid={gid} layout={LAYOUT.wide} />
                </g>
              </>
            )}
          </g>
        )}
      </svg>
      {phase && (
        <svg
          viewBox={`0 0 ${W} 300`}
          preserveAspectRatio="xMaxYMax slice"
          focusable="false"
          className={cn(
            "sky-in absolute inset-x-0 w-full",
            variant === "header" ? "bottom-6" : "bottom-0",
            variant === "banner" && "h-[76px] sm:h-[94%]",
            variant === "header" && "h-[66%] sm:h-[80%]",
            variant === "panel" && "h-[44%] max-h-[460px] min-h-[260px]"
          )}
        >
          <Ground p={p} scene={scene} />
        </svg>
      )}
      {/* the dark theme keeps the night sky, a little dimmer, so it stays restful */}
      <div className="absolute inset-0 hidden bg-[hsl(190_60%_4%/0.28)] dark:block" />
    </div>
  );
}

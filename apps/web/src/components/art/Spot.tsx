import type { ReactNode } from "react";
import { AREA, type Area } from "@/lib/areas";
import { cn } from "@/lib/utils";

/**
 * Small spot illustrations for empty and error screens, drawn from simple shapes in the colour
 * of the page's area (docs/DESIGN_SYSTEM.md). Decorative: the words beside them say everything.
 */
export type SpotName = "books" | "kite" | "plane" | "calendar" | "search" | "done" | "bell" | "oops" | "offline" | "locked";

const PAPER = "hsl(var(--card))";
const GOLD = "hsl(var(--marigold))";

/** The illustration that suits an area when the caller does not choose one. */
export const SPOT_FOR_AREA: Record<Area, SpotName> = {
  pine: "kite",
  leaf: "calendar",
  sky: "books",
  violet: "books",
  marigold: "kite",
  teal: "plane",
  indigo: "calendar",
  coral: "plane",
  rose: "bell",
  clay: "books",
  slate: "kite",
};

const Sparkle = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => (
  <path d={`M${x} ${y - 5 * s}v${10 * s}M${x - 5 * s} ${y}h${10 * s}`} stroke={GOLD} strokeWidth={2.2} strokeLinecap="round" />
);

const Book = ({ x, y, w, fill, opacity }: { x: number; y: number; w: number; fill: string; opacity?: number }) => (
  <>
    <rect x={x} y={y} width={w} height={14} rx={3.5} fill={PAPER} />
    <rect x={x} y={y} width={w} height={14} rx={3.5} fill={fill} opacity={opacity} />
    <rect x={x + 9} y={y + 3.5} width={w - 9} height={7} rx={1.5} fill={PAPER} />
    <path d={`M${x + 16} ${y + 7}h${w - 24}`} stroke="currentColor" strokeOpacity={0.22} strokeWidth={1.2} strokeLinecap="round" />
  </>
);

const ART: Record<SpotName, ReactNode> = {
  books: (
    <>
      <Book x={28} y={64} w={64} fill="currentColor" />
      <Book x={36} y={49} w={52} fill="currentColor" opacity={0.55} />
      <g transform="rotate(-9 60 40)">
        <Book x={34} y={32} w={50} fill={GOLD} />
      </g>
      <path d="M78 49v15l4-3.2l4 3.2V49z" fill={GOLD} />
      <Sparkle x={98} y={26} />
      <circle cx={22} cy={40} r={3} fill="currentColor" opacity={0.3} />
    </>
  ),
  kite: (
    <>
      <path d="M18 62h22a6 6 0 0 0 0-12a8 8 0 0 0-14-3a7 7 0 0 0-10 6.5a4.5 4.5 0 0 0 2 8.5z" fill="currentColor" opacity={0.18} />
      <path d="M56 73q-9 5-4 11t-3 9" stroke="currentColor" strokeWidth={2} strokeLinecap="round" fill="none" />
      <circle cx={51} cy={80} r={2.8} fill={GOLD} />
      <circle cx={50} cy={90} r={2.2} fill={GOLD} />
      <g transform="rotate(14 62 42)">
        <path d="M62 12L84 40L62 74L40 40z" fill="currentColor" />
        <path d="M62 12L84 40L62 74z" fill="#000" opacity={0.14} />
        <path d="M62 12V74M40 40Q62 31 84 40" stroke={PAPER} strokeOpacity={0.7} strokeWidth={1.6} fill="none" />
      </g>
      <Sparkle x={98} y={22} />
      <circle cx={96} cy={64} r={3} fill="currentColor" opacity={0.3} />
    </>
  ),
  plane: (
    <>
      <path d="M12 80q18 9 34-6" stroke="currentColor" strokeOpacity={0.55} strokeWidth={2.2} strokeLinecap="round" strokeDasharray="1 7" fill="none" />
      <path d="M22 46L102 16L54 56z" fill="currentColor" opacity={0.6} />
      <path d="M102 16L72 82L54 56z" fill="currentColor" />
      <path d="M54 56l5 19l8-11z" fill="currentColor" opacity={0.8} />
      <path d="M54 56L102 16" stroke={PAPER} strokeOpacity={0.6} strokeWidth={1.4} />
      <Sparkle x={26} y={24} />
      <circle cx={96} cy={70} r={3} fill={GOLD} />
    </>
  ),
  calendar: (
    <>
      <rect x={29} y={22} width={62} height={60} rx={11} fill={PAPER} stroke="currentColor" strokeWidth={3} />
      <path d="M29 40V33a11 11 0 0 1 11-11h40a11 11 0 0 1 11 11v7z" fill="currentColor" />
      <path d="M45 15v12M75 15v12" stroke="currentColor" strokeWidth={5} strokeLinecap="round" />
      <path d="M45 16v10M75 16v10" stroke={PAPER} strokeWidth={1.6} strokeLinecap="round" />
      <g fill="currentColor" opacity={0.28}>
        {[52, 63, 74].map((y) => [43, 54.5, 66, 77.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={2.8} />))}
      </g>
      <circle cx={66} cy={63} r={7} fill={GOLD} />
      <path d="M62.5 63l2.5 2.6l4.5-5" stroke={PAPER} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Sparkle x={103} y={28} />
    </>
  ),
  search: (
    <>
      <rect x={28} y={16} width={48} height={62} rx={9} fill={PAPER} stroke="currentColor" strokeOpacity={0.4} strokeWidth={2.4} />
      <path d="M38 30h28M38 40h20M38 50h12" stroke="currentColor" strokeOpacity={0.3} strokeWidth={3.2} strokeLinecap="round" />
      <circle cx={70} cy={57} r={16} fill={PAPER} fillOpacity={0.82} stroke="currentColor" strokeWidth={4.5} />
      <path d="M82 69l13 13" stroke="currentColor" strokeWidth={6} strokeLinecap="round" />
      <path d="M62 54a9 9 0 0 1 9-7" stroke={GOLD} strokeWidth={2.6} strokeLinecap="round" fill="none" />
      <Sparkle x={97} y={24} />
    </>
  ),
  done: (
    <>
      <circle cx={60} cy={48} r={27} fill="currentColor" />
      <circle cx={60} cy={48} r={27} fill="none" stroke={PAPER} strokeOpacity={0.25} strokeWidth={6} />
      <path d="M47 48.5l9 9l17-19" stroke={PAPER} strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Sparkle x={98} y={24} />
      <Sparkle x={22} y={66} s={0.7} />
      <circle cx={24} cy={30} r={3} fill="currentColor" opacity={0.3} />
      <circle cx={97} cy={70} r={3.5} fill={GOLD} />
    </>
  ),
  bell: (
    <>
      <path d="M60 14v6" stroke="currentColor" strokeWidth={4} strokeLinecap="round" />
      <path d="M60 19a21 21 0 0 1 21 21v15l7 11H32l7-11V40a21 21 0 0 1 21-21z" fill="currentColor" />
      <path d="M48 42a12 12 0 0 1 9-11" stroke={PAPER} strokeOpacity={0.5} strokeWidth={2.6} strokeLinecap="round" fill="none" />
      <circle cx={60} cy={73} r={6} fill={GOLD} />
      <path d="M22 40q-4 8 0 16M98 40q4 8 0 16" stroke="currentColor" strokeOpacity={0.35} strokeWidth={2.6} strokeLinecap="round" fill="none" />
      <Sparkle x={100} y={22} />
    </>
  ),
  oops: (
    <>
      <path d="M30 70h58a13 13 0 0 0 2-25.8a17 17 0 0 0-31-9a20 20 0 0 0-34 11a12 12 0 0 0 5 23.8z" fill="currentColor" opacity={0.2} />
      <circle cx={60} cy={50} r={19} fill="currentColor" />
      <path d="M60 39v13" stroke={PAPER} strokeWidth={4.5} strokeLinecap="round" />
      <circle cx={60} cy={59.5} r={2.7} fill={PAPER} />
      <path d="M38 80v5M52 82v6M68 82v6M82 80v5" stroke="currentColor" strokeOpacity={0.4} strokeWidth={2.6} strokeLinecap="round" />
    </>
  ),
  offline: (
    <>
      <path d="M30 70h58a13 13 0 0 0 2-25.8a17 17 0 0 0-31-9a20 20 0 0 0-34 11a12 12 0 0 0 5 23.8z" fill="currentColor" opacity={0.2} />
      <path d="M40 48a28 28 0 0 1 40 0M47 56a18 18 0 0 1 26 0" stroke="currentColor" strokeWidth={4.5} strokeLinecap="round" fill="none" />
      <circle cx={60} cy={65} r={4} fill="currentColor" />
      <path d="M38 76L84 30" stroke={PAPER} strokeWidth={8} strokeLinecap="round" />
      <path d="M38 76L84 30" stroke={GOLD} strokeWidth={3.6} strokeLinecap="round" />
    </>
  ),
  locked: (
    <>
      <path d="M46 46V36a14 14 0 0 1 28 0v10" stroke="currentColor" strokeOpacity={0.55} strokeWidth={5} strokeLinecap="round" fill="none" />
      <rect x={36} y={44} width={48} height={38} rx={10} fill="currentColor" />
      <circle cx={60} cy={60} r={5} fill={GOLD} />
      <path d="M60 62v8" stroke={GOLD} strokeWidth={4} strokeLinecap="round" />
      <Sparkle x={99} y={26} />
    </>
  ),
};

const BLOB = "M61 6c27 0 47 13 47 39S90 90 60 90S13 74 13 47S35 6 61 6z";

/**
 * `name` draws one of the illustrations; `children` (an icon) is shown on the same soft shape
 * instead, for callers that pass their own icon.
 */
export function Spot({
  name = "kite",
  area = "pine",
  tone,
  size = 128,
  className,
  children,
}: {
  name?: SpotName;
  area?: Area;
  /** Errors use the app's red instead of an area colour. */
  tone?: "destructive";
  size?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: Math.round(size * 0.8) }}
      className={cn("relative inline-flex shrink-0 items-center justify-center", tone === "destructive" ? "text-destructive" : AREA[area].text, className)}
    >
      <svg viewBox="0 0 120 96" className="absolute inset-0 h-full w-full" focusable="false">
        <path d={BLOB} fill="currentColor" opacity={0.1} />
        {children ? (
          <>
            <Sparkle x={99} y={22} />
            <circle cx={22} cy={66} r={3} fill="currentColor" opacity={0.3} />
            <circle cx={97} cy={72} r={3.5} fill={GOLD} />
            <path d="M24 30q4-5 8 0" stroke="currentColor" strokeOpacity={0.35} strokeWidth={2.4} strokeLinecap="round" fill="none" />
          </>
        ) : (
          ART[name]
        )}
      </svg>
      {children && (
        <span
          style={{ width: size * 0.4, height: size * 0.4, borderRadius: size * 0.13 }}
          className="relative flex items-center justify-center bg-card shadow-soft dark:shadow-none dark:ring-1 dark:ring-border [&>svg]:!h-[52%] [&>svg]:!w-[52%]"
        >
          {children}
        </span>
      )}
    </span>
  );
}

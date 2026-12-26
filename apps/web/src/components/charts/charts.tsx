"use client";
/**
 * Small dependency-free charts (a few KB instead of a chart library), themed with CSS variables
 * so they follow light/dark mode.
 *
 * - Pixel-true: the container is measured, so text is always 12px and never scales with the card.
 * - Colour means something: a series takes the colour of the page's area (lib/areas.ts) in one hue;
 *   paid/present/late/overdue/absent take their state colour through `statusColor()`.
 * - Every chart has a touch-friendly tooltip, a calm empty state and a screen-reader table.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { areaColor, areaFor, type Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { toneFor } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Kept for older callers. New code uses the area colour (default) or `statusColor()`. */
export const CHART_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export interface Datum {
  label: string;
  value: number;
  color?: string;
}

/* ───────────────────────── helpers ───────────────────────── */

/**
 * Top of the axis so that each of `divisions` grid steps is a round number (1, 1.5, 2, 2.5, 3,
 * 4, 5, 6, 8 × 10ⁿ). Whole-number data gets whole-number steps, so tick labels never repeat
 * (a max of 1 used to label its grid 0 · 0 · 1 · 1 · 1).
 */
export function niceMax(v: number, divisions = 4, integer = true) {
  if (!(v > 0)) return integer ? divisions : 1;
  const raw = v / divisions;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  const s = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => n <= x + 1e-9) ?? 10;
  let step = s * p;
  if (integer) step = Math.max(1, Math.ceil(step));
  return step * divisions;
}

/** 20000 → "20k", 1250000 → "1.3M", 950 → "950". */
export function compactNumber(n: number): string {
  const a = Math.abs(n);
  const short = (v: number, unit: string) => `${parseFloat(v.toFixed(Math.abs(v) < 100 ? 1 : 0))}${unit}`;
  if (a >= 1e9) return short(n / 1e9, "B");
  if (a >= 1e6) return short(n / 1e6, "M");
  if (a >= 1e3) return short(n / 1e3, "k");
  return String(parseFloat(n.toFixed(Number.isInteger(n) ? 0 : 1)));
}

/**
 * Short axis label that keeps a Latin unit of the caller's format: "Rs 20,000" → "Rs 20k", "45%" stays.
 * A unit in another script (Urdu "روپے") is left to the chart title and the tooltip: the axis shows "20k".
 */
export function compactLabel(format: (n: number) => string, v: number): string {
  const full = format(v);
  if (Math.abs(v) < 1000) return /^[\x20-\x7E٪]*$/.test(full) ? full : compactNumber(v);
  const m = full.match(/^([^\d-]*)-?[\d.,\s]*\d([^\d]*)$/);
  if (!m) return compactNumber(v);
  const ascii = (s: string) => /^[\x20-\x7E]*$/.test(s);
  return `${ascii(m[1]!) ? m[1] : ""}${compactNumber(v)}${ascii(m[2]!) ? m[2] : ""}`;
}

/**
 * Colour by meaning, the same everywhere: paid/present = green, late/partial/pending = amber,
 * overdue/absent/unpaid = red, leave/excused = blue, anything else = quiet grey.
 */
export function statusColor(status?: string | null): string {
  // Unpaid is not yet overdue: the same red, lighter, so the two stay apart in one chart.
  if ((status ?? "").toUpperCase() === "UNPAID") return "hsl(var(--destructive) / 0.5)";
  switch (toneFor(status)) {
    case "success":
      return "hsl(var(--success))";
    case "warning":
      return "hsl(var(--warning))";
    case "danger":
      return "hsl(var(--destructive))";
    case "info":
      return "hsl(var(--info))";
    default:
      return "hsl(var(--muted-foreground) / 0.45)";
  }
}

/** "2026-11" → "Nov 26" ("نومبر 26"); anything else is returned as it came. */
export function monthLabel(ym: string, locale: string = "en"): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(ym);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return new Intl.DateTimeFormat(locale === "ur" ? "ur-PK-u-nu-latn" : "en-PK", { month: "short", year: "2-digit", timeZone: "UTC" }).format(d);
}

/** `n` steps of one area hue, strong to light: categories without a meaning of their own. */
export function shades(area: Area, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `hsl(var(--area-${area}) / ${n > 1 ? (1 - (0.8 * i) / (n - 1)).toFixed(2) : 1})`);
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Width of the element in CSS pixels (ResizeObserver); `fallback` on the server and in tests. */
export function useWidth<T extends HTMLElement>(fallback = 520) {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** True after the first paint: marks grow in once. */
function useDrawn() {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return drawn;
}

/** The series colour: explicit colour, else the given area, else the area of the current page. */
function useSeriesArea(area?: Area): Area {
  const path = usePathname();
  return area ?? areaFor(path);
}

const allWhole = (data: Datum[]) => data.every((d) => Number.isInteger(d.value));
const hasValues = (data: Datum[]) => data.some((d) => d.value > 0);
/** Rough width of 12px text (tabular digits and Latin letters). */
const textW = (s: string) => s.length * 6.7;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const EASE = "cubic-bezier(.2,.7,.3,1)";

function SrTable({ data, format, caption }: { data: Datum[]; format: (n: number) => string; caption?: string }) {
  return (
    <table className="sr-only">
      {caption && <caption>{caption}</caption>}
      <tbody>
        {data.map((d, i) => (
          <tr key={`${d.label}-${i}`}>
            <th scope="row">{d.label}</th>
            <td>{format(d.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Calm placeholder instead of an empty axis. */
export function ChartEmpty({ height = 160, message, className }: { height?: number; message?: ReactNode; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("flex w-full flex-col items-center justify-center gap-3 text-center", className)} style={{ minHeight: Math.min(height, 180) }}>
      <svg width="96" height="44" viewBox="0 0 96 44" aria-hidden className="text-muted-foreground">
        {[10, 22, 15, 28, 19].map((h, i) => (
          <rect key={i} x={8 + i * 17} y={36 - h} width="10" height={h} rx="4" fill="currentColor" opacity={0.14 + (i % 2) * 0.06} />
        ))}
        <line x1="2" x2="94" y1="38.5" y2="38.5" stroke="currentColor" strokeOpacity="0.25" strokeLinecap="round" />
      </svg>
      <p className="max-w-[22rem] text-sm text-muted-foreground">{message ?? t("data.chartEmpty")}</p>
    </div>
  );
}

/** Tooltip in HTML (so Urdu shapes correctly), kept inside the chart. */
function Tip({ x, y, width, label, value }: { x: number; y: number; width: number; label?: string; value: string }) {
  const half = Math.min(90, width / 2);
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 max-w-[180px] -translate-x-1/2 -translate-y-full rounded-lg bg-foreground px-2.5 py-1.5 text-center text-xs leading-snug text-background shadow-lift"
      style={{ left: clamp(x, half, Math.max(half, width - half)), top: Math.max(34, y - 8) }}
    >
      {label && (
        <span dir="auto" className="block truncate opacity-75">
          {label}
        </span>
      )}
      <span className="block font-semibold ltr-nums">{value}</span>
    </div>
  );
}

/** Pointer + keyboard handling shared by the charts: hover on desktop, tap on touch, arrows when focused. */
function useActive(count: number) {
  const [active, setActive] = useState<number | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!count) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") setActive((a) => (a === null ? 0 : (a + 1) % count));
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") setActive((a) => (a === null ? count - 1 : (a - 1 + count) % count));
    else if (e.key === "Escape") setActive(null);
    else return;
    e.preventDefault();
  };
  return { active, setActive, figureProps: { tabIndex: 0, onKeyDown, onBlur: () => setActive(null), onMouseLeave: () => setActive(null) } };
}

const FIGURE = "relative w-full min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** X-axis labels as HTML under the plot: real fonts, truncation and Urdu shaping for free. */
function XLabels({ items, maxWidth, edgeAlign }: { items: { x: number; label: string; show: boolean }[]; maxWidth: number; edgeAlign?: boolean }) {
  return (
    <div className="relative mt-1 h-6 text-xs text-muted-foreground" aria-hidden>
      {items.map((it, i) =>
        it.show ? (
          <span
            key={i}
            dir="auto"
            title={it.label}
            className={cn("absolute top-0 block truncate whitespace-nowrap text-center leading-6", edgeAlign && i === 0 ? "" : edgeAlign && i === items.length - 1 ? "-translate-x-full" : "-translate-x-1/2")}
            style={{ left: it.x, maxWidth }}
          >
            {it.label}
          </span>
        ) : null
      )}
    </div>
  );
}

function Grid({ ticks, max, padL, padT, innerH, width, whole, format }: { ticks: number[]; max: number; padL: number; padT: number; innerH: number; width: number; whole: boolean; format: (n: number) => string }) {
  return (
    <g>
      {ticks.map((tk) => {
        const y = Math.round(padT + innerH * (1 - tk)) + 0.5;
        return (
          <g key={tk}>
            <line x1={padL} x2={width} y1={y} y2={y} stroke="hsl(var(--border))" strokeDasharray={tk === 0 ? undefined : "2 5"} strokeLinecap="round" />
            <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="12" fill="hsl(var(--muted-foreground))" style={{ fontVariantNumeric: "tabular-nums" }}>
              {compactLabel(format, whole ? Math.round(max * tk) : max * tk)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

const yAxisWidth = (ticks: number[], max: number, whole: boolean, format: (n: number) => string) =>
  Math.ceil(Math.max(18, ...ticks.map((tk) => textW(compactLabel(format, whole ? Math.round(max * tk) : max * tk)))) + 12);

/* ───────────────────────── bars ───────────────────────── */

export interface BarChartProps {
  data: Datum[];
  height?: number;
  format?: (n: number) => string;
  className?: string;
  label?: string;
  max?: number;
  /** One colour for every bar. Default: the colour of the page's area. A datum's own `color` wins. */
  color?: string;
  area?: Area;
  /** Force rows (true) or columns (false). Default: rows when the labels would not fit under the bars. */
  horizontal?: boolean;
}

export function BarChart({ data, height = 220, format = (n) => String(n), className, label, max: maxProp, color, area, horizontal }: BarChartProps) {
  const uid = useId().replace(/:/g, "");
  const [ref, width] = useWidth<HTMLElement>();
  const drawn = useDrawn();
  const a = useSeriesArea(area);
  const base = color ?? areaColor(a);
  const { active, setActive, figureProps } = useActive(data.length);

  if (!data.length || !hasValues(data)) {
    return (
      <figure className={cn("w-full", className)} aria-label={label}>
        <ChartEmpty height={height} />
        <SrTable data={data} format={format} caption={label} />
      </figure>
    );
  }

  const whole = allWhole(data);
  const max = maxProp ?? niceMax(Math.max(0, ...data.map((d) => d.value)), 4, whole);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const padL = yAxisWidth(ticks, max, whole, format);
  const innerW = Math.max(40, width - padL - 4);
  const slot = innerW / data.length;
  const longest = Math.min(72, Math.max(...data.map((d) => textW(d.label))));
  // Two or three bars across a wide card look empty: so few values are a short list of labelled figures with a mini bar each.
  const few = data.length < 4;
  const rows = horizontal ?? (few || (data.length > 4 && slot < Math.max(40, Math.min(longest + 10, 64))));

  if (rows) {
    return (
      <figure ref={ref} className={cn("w-full", few && horizontal === undefined && "max-w-[560px]", className)} aria-label={label} data-chart={few ? "few" : "rows"}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 text-sm" aria-hidden>
          {data.map((d, i) => (
            <div key={`${d.label}-${i}`} className="contents">
              <span dir="auto" title={d.label} className="max-w-[9.5rem] truncate text-muted-foreground">
                {d.label}
              </span>
              <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full motion-reduce:!transition-none"
                  style={{
                    width: drawn ? `${max ? clamp((d.value / max) * 100, d.value > 0 ? 2 : 0, 100) : 0}%` : 0,
                    background: `linear-gradient(to left, ${d.color ?? base}, color-mix(in srgb, ${d.color ?? base} 68%, transparent))`,
                    transition: `width 520ms ${EASE} ${Math.min(i, 10) * 30}ms`,
                  }}
                />
              </span>
              <span className="text-end font-semibold ltr-nums">{format(d.value)}</span>
            </div>
          ))}
        </div>
        <SrTable data={data} format={format} caption={label} />
      </figure>
    );
  }

  const H = height;
  const padT = 22;
  const innerH = H - padT - 8;
  const bw = Math.min(slot * 0.62, 52); // one or two bars should not become slabs
  const valueLabel = (v: number) => {
    const withUnit = compactLabel(format, v);
    if (textW(withUnit) <= slot - 4) return withUnit;
    const bare = compactNumber(v);
    return textW(bare) <= slot - 2 ? bare : "";
  };
  const act = active !== null ? data[active] : undefined;
  return (
    <figure ref={ref} className={cn(FIGURE, className)} aria-label={label} dir="ltr" {...figureProps}>
      <div className="relative w-full" style={{ height: H }}>
      <svg viewBox={`0 0 ${width} ${H}`} preserveAspectRatio="xMinYMin meet" className="absolute inset-0 h-full w-full" role="img" aria-label={label}>
        <defs>
          {data.map((d, i) => (
            <linearGradient key={i} id={`b${uid}${i}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={d.color ?? base} />
              <stop offset="100%" stopColor={d.color ?? base} stopOpacity="0.6" />
            </linearGradient>
          ))}
        </defs>
        <Grid ticks={ticks} max={max} padL={padL} padT={padT} innerH={innerH} width={width} whole={whole} format={format} />
        {data.map((d, i) => {
          const h = max ? Math.max((d.value / max) * innerH, d.value > 0 ? 3 : 0) : 0;
          const x = padL + i * slot + (slot - bw) / 2;
          const y = padT + innerH - h;
          const r = Math.min(7, bw / 2, h);
          const text = valueLabel(d.value);
          return (
            <g key={`${d.label}-${i}`} onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)} onClick={() => setActive(active === i ? null : i)}>
              <rect x={padL + i * slot} y={0} width={slot} height={H} fill="transparent" />
              {active === i && <rect x={padL + i * slot + 2} y={padT - 6} width={slot - 4} height={innerH + 6} rx="8" fill="hsl(var(--muted))" opacity="0.6" />}
              {h > 0 && (
                <path
                  d={`M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${y + h} Z`}
                  fill={`url(#b${uid}${i})`}
                  className="motion-reduce:!transition-none"
                  style={{ transformBox: "fill-box", transformOrigin: "bottom", transform: drawn ? "none" : "scaleY(0.02)", transition: `transform 520ms ${EASE} ${Math.min(i, 10) * 30}ms` } as CSSProperties}
                />
              )}
              {text && (
                <text x={x + bw / 2} y={y - 6} textAnchor="middle" fontSize="12" fontWeight="600" fill="hsl(var(--foreground))" style={{ fontVariantNumeric: "tabular-nums", opacity: drawn ? 1 : 0, transition: "opacity 300ms 350ms" }}>
                  {text}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      </div>
      <XLabels items={data.map((d, i) => ({ x: padL + (i + 0.5) * slot, label: d.label, show: true }))} maxWidth={Math.max(24, slot - 6)} />
      {act && active !== null && <Tip x={padL + (active + 0.5) * slot} y={padT + innerH - (max ? (act.value / max) * innerH : 0) - 14} width={width} label={act.label} value={format(act.value)} />}
      <SrTable data={data} format={format} caption={label} />
    </figure>
  );
}

/* ───────────────────────── area line ───────────────────────── */

/** Smooth line through the points that never overshoots them (monotone cubic). */
export function smoothPath(p: ReadonlyArray<readonly [number, number]>): string {
  const n = p.length;
  if (!n) return "";
  if (n === 1) return `M${p[0]![0].toFixed(1)},${p[0]![1].toFixed(1)}`;
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) m.push((p[i + 1]![1] - p[i]![1]) / (p[i + 1]![0] - p[i]![0] || 1));
  const tan: number[] = [m[0]!];
  for (let i = 1; i < n - 1; i++) tan.push(m[i - 1]! * m[i]! <= 0 ? 0 : (2 * m[i - 1]! * m[i]!) / (m[i - 1]! + m[i]!));
  tan.push(m[n - 2]!);
  let d = `M${p[0]![0].toFixed(1)},${p[0]![1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (p[i + 1]![0] - p[i]![0]) / 3;
    d += ` C${(p[i]![0] + dx).toFixed(1)},${(p[i]![1] + tan[i]! * dx).toFixed(1)} ${(p[i + 1]![0] - dx).toFixed(1)},${(p[i + 1]![1] - tan[i + 1]! * dx).toFixed(1)} ${p[i + 1]![0].toFixed(1)},${p[i + 1]![1].toFixed(1)}`;
  }
  return d;
}

export interface AreaChartProps {
  data: Datum[];
  height?: number;
  format?: (n: number) => string;
  /** Default: the colour of the page's area. */
  color?: string;
  area?: Area;
  className?: string;
  label?: string;
  max?: number;
}

export function AreaChart(props: AreaChartProps) {
  // A line needs a few points to say something: one to three values are shown as labelled figures with mini bars.
  if (props.data.length > 0 && props.data.length < 4) return <BarChart {...props} />;
  return <AreaLine {...props} />;
}

function AreaLine({ data, height = 220, format = (n) => String(n), color, area, className, label, max: maxProp }: AreaChartProps) {
  const gid = useId().replace(/:/g, "");
  const [ref, width] = useWidth<HTMLElement>();
  const drawn = useDrawn();
  const a = useSeriesArea(area);
  const stroke = color ?? areaColor(a);
  const { active, setActive, figureProps } = useActive(data.length);

  if (!data.length || !hasValues(data)) {
    return (
      <figure className={cn("w-full", className)} aria-label={label}>
        <ChartEmpty height={height} />
        <SrTable data={data} format={format} caption={label} />
      </figure>
    );
  }

  const whole = allWhole(data);
  const max = maxProp ?? niceMax(Math.max(0, ...data.map((d) => d.value)), 2, whole);
  const ticks = [0, 0.5, 1];
  const H = height;
  const padT = 24;
  const padL = yAxisWidth(ticks, max, whole, format);
  const padR = 12;
  const innerH = H - padT - 8;
  const x0 = padL + 8;
  const step = (width - x0 - padR) / (data.length - 1);
  const pts = data.map((d, i) => [x0 + i * step, padT + innerH - (max ? (clamp(d.value, 0, max) / max) * innerH : 0)] as const);
  const line = smoothPath(pts);
  const last = pts[pts.length - 1]!;
  const fill = `${line} L${last[0].toFixed(1)},${padT + innerH} L${pts[0]![0].toFixed(1)},${padT + innerH} Z`;
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((width - padL) / 64))));
  const nearest = (clientX: number, target: Element) => {
    const box = target.getBoundingClientRect();
    return clamp(Math.round((clientX - box.left - x0) / step), 0, data.length - 1);
  };
  const act = active !== null ? pts[active] : undefined;
  const endText = format(data[data.length - 1]!.value);
  return (
    <figure ref={ref} className={cn(FIGURE, className)} dir="ltr" aria-label={label} {...figureProps}>
      <div className="relative w-full" style={{ height: H }}>
      <svg
        viewBox={`0 0 ${width} ${H}`}
        preserveAspectRatio="xMinYMin meet"
        className="absolute inset-0 h-full w-full touch-pan-y"
        role="img"
        aria-label={label}
        onPointerMove={(e) => setActive(nearest(e.clientX, e.currentTarget))}
        onPointerDown={(e) => setActive(nearest(e.clientX, e.currentTarget))}
      >
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <Grid ticks={ticks} max={max} padL={padL} padT={padT} innerH={innerH} width={width} whole={whole} format={format} />
        <path d={fill} fill={`url(#g${gid})`} className="motion-reduce:!transition-none" style={{ opacity: drawn ? 1 : 0, transition: "opacity 600ms ease-out 250ms" }} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1"
          className="motion-reduce:!transition-none"
          style={{ strokeDashoffset: drawn ? 0 : 1, transition: `stroke-dashoffset 800ms ${EASE}` }}
        />
        {/* End-point marker: where things stand now. */}
        <g className="motion-reduce:!transition-none" style={{ opacity: drawn ? 1 : 0, transition: "opacity 300ms 650ms" }}>
          <circle cx={last[0]} cy={last[1]} r="9" fill={stroke} opacity="0.16" />
          <circle cx={last[0]} cy={last[1]} r="4.5" fill={stroke} stroke="hsl(var(--card))" strokeWidth="2" />
          {active === null && (
            <text x={Math.min(last[0] + 4, width - 2)} y={Math.max(13, last[1] - 14)} textAnchor="end" fontSize="12" fontWeight="600" fill="hsl(var(--foreground))" stroke="hsl(var(--card))" strokeWidth="3" paintOrder="stroke" style={{ fontVariantNumeric: "tabular-nums" }}>
              {/^[\x20-\x7E]*$/.test(endText) ? endText : compactLabel(format, data[data.length - 1]!.value)}
            </text>
          )}
        </g>
        {act && (
          <g>
            <line x1={act[0]} x2={act[0]} y1={padT} y2={padT + innerH} stroke="hsl(var(--muted-foreground))" strokeOpacity="0.5" strokeDasharray="2 4" />
            <circle cx={act[0]} cy={act[1]} r="5" fill={stroke} stroke="hsl(var(--card))" strokeWidth="2" />
          </g>
        )}
      </svg>
      </div>
      <XLabels edgeAlign items={data.map((d, i) => ({ x: i === 0 ? Math.max(0, pts[0]![0] - 14) : i === data.length - 1 ? width : pts[i]![0], label: d.label, show: i % every === 0 || i === data.length - 1 ? i % every === 0 || data.length - 1 - i === 0 && (data.length - 1) % every >= Math.ceil(every / 2) : false }))} maxWidth={Math.max(40, step * every - 6)} />
      {act && active !== null && <Tip x={act[0]} y={act[1] - 6} width={width} label={data[active]!.label} value={format(data[active]!.value)} />}
      <SrTable data={data} format={format} caption={label} />
    </figure>
  );
}

/* ───────────────────────── donut ───────────────────────── */

export function DonutChart({
  data,
  size = 168,
  thickness = 18,
  center,
  centerLabel,
  format = (n) => String(n),
  className,
  showLegend = true,
  area,
}: {
  data: Datum[];
  size?: number;
  thickness?: number;
  center?: string;
  centerLabel?: string;
  format?: (n: number) => string;
  className?: string;
  showLegend?: boolean;
  /** Parts without a colour of their own become steps of this area's hue (default: the page's area). */
  area?: Area;
}) {
  const { t } = useI18n();
  const [ref, width] = useWidth<HTMLDivElement>(320);
  const drawn = useDrawn();
  const a = useSeriesArea(area);
  const [active, setActive] = useState<number | null>(null);
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0);

  if (!data.length || total <= 0) {
    return (
      <div className={cn("w-full", className)}>
        <ChartEmpty height={size} />
        <SrTable data={data} format={format} caption={centerLabel} />
      </div>
    );
  }

  const ramp = shades(a, data.filter((d) => !d.color).length);
  let rampAt = 0;
  const colors = data.map((d) => d.color ?? ramp[rampAt++]!);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const live = data.filter((d) => d.value > 0).length;
  const gap = live > 1 ? 3 : 0;
  // Every part that exists stays visible: a rounded stroke cannot be shorter than its own caps.
  const minLen = live > 1 ? thickness + gap : 0;
  const raw = data.map((d) => (Math.max(0, d.value) / total) * c);
  const lifted = raw.map((l) => (l > 0 ? Math.max(l, minLen) : 0));
  const over = lifted.reduce((s, l) => s + l, 0) - c;
  const roomy = lifted.reduce((s, l, i) => s + (raw[i]! > minLen ? l - minLen : 0), 0);
  const lens = lifted.map((l, i) => (over > 0 && raw[i]! > minLen && roomy > 0 ? l - (over * (l - minLen)) / roomy : l));
  const pct = (v: number) => t("common.percentSign", { n: Math.round((Math.max(0, v) / total) * 1000) / 10 });
  const act = active !== null ? data[active] : undefined;
  const wide = width >= 360;
  let offset = 0;
  return (
    <div ref={ref} className={cn("flex w-full min-w-0 items-center gap-5", wide ? "flex-row" : "flex-col", className)} onMouseLeave={() => setActive(null)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel} className="block">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth={thickness} />
          <g
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="motion-reduce:!transition-none"
            style={{ opacity: drawn ? 1 : 0, transition: "opacity 500ms ease-out" }}
          >
            {data.map((d, i) => {
              const len = lens[i]!;
              if (len <= 0) return null;
              const start = offset;
              offset += len;
              const single = live === 1;
              const dash = single ? c : Math.max(0.01, len - gap - thickness);
              return (
                <circle
                  key={`${d.label}-${i}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={colors[i]}
                  strokeWidth={active === i ? thickness + 3 : thickness}
                  strokeLinecap={single ? "butt" : "round"}
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={single ? 0 : -(start + (gap + thickness) / 2)}
                  opacity={active === null || active === i ? 1 : 0.35}
                  style={{ transition: "opacity 150ms, stroke-width 150ms" }}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                  onClick={() => setActive(active === i ? null : i)}
                />
              );
            })}
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <span className="font-display text-2xl font-semibold leading-tight ltr-nums">{act ? pct(act.value) : (center ?? format(total))}</span>
          <span dir="auto" className="line-clamp-2 max-w-full text-xs text-muted-foreground">
            {act ? act.label : (centerLabel ?? (center ? "" : t("data.total")))}
          </span>
        </div>
      </div>
      {showLegend && (
        <ul className={cn("min-w-0 space-y-0.5 text-sm", wide ? "w-0 flex-1" : "w-full")} aria-hidden>
          {data.map((d, i) => (
            <li key={`${d.label}-${i}`}>
              <button
                type="button"
                tabIndex={-1}
                onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                onClick={() => setActive(active === i ? null : i)}
                className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-start transition-colors", active === i && "bg-muted")}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colors[i] }} />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{d.label}</span>
                <span className="font-semibold ltr-nums">{format(d.value)}</span>
                <span className="w-12 shrink-0 text-end text-xs text-muted-foreground ltr-nums">{pct(d.value)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <SrTable data={data} format={(n) => `${format(n)} (${pct(n)})`} caption={centerLabel} />
    </div>
  );
}

/* ───────────────────────── small marks ───────────────────────── */

/** Word-sized trend line with a dot on the latest value. */
export function Sparkline({ values, width = 96, height = 28, color, area, className, label }: { values: number[]; width?: number; height?: number; color?: string; area?: Area; className?: string; label?: string }) {
  const a = useSeriesArea(area);
  const stroke = color ?? areaColor(a);
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = 4;
  const pts = values.map((v, i) => [pad + (i * (width - pad * 2)) / (values.length - 1), height - pad - (hi > lo ? ((v - lo) / (hi - lo)) * (height - pad * 2) : (height - pad * 2) / 2)] as const);
  const last = pts[pts.length - 1]!;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} aria-hidden={label ? undefined : true} className={cn("shrink-0", className)} direction="ltr">
      <path d={smoothPath(pts)} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3" fill={stroke} stroke="hsl(var(--card))" strokeWidth="1.5" />
    </svg>
  );
}

const TONE_COLOR = { primary: "hsl(var(--primary))", success: "hsl(var(--success))", warning: "hsl(var(--warning))", danger: "hsl(var(--destructive))", info: "hsl(var(--info))" } as const;
export type ChartTone = keyof typeof TONE_COLOR;

/** Ring that fills to `value / max`; children sit in the middle (usually the percent). */
export function ProgressRing({
  value,
  max = 100,
  size = 56,
  thickness = 6,
  tone,
  color,
  area,
  label,
  children,
  className,
}: {
  value: number;
  max?: number;
  size?: number;
  thickness?: number;
  tone?: ChartTone;
  color?: string;
  area?: Area;
  label?: string;
  children?: ReactNode;
  className?: string;
}) {
  const drawn = useDrawn();
  const a = useSeriesArea(area);
  const stroke = color ?? (tone ? TONE_COLOR[tone] : areaColor(a));
  const pct = max ? clamp(value / max, 0, 1) : 0;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label} className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth={thickness} />
        {pct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={stroke}
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeDasharray={c}
            className="motion-reduce:!transition-none"
            style={{ strokeDashoffset: drawn ? c * (1 - pct) : c, transition: `stroke-dashoffset 700ms ${EASE}` }}
          />
        )}
      </svg>
      {children !== undefined && <span className="relative text-xs font-semibold ltr-nums">{children}</span>}
    </div>
  );
}

export function ProgressBar({
  value,
  max = 100,
  tone = "primary",
  className,
  label,
}: {
  value: number;
  max?: number;
  tone?: ChartTone;
  className?: string;
  label?: string;
}) {
  const pct = max ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const color = { primary: "bg-primary", success: "bg-success", warning: "bg-warning", danger: "bg-destructive", info: "bg-info" }[tone];
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div className={cn("h-full rounded-full transition-[width] duration-500", color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

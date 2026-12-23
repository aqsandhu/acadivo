"use client";
/**
 * Tiny dependency-free SVG charts (a few KB instead of a chart library),
 * themed with CSS variables so they follow light/dark mode.
 */
import { useId, useState } from "react";
import { cn } from "@/lib/utils";

export const CHART_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export interface Datum {
  label: string;
  value: number;
  color?: string;
}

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

const allWhole = (data: Datum[]) => data.every((d) => Number.isInteger(d.value));

function SrTable({ data, format }: { data: Datum[]; format: (n: number) => string }) {
  return (
    <ul className="sr-only">
      {data.map((d) => (
        <li key={d.label}>
          {d.label}: {format(d.value)}
        </li>
      ))}
    </ul>
  );
}

export function BarChart({
  data,
  height = 220,
  format = (n) => String(n),
  className,
  label,
  max: maxProp,
}: {
  data: Datum[];
  height?: number;
  format?: (n: number) => string;
  className?: string;
  label?: string;
  max?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const whole = allWhole(data);
  const max = maxProp ?? niceMax(Math.max(0, ...data.map((d) => d.value)), 4, whole);
  const W = 600;
  const H = height;
  const padB = 28;
  const padT = 12;
  const padL = 36;
  const innerH = H - padB - padT;
  const bw = data.length ? (W - padL) / data.length : 0;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  // Fit labels to the bar slot (~6.5 viewBox units per character at 11px).
  const maxChars = Math.max(4, Math.floor(bw / 6.5));
  return (
    <figure className={cn("w-full", className)} aria-label={label} dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible" role="img" aria-label={label}>
        {ticks.map((tk) => {
          const y = padT + innerH * (1 - tk);
          return (
            <g key={tk}>
              <line x1={padL} x2={W} y1={y} y2={y} stroke="hsl(var(--border))" strokeDasharray={tk === 0 ? undefined : "3 4"} />
              <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
                {format(whole ? Math.round(max * tk) : max * tk)}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = max ? (d.value / max) * innerH : 0;
          const w = Math.min(bw * 0.64, 72); // one or two bars should not fill the whole chart
          const x = padL + i * bw + (bw - w) / 2;
          const y = padT + innerH - h;
          return (
            <g key={`${d.label}-${i}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + i * bw} y={padT} width={bw} height={innerH} fill="transparent" />
              <rect x={x} y={y} width={w} height={Math.max(h, d.value > 0 ? 2 : 0)} rx={Math.min(6, w / 3)} fill={d.color ?? CHART_COLORS[0]} opacity={hover === null || hover === i ? 1 : 0.55} />
              <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                {d.label.length > maxChars ? `${d.label.slice(0, maxChars - 1)}…` : d.label}
              </text>
              {hover === i && (
                <g>
                  <rect x={x + w / 2 - 34} y={Math.max(0, y - 28)} width={68} height={22} rx={6} fill="hsl(var(--foreground))" />
                  <text x={x + w / 2} y={Math.max(0, y - 28) + 15} textAnchor="middle" fontSize="12" fontWeight="600" fill="hsl(var(--background))">
                    {format(d.value)}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <SrTable data={data} format={format} />
    </figure>
  );
}

export function AreaChart({
  data,
  height = 220,
  format = (n) => String(n),
  color = CHART_COLORS[0],
  className,
  label,
  max: maxProp,
}: {
  data: Datum[];
  height?: number;
  format?: (n: number) => string;
  color?: string;
  className?: string;
  label?: string;
  max?: number;
}) {
  const gid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = height;
  const padB = 28;
  const padT = 14;
  const padL = 36;
  const innerH = H - padB - padT;
  const whole = allWhole(data);
  const max = maxProp ?? niceMax(Math.max(0, ...data.map((d) => d.value)), 2, whole);
  const step = data.length > 1 ? (W - padL - 8) / (data.length - 1) : 0;
  const pts = data.map((d, i) => [padL + (data.length > 1 ? i * step : (W - padL - 8) / 2), padT + innerH - (max ? (d.value / max) * innerH : 0)] as const);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = pts.length ? `${line} L${pts[pts.length - 1]![0]},${padT + innerH} L${pts[0]![0]},${padT + innerH} Z` : "";
  const labelEvery = Math.max(1, Math.ceil(data.length / 8));
  return (
    <figure className={cn("w-full", className)} dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((tk) => {
          const y = padT + innerH * (1 - tk);
          return (
            <g key={tk}>
              <line x1={padL} x2={W} y1={y} y2={y} stroke="hsl(var(--border))" strokeDasharray={tk === 0 ? undefined : "3 4"} />
              <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
                {format(whole ? Math.round(max * tk) : max * tk)}
              </text>
            </g>
          );
        })}
        {area && <path d={area} fill={`url(#g${gid})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {pts.length === 1 && <circle cx={pts[0]![0]} cy={pts[0]![1]} r="4.5" fill={color} stroke="hsl(var(--card))" strokeWidth="2" />}
        {pts.map((p, i) => (
          <g key={i}>
            <rect x={p[0] - step / 2} y={padT} width={Math.max(step, 10)} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
            {i % labelEvery === 0 && (
              <text x={p[0]} y={H - 8} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                {data[i]!.label}
              </text>
            )}
            {hover === i && (
              <g>
                <line x1={p[0]} x2={p[0]} y1={padT} y2={padT + innerH} stroke="hsl(var(--muted-foreground))" strokeDasharray="2 3" />
                <circle cx={p[0]} cy={p[1]} r="4.5" fill={color} stroke="hsl(var(--card))" strokeWidth="2" />
                <rect x={p[0] - 40} y={Math.max(0, p[1] - 32)} width={80} height={22} rx={6} fill="hsl(var(--foreground))" />
                <text x={p[0]} y={Math.max(0, p[1] - 32) + 15} textAnchor="middle" fontSize="12" fontWeight="600" fill="hsl(var(--background))">
                  {format(data[i]!.value)}
                </text>
              </g>
            )}
          </g>
        ))}
      </svg>
      <SrTable data={data} format={format} />
    </figure>
  );
}

export function DonutChart({
  data,
  size = 180,
  thickness = 22,
  center,
  centerLabel,
  format = (n) => String(n),
  className,
  showLegend = true,
}: {
  data: Datum[];
  size?: number;
  thickness?: number;
  center?: string;
  centerLabel?: string;
  format?: (n: number) => string;
  className?: string;
  showLegend?: boolean;
}) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className={cn("flex flex-col items-center gap-4 sm:flex-row", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth={thickness} />
          {total > 0 &&
            data.map((d, i) => {
              const len = (Math.max(0, d.value) / total) * c;
              const el = (
                <circle
                  key={`${d.label}-${i}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={d.color ?? CHART_COLORS[i % CHART_COLORS.length]}
                  strokeWidth={thickness}
                  strokeDasharray={`${len} ${c - len}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += len;
              return el;
            })}
        </svg>
        {(center || centerLabel) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            {center && <span className="text-2xl font-bold ltr-nums">{center}</span>}
            {centerLabel && <span className="text-xs text-muted-foreground">{centerLabel}</span>}
          </div>
        )}
      </div>
      {showLegend && (
        <ul className="w-full space-y-2 text-sm">
          {data.map((d, i) => (
            <li key={`${d.label}-${i}`} className="flex items-center gap-2">
              <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: d.color ?? CHART_COLORS[i % CHART_COLORS.length] }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{d.label}</span>
              <span className="font-semibold ltr-nums">{format(d.value)}</span>
            </li>
          ))}
        </ul>
      )}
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
  tone?: "primary" | "success" | "warning" | "danger" | "info";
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

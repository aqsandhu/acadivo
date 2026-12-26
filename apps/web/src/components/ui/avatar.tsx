import { cn, initials } from "@/lib/utils";

/** Soft area tints (docs/DESIGN_SYSTEM.md): the same person always gets the same one. */
const palette = [
  "bg-area-pine/[.14] text-area-pine",
  "bg-area-sky/[.14] text-area-sky",
  "bg-area-violet/[.14] text-area-violet",
  "bg-area-teal/[.14] text-area-teal",
  "bg-area-coral/[.14] text-area-coral",
  "bg-area-indigo/[.14] text-area-indigo",
  "bg-area-rose/[.14] text-area-rose",
  "bg-area-clay/[.14] text-area-clay",
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function Avatar({ name, src, size = 40, className }: { name?: string | null; src?: string | null; size?: number; className?: string }) {
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) };
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" loading="lazy" style={style} className={cn("shrink-0 rounded-full bg-muted object-cover ring-1 ring-border/60", className)} />;
  }
  return (
    <span
      aria-hidden
      style={style}
      className={cn("font-display inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ltr-nums", palette[hash(name ?? "") % palette.length], className)}
    >
      {initials(name)}
    </span>
  );
}

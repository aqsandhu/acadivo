"use client";

/**
 * Small building blocks shared by the super admin pages: the school mark (logo or initials),
 * the plan pill in the colour of its tier, section headings and the "More options" fold.
 */
import { useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { AREA, type Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn, initials } from "@/lib/utils";

/** One colour per plan tier, the same on every super admin page. */
export const TIER_AREA: Record<string, Area> = { FREE: "slate", BASIC: "sky", STANDARD: "pine", PREMIUM: "marigold" };
export const tierArea = (tier: unknown): Area => TIER_AREA[String(tier ?? "").toUpperCase()] ?? "slate";
export const TIERS = ["FREE", "BASIC", "STANDARD", "PREMIUM"] as const;

const MARK_AREAS: Area[] = ["pine", "sky", "violet", "teal", "indigo", "coral", "clay", "leaf"];

/** A school's logo, or its initials on a soft colour that stays the same for that school. */
export function SchoolMark({ name, code, logoUrl, size = 44, className }: { name?: unknown; code?: unknown; logoUrl?: unknown; size?: number; className?: string }) {
  const key = String(code ?? name ?? "");
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const a = MARK_AREAS[h % MARK_AREAS.length]!;
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.29), fontSize: Math.max(12, Math.round(size * 0.34)) };
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={String(logoUrl)} alt="" loading="lazy" style={style} className={cn("shrink-0 border bg-card object-cover", className)} />;
  }
  return (
    <span aria-hidden style={style} className={cn("font-display inline-flex shrink-0 select-none items-center justify-center font-semibold leading-none", AREA[a].soft, AREA[a].text, className)}>
      {initials(String(name ?? "")) || String(code ?? "").slice(0, 2)}
    </span>
  );
}

/** Plan name in the colour of its tier. */
export function PlanPill({ tier, className, children }: { tier: unknown; className?: string; children?: ReactNode }) {
  const { tx } = useI18n();
  const a = tierArea(tier);
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", AREA[a].soft, AREA[a].text, className)}>
      <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", AREA[a].bar)} />
      {children ?? tx(`enums.plan.${String(tier)}`)}
    </span>
  );
}

/** Quiet heading above a block of a page. */
export function SectionTitle({ children, action, className, id }: { children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn("mb-3 flex items-center justify-between gap-3", className)}>
      <h2 id={id} className="font-display text-base font-semibold sm:text-[17px]">
        {children}
      </h2>
      {action}
    </div>
  );
}

/**
 * Rare settings stay out of the way until asked for. `count` shows how many of them are in use,
 * `forceOpen` opens the fold when something inside needs attention (a field error).
 */
export function MoreOptions({ label, children, count, forceOpen, defaultOpen, icon, className, testId }: { label?: ReactNode; children: ReactNode; count?: number; forceOpen?: boolean; defaultOpen?: boolean; icon?: "filter" | "chevron"; className?: string; testId?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const id = useId();
  const shown = open || Boolean(forceOpen);
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={id}
        data-testid={testId}
        onClick={() => setOpen(!shown)}
        className="inline-flex min-h-10 items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 text-sm font-medium text-foreground/85 transition hover:border-primary/40 hover:bg-primary/[.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
      >
        {icon === "filter" && <SlidersHorizontal className="h-4 w-4 text-muted-foreground" aria-hidden />}
        {label ?? t("platform.ui.moreOptions")}
        {!!count && <span className="rounded-full bg-primary px-1.5 text-[11px] font-bold leading-[18px] text-primary-foreground ltr-nums">{count}</span>}
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform duration-200", shown && "rotate-180")} aria-hidden />
      </button>
      <div id={id} hidden={!shown} className={cn(shown && "mt-3 animate-in fade-in slide-in-from-top-1 duration-200")}>
        {shown ? children : null}
      </div>
    </div>
  );
}

/** A choice shown as a card (plan, role, kind): big target, clear tick of what is chosen. */
export function ChoiceCard({ checked, onSelect, children, className, area = "pine", testId }: { checked: boolean; onSelect: () => void; children: ReactNode; className?: string; area?: Area; testId?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      data-testid={testId}
      onClick={onSelect}
      className={cn(
        "relative rounded-2xl border p-4 text-start transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]",
        checked ? "border-primary bg-primary/[.07] ring-2 ring-primary/25" : cn("hover:border-primary/40", AREA[area].wash),
        className
      )}
    >
      {checked && (
        <span aria-hidden className="absolute end-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground animate-in zoom-in-50 duration-150">
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      )}
      {children}
    </button>
  );
}

/** Numbered step dots of a short wizard. */
export function Steps({ step, labels }: { step: number; labels: string[] }) {
  return (
    <ol className="mb-5 flex items-center gap-2" aria-label={labels[step]}>
      {labels.map((l, i) => (
        <li key={l} aria-current={i === step ? "step" : undefined} className={cn("flex min-w-0 items-center gap-2", i < labels.length - 1 && "flex-1")}>
          <span
            className={cn(
              "font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ltr-nums transition-colors",
              i < step ? "bg-success/15 text-[hsl(var(--success-ink))]" : i === step ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            )}
          >
            {i + 1}
          </span>
          <span className={cn("truncate text-sm", i === step ? "font-semibold" : "hidden text-muted-foreground sm:inline")}>{l}</span>
          {i < labels.length - 1 && <span aria-hidden className={cn("h-px min-w-3 flex-1", i < step ? "bg-success/50" : "bg-border")} />}
        </li>
      ))}
    </ol>
  );
}

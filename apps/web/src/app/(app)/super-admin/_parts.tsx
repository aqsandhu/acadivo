"use client";

/**
 * Small building blocks shared by the super admin pages: the school mark (logo or initials),
 * the plan pill in the colour of its tier, section headings and the "More options" fold.
 */
import { Fragment, useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { AREA, areaColor, type Area } from "@/lib/areas";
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

/**
 * Ink for small text on an area-tinted pill: the area's colour pulled towards the text colour, so 12-13px
 * words pass 4.5:1 in both themes (the plain area colour gave 3.0-3.9 for Premium, Basic, Parent, Van driver).
 */
const pillInk = (a: Area) => ({ color: `color-mix(in oklab, ${areaColor(a)} 52%, hsl(var(--foreground)))` });

/** True when two labels say the same word, whatever the case or spaces around it. */
export const sameWord = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Plan name in the colour of its tier. */
export function PlanPill({ tier, className, children, unlessNamed }: { tier: unknown; className?: string; children?: ReactNode; /** The plan's name printed right beside the pill: when it says the same word, the pill is left out ("Free / Free"). */ unlessNamed?: string }) {
  const { tx } = useI18n();
  const a = tierArea(tier);
  if (unlessNamed !== undefined && sameWord(unlessNamed, tx(`enums.plan.${String(tier)}`))) return null;
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", AREA[a].soft, className)} style={pillInk(a)}>
      <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", AREA[a].bar)} />
      {children ?? tx(`enums.plan.${String(tier)}`)}
    </span>
  );
}

/** Quiet heading above a block of a page. */
export function SectionTitle({ children, action, className, id }: { children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1", className)}>
      {/* A long link beside the heading drops to its own line on a phone instead of squeezing the heading into a column. */}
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
export function MoreOptions({ label, children, count, forceOpen, defaultOpen, icon, className, testId, keepMounted }: { label?: ReactNode; children: ReactNode; count?: number; forceOpen?: boolean; defaultOpen?: boolean; icon?: "filter" | "chevron"; className?: string; testId?: string; /** Keep the fields in the page while folded (their values still belong to the form). */ keepMounted?: boolean }) {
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
        {shown || keepMounted ? children : null}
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

/** One colour per kind of person, the same on every super admin page. */
export const ROLE_AREA: Record<string, Area> = { SUPER_ADMIN: "indigo", PRINCIPAL: "pine", ADMIN: "slate", TEACHER: "sky", STUDENT: "violet", PARENT: "teal", DRIVER: "marigold", ALUMNI: "clay", CASHIER: "leaf", SUPER_CASHIER: "coral" };
export const roleArea = (role: unknown): Area => ROLE_AREA[String(role ?? "").toUpperCase()] ?? "slate";

/** A person's role in the colour of that role. */
export function RolePill({ role, className }: { role: unknown; className?: string }) {
  const { tx } = useI18n();
  const a = roleArea(role);
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", AREA[a].soft, className)} style={pillInk(a)}>{tx(`enums.role.${String(role)}`)}</span>;
}

/**
 * A translated sentence with parts shown as elements: `rich(t("x", { who: "{{who}}" }), { who: <b>Ali</b> })`.
 * The sentence keeps its own word order in each language.
 */
/** Placeholder for `rich`; give the count too when the sentence picks singular or plural by it. */
export const slot = (name: string, n?: number) => (n === undefined ? `{{${name}}}` : `{{${name}=${n}}}`);

export function rich(sentence: string, parts: Record<string, ReactNode>): ReactNode {
  return sentence.split(/(\{\{[a-z]+(?:=[^{}]*)?\}\})/g).map((bit, i) => {
    const m = /^\{\{([a-z]+)(?:=[^{}]*)?\}\}$/.exec(bit);
    return <Fragment key={i}>{m ? parts[m[1]!] : bit}</Fragment>;
  });
}

/** A numbered block of a guided page ("1 Who gets it"). */
export function StepCard({ n, title, hint, children, area = "pine", className, done }: { n: number; title: ReactNode; hint?: ReactNode; children: ReactNode; area?: Area; className?: string; done?: boolean }) {
  return (
    <section className={cn("surface p-4 sm:p-6", className)}>
      <header className="mb-4 flex items-start gap-3">
        <span aria-hidden className={cn("font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ltr-nums", done ? "bg-success/15 text-[hsl(var(--success-ink))]" : cn(AREA[area].soft, AREA[area].text))}>
          {done ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold sm:text-[17px]">{title}</h2>
          {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

/** The required fields still empty, in form order: `[key, label]` pairs in, the missing keys out. */
export function missingKeys<K extends string>(form: Record<K, string>, required: readonly K[]): K[] {
  return required.filter((k) => !String(form[k] ?? "").trim());
}

/** A plan's name with a dot in its tier colour: the heading of a plan card. */
export function PlanName({ tier, name, className }: { tier: unknown; name: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", AREA[tierArea(tier)].bar)} />
      {name}
    </span>
  );
}

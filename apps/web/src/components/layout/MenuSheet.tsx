"use client";
/**
 * The phone menu: a full-height sheet with every page of this person as a colourful tile,
 * a search box on top, then their profile, language, look and "Log out".
 * Escape, the close button and the phone's back gesture close it. Loaded lazily by AppShell.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { useTheme } from "next-themes";
import { ChevronRight, LogOut, Monitor, Moon, Search, SearchX, ShieldCheck, Sun, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { areaFor } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { isActive, searchPages, visibleGroups, type NavItem } from "./nav";
import { countLabel, type Badges } from "./shell-state";
import { onQuietStep, stepBackQuietly } from "@/lib/hooks/quietHistory";

const HISTORY_FLAG = "acadivoMenu";
const menuOnTop = () => !!(window.history.state as Record<string, unknown> | null)?.[HISTORY_FLAG];

function Tile({ item, active, count, onPick }: { item: NavItem; active: boolean; count: number; onPick: () => void }) {
  const { t } = useI18n();
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      // The sheet added one step to the browser history (for the back gesture): the page opened from it takes that step's place.
      replace
      onClick={onPick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-[104px] flex-col items-center gap-2 rounded-2xl px-1.5 pb-2 pt-3 text-center transition duration-150 active:scale-[0.97]",
        active ? "bg-primary/[.10] ring-1 ring-inset ring-primary/25 dark:bg-primary/[.16]" : "active:bg-muted"
      )}
    >
      <span className="relative">
        <AreaIcon area={areaFor(item.href)} solid size={48}>
          <Icon aria-hidden />
        </AreaIcon>
        {count > 0 && (
          <span className="absolute -end-2 -top-2 flex h-[22px] min-w-[22px] items-center justify-center rounded-full border-2 border-card bg-destructive px-1 text-[11px] font-bold leading-none text-destructive-foreground ltr-nums">
            {countLabel(count)}
          </span>
        )}
      </span>
      <span className={cn("font-display line-clamp-2 max-w-full text-balance text-[13px] leading-tight rtl:text-[13.5px]", active ? "font-semibold" : "font-medium")}>{t(item.label)}</span>
    </Link>
  );
}

function Segmented<V extends string>({ label, value, options, onChange }: { label: string; value: V | undefined; options: { value: V; label: React.ReactNode; name: string }[]; onChange: (v: V) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-sm font-medium">{label}</p>
      <div className="inline-flex shrink-0 rounded-2xl bg-muted p-1" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            aria-label={o.name}
            onClick={() => onChange(o.value)}
            className={cn("flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium transition", value === o.value ? "bg-card text-foreground shadow-soft" : "text-muted-foreground")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MenuSheet({ open, onOpenChange, badges }: { open: boolean; onOpenChange: (open: boolean) => void; badges: Badges }) {
  const { user, logout } = useAuth();
  const { t, tx, dir, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const pathname = usePathname() ?? "";
  const [query, setQuery] = useState("");
  const closeRef = useRef(onOpenChange);
  closeRef.current = onOpenChange;

  // Phone back gesture closes the sheet instead of leaving the page.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    if (!menuOnTop()) window.history.pushState({ ...(window.history.state as object | null), [HISTORY_FLAG]: true }, "");
    const onPop = () => closeRef.current(false);
    window.addEventListener("popstate", onPop);
    const offQuiet = onQuietStep(onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      offQuiet();
    };
  }, [open]);

  const groups = useMemo(() => (user ? visibleGroups(user.role, user.permissions) : []), [user]);
  const hits = useMemo(() => (query.trim() ? searchPages(groups, query).slice(0, 12) : null), [groups, query]);

  if (!user) return null;
  const name = `${user.firstName} ${user.lastName}`.trim();

  /** Closed by hand (button, Escape, outside tap): also take our step out of the browser history. */
  const dismiss = () => {
    // Quietly: the router must not take this for a navigation (a link tapped right after would be dropped).
    if (menuOnTop()) stepBackQuietly();
    else onOpenChange(false);
  };
  const picked = () => onOpenChange(false);
  const count = (item: NavItem) => (item.badge ? badges[item.badge] : 0);
  const grid = "grid grid-cols-3 gap-1.5 min-[520px]:grid-cols-4 md:grid-cols-5";

  return (
    <Dialog.Root open={open} onOpenChange={(o) => (o ? onOpenChange(true) : dismiss())}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[hsl(var(--shadow-color)/0.45)] backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 lg:hidden" />
        <Dialog.Content
          dir={dir}
          data-testid="menu-sheet"
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 top-3 z-50 flex flex-col rounded-t-3xl border-t bg-card text-card-foreground shadow-lift outline-none focus-visible:ring-0 focus-visible:ring-offset-0 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-8 data-[state=open]:slide-in-from-bottom-8 lg:hidden"
        >
          <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" aria-hidden />
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-1">
            <Dialog.Title className="font-display text-lg font-semibold">{t("common.menu")}</Dialog.Title>
            <Dialog.Close aria-label={t("common.closeMenu")} className="-me-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="h-5 w-5" aria-hidden />
            </Dialog.Close>
          </div>
          <div className="shrink-0 px-4 pb-3 pt-1">
            <label className="flex h-12 items-center gap-2.5 rounded-2xl border border-border/80 bg-background px-3.5 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-ring/30">
              <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                aria-label={t("shell.findPage")}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("shell.findPage")}
                className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              {query && (
                <button type="button" aria-label={t("common.close")} onClick={() => setQuery("")} className="-me-2 flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground">
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
            {hits ? (
              hits.length === 0 ? (
                <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                  <AreaIcon area="slate" size={56}>
                    <SearchX aria-hidden />
                  </AreaIcon>
                  <div>
                    <p className="font-display font-semibold">{t("shell.searchNothing", { q: query.trim() })}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{t("shell.searchNothingBody")}</p>
                  </div>
                </div>
              ) : (
                <nav aria-label={t("shell.searchResults")}>
                  <p className="px-2 pb-1 pt-1 text-[12px] font-semibold text-muted-foreground rtl:text-[13.5px] ltr:uppercase ltr:tracking-[0.08em]">{t("shell.searchResults")}</p>
                  <div className={grid}>
                    {hits.map(({ item }) => (
                      <Tile key={item.href} item={item} active={isActive(pathname, item.href)} count={count(item)} onPick={picked} />
                    ))}
                  </div>
                </nav>
              )
            ) : (
              <nav aria-label={t("shell.allPages")} className="space-y-3">
                {groups.map((group) => (
                  <section key={group.label} aria-label={t(group.label)}>
                    <h3 className="px-2 pb-1 pt-1 text-[12px] font-semibold text-muted-foreground rtl:text-[13.5px] ltr:uppercase ltr:tracking-[0.08em]">{t(group.label)}</h3>
                    <div className={grid}>
                      {group.items.map((item) => (
                        <Tile key={item.href} item={item} active={isActive(pathname, item.href)} count={count(item)} onPick={picked} />
                      ))}
                    </div>
                  </section>
                ))}
              </nav>
            )}

            <div className="mt-5 space-y-3 px-1">
              <Link href="/profile" replace onClick={picked} className="flex min-h-[68px] items-center gap-3 rounded-2xl border bg-background p-3 transition active:scale-[0.99]">
                <Avatar name={name} src={user.avatar} size={44} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-display text-[15px] font-semibold">{name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {tx(`enums.role.${user.role}`)} · <span className="ltr-nums">{user.uniqueId}</span>
                  </span>
                </span>
                <span className="text-sm font-medium text-primary">{t("nav.profile")}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
              </Link>

              {user.role === "SUPER_ADMIN" && (
                <Link href="/profile#two-step" replace onClick={picked} className="flex min-h-12 items-center gap-3 rounded-2xl border bg-background px-4 text-sm font-medium transition active:scale-[0.99]">
                  <ShieldCheck className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">{t("comms.profile.security")}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                </Link>
              )}

              <div className="space-y-3 rounded-2xl border bg-background p-3 ps-4">
                <Segmented
                  label={t("comms.profile.languagePref")}
                  value={locale}
                  onChange={setLocale}
                  options={[
                    { value: "en", name: "English", label: <span className="font-sans">English</span> },
                    { value: "ur", name: "اردو", label: <span className="font-urdu-word leading-none">اردو</span> },
                  ]}
                />
                <Segmented
                  label={t("comms.profile.themePref")}
                  value={theme as "system" | "light" | "dark" | undefined}
                  onChange={setTheme}
                  options={[
                    { value: "light", name: t("comms.profile.themeLight"), label: <Sun className="h-[18px] w-[18px]" aria-hidden /> },
                    { value: "dark", name: t("comms.profile.themeDark"), label: <Moon className="h-[18px] w-[18px]" aria-hidden /> },
                    { value: "system", name: t("comms.profile.themeSystem"), label: <Monitor className="h-[18px] w-[18px]" aria-hidden /> },
                  ]}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  void logout();
                }}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-destructive/25 text-sm font-semibold text-destructive transition active:scale-[0.99] active:bg-destructive/10"
              >
                <LogOut className="h-4 w-4 rtl:-scale-x-100" aria-hidden /> {t("nav.logout")}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

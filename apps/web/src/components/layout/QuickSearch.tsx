"use client";
/**
 * "Find a page" (Ctrl/⌘K, the side-menu field, the search button of the top bar).
 * Plain words in English, Roman Urdu or Urdu find a page of this person's own menu.
 * Loaded lazily by AppShell — see lib/lazy.ts.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { CornerDownLeft, GraduationCap, Search, SearchX, UserRound, X, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { asList, classLabel, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { areaFor } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { bottomBarItems, isActive, isExactPageName, profileScore, searchJobs, searchPages, visibleGroups, type NavGroup, type NavItem } from "./nav";
import { countLabel, readRecent, type Badges } from "./shell-state";

/** A page of the menu, a job that opens its form, or (office and principal) a student found by name. */
interface Row {
  item: NavItem;
  group: NavGroup;
  /** Where the row leads when it is not the page itself (a job's form, a found student). */
  href?: string;
  icon?: LucideIcon;
  /** Ready-made text (a student's name and class) instead of the page's label. */
  title?: string;
  sub?: string;
}
/** The person's own profile page, found by Find a page although it is not a side-menu page. */
const PROFILE_ROW: Row = { item: { href: "/profile", label: "comms.profile.title", icon: UserRound }, group: { label: "nav.groupAccount", items: [] } };

interface Section {
  title: string;
  rows: Row[];
}

export function QuickSearch({ open, onOpenChange, badges }: { open: boolean; onOpenChange: (open: boolean) => void; badges: Badges }) {
  const { user } = useAuth();
  const { t, dir } = useI18n();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => (user ? visibleGroups(user.role, user.permissions) : []), [user]);
  const userId = user?.id;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    setRecent(userId ? readRecent(userId) : []);
  }, [open, userId]);

  // Office and principal: "Ahmed" also finds students named Ahmed (the list page opens on that student).
  const studentsPage = useMemo(() => groups.flatMap((g) => g.items.map((item) => ({ item, group: g }))).find((r) => r.item.href === "/admin/students" || r.item.href === "/principal/students"), [groups]);
  const [students, setStudents] = useState<Row[]>([]);
  const typed = query.trim();
  useEffect(() => {
    setStudents([]);
    if (!open || !studentsPage || typed.length < 3) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      api
        .get<unknown>(studentsPage.item.href.startsWith("/admin") ? E.schoolAdmin.students : E.principal.students, { search: typed, limit: 5 })
        .then(({ data }) => {
          if (stale) return;
          setStudents(
            asList<Rec>(data, "students").map((r) => ({
              ...studentsPage,
              href: `${studentsPage.item.href}?q=${encodeURIComponent(String(r.uniqueId ?? fullName(r)))}`,
              icon: GraduationCap,
              title: String(r.fullName ?? fullName(r)),
              sub: [classLabel(r.student as Rec), String(r.uniqueId ?? "")].filter(Boolean).join(" · "),
            }))
          );
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, studentsPage, typed]);

  const sections = useMemo<Section[]>(() => {
    if (!user) return [];
    if (query.trim()) {
      const jobs = searchJobs(user.role, groups, query).slice(0, 3);
      const hits = searchPages(groups, query);
      // "My profile" lives in the account menu, not in the side menu: offer it for profile, password, language, log out…
      // Before the other pages when it fits better ("log out" is not the timetable, whose word "routine" holds "out").
      const mine = profileScore(query);
      const others = hits.slice(0, 12);
      const pages: Row[] = mine === 0 ? others : mine > (hits[0]?.score ?? 0) ? [PROFILE_ROW, ...others] : [...others, PROFILE_ROW];
      const jobSection = jobs.length ? [{ title: t("shell.searchJobs"), rows: jobs.map((j) => ({ item: { href: j.job.page, label: j.job.label, icon: j.job.icon }, group: j.group, href: j.job.href })) }] : [];
      const pageSection = pages.length ? [{ title: t("shell.searchResults"), rows: pages }] : [];
      // The page whose name was typed ("marks" for "Enter marks") comes first, so Enter opens it and not a
      // quick job that only resembles the word ("Mark attendance").
      const pageFirst = !!hits[0] && (isExactPageName(hits[0].item, query) || hits[0].score > (jobs[0]?.score ?? 0));
      return [
        ...(pageFirst ? [...pageSection, ...jobSection] : [...jobSection, ...pageSection]),
        ...(students.length ? [{ title: t("shell.searchStudents"), rows: students }] : []),
      ];
    }
    // Nothing typed yet: what they opened last, their everyday pages, then everything by group.
    const all = groups.flatMap((group) => group.items.map((item) => ({ item, group })));
    const byHref = new Map(all.map((r) => [r.item.href, r]));
    const recentRows = recent.map((h) => byHref.get(h)).filter((r): r is Row => !!r && !isActive(pathname, r.item.href)).slice(0, 4);
    const taken = new Set(recentRows.map((r) => r.item.href));
    const daily = bottomBarItems(user.role, user.permissions)
      .map((i) => byHref.get(i.href))
      .filter((r): r is Row => !!r && !taken.has(r.item.href));
    return [
      ...(recentRows.length ? [{ title: t("shell.recentPages"), rows: recentRows }] : []),
      ...(daily.length ? [{ title: t("shell.everydayPages"), rows: daily }] : []),
      ...groups.map((group) => ({ title: t(group.label), rows: group.items.map((item) => ({ item, group })) })),
    ];
  }, [user, groups, query, recent, pathname, t, students]);

  const flat = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const active = Math.min(cursor, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  if (!user) return null;

  const go = (row: Row | undefined) => {
    if (!row) return;
    onOpenChange(false);
    router.push(row.href ?? row.item.href);
  };
  // "Try a simple word like …" names two pages this person really has (a teacher is not told to try "fees").
  const examples = bottomBarItems(user.role, user.permissions)
    .filter((i) => i.href.split("/").filter(Boolean).length > 1)
    .slice(0, 2)
    .map((i) => t(i.short ?? i.label));

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const last = flat.length - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor(active >= last ? 0 : active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor(active <= 0 ? last : active - 1);
    } else if (e.key === "Home" && flat.length) {
      e.preventDefault();
      setCursor(0);
    } else if (e.key === "End" && flat.length) {
      e.preventDefault();
      setCursor(last);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(flat[active]);
    }
  };

  let index = -1;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-[hsl(var(--shadow-color)/0.45)] backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content
          dir={dir}
          data-testid="quick-search"
          onCloseAutoFocus={(e) => {
            // Back to the button that opens the search (the element focused before may be gone or be the page body).
            const opener = Array.from(document.querySelectorAll<HTMLElement>("[data-quick-search-open],[data-testid=topbar-search]")).find((el) => el.offsetParent !== null);
            if (!opener) return;
            e.preventDefault();
            opener.focus();
          }}
          aria-describedby={undefined}
          className={cn(
            "fixed inset-0 z-[70] flex flex-col bg-card text-card-foreground outline-none focus-visible:ring-0 focus-visible:ring-offset-0",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-4",
            "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-[10vh] sm:max-h-[76vh] sm:w-[min(92vw,600px)] sm:-translate-x-1/2 sm:rounded-3xl sm:border sm:shadow-lift sm:data-[state=open]:slide-in-from-bottom-0 sm:data-[state=open]:zoom-in-95"
          )}
        >
          <Dialog.Title className="sr-only">{t("shell.findPage")}</Dialog.Title>
          <div className="flex shrink-0 items-center gap-2 border-b px-3 pt-[env(safe-area-inset-top)] sm:px-4">
            <Search className="ms-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="go"
              role="combobox"
              aria-expanded
              aria-controls="quick-search-list"
              aria-activedescendant={flat.length ? `quick-search-${active}` : undefined}
              aria-autocomplete="list"
              aria-label={t("shell.findPage")}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={t("shell.findPagePlaceholder")}
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/80 focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            <Dialog.Close aria-label={t("common.close")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="h-5 w-5" aria-hidden />
            </Dialog.Close>
          </div>

          <div ref={listRef} id="quick-search-list" role="listbox" aria-label={t("shell.findPage")} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 pt-1 sm:px-3">
            {flat.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
                <AreaIcon area="slate" size={56}>
                  <SearchX aria-hidden />
                </AreaIcon>
                <div>
                  <p className="font-display font-semibold">{t("shell.searchNothing", { q: query.trim() })}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{examples.length === 2 ? t("shell.searchNothingTry", { a: examples[0]!, b: examples[1]! }) : t("shell.searchNothingBody")}</p>
                </div>
              </div>
            ) : (
              sections.map((section, si) => (
                <div key={`${section.title}-${si}`} role="group" aria-label={section.title}>
                  <p className="px-3 pb-1 pt-3 text-[11.5px] font-semibold text-muted-foreground rtl:text-[13px] ltr:uppercase ltr:tracking-[0.08em]">{section.title}</p>
                  {section.rows.map((row) => {
                    index += 1;
                    const i = index;
                    const Icon = row.icon ?? row.item.icon;
                    const on = i === active;
                    const count = row.item.badge ? badges[row.item.badge] : 0;
                    return (
                      <div
                        key={`${si}-${row.href ?? row.item.href}`}
                        id={`quick-search-${i}`}
                        role="option"
                        aria-selected={on}
                        data-index={i}
                        onPointerMove={() => cursor !== i && setCursor(i)}
                        onClick={() => go(row)}
                        className={cn("flex min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl px-3 py-1.5 transition-colors", on ? "bg-primary/[.09] dark:bg-primary/[.15]" : "active:bg-muted")}
                      >
                        <AreaIcon area={areaFor(row.item.href)} solid={on} size={36}>
                          <Icon aria-hidden />
                        </AreaIcon>
                        <span className="min-w-0 flex-1">
                          <span className={cn("block truncate text-[15px]", on ? "font-semibold" : "font-medium")}>{row.title ?? t(row.item.label)}</span>
                          {!!query.trim() && <span className="block truncate text-xs text-muted-foreground">{row.sub ?? t(row.href ? pageLabel(groups, row.item.href) : row.group.label)}</span>}
                        </span>
                        {count > 0 && <span className="rounded-full bg-destructive px-2 py-0.5 text-[11px] font-bold leading-4 text-destructive-foreground ltr-nums">{countLabel(count)}</span>}
                        {on && <CornerDownLeft className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block rtl:-scale-x-100" aria-hidden />}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="hidden shrink-0 items-center gap-4 border-t px-5 py-2.5 text-xs text-muted-foreground sm:flex" aria-hidden>
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> {t("shell.keysMove")}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>Enter</Kbd> {t("shell.keysOpen")}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>Esc</Kbd> {t("shell.keysClose")}
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The menu name of a page (the line under a job says where it happens). */
function pageLabel(groups: NavGroup[], href: string): NavItem["label"] {
  return groups.flatMap((g) => g.items).find((i) => i.href === href)?.label ?? "shell.findPage";
}

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded-md border bg-muted px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 ltr-nums">{children}</kbd>;
}

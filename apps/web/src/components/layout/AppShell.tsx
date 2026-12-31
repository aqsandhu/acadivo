"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, Search, WifiOff } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor, isForeignPath } from "@/lib/auth/roles";
import { useSuperAdminAccess } from "@/lib/auth/superAdminAccess";
import { useStaffDuties } from "@/lib/auth/staffDuties";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { Role } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toaster";
import { areaFor, AREA } from "@/lib/areas";
import { Skeleton } from "@/components/ui/skeleton";
import { LogoMark, SchoolMark } from "./Logo";
import { LanguageToggle, ThemeToggle } from "./ThemeToggle";
import { NotificationBell } from "./NotificationBell";
import { UserMenuButton } from "./UserMenuButton";
import { useDeferredImport } from "@/lib/lazy";
import { bottomBarItems, currentItem, isActive, visibleGroups } from "./nav";
import { Sidebar } from "./Sidebar";
import { linkTarget, RouteProgress } from "./RouteProgress";
import { countLabel, rememberPage, useBadges, type Badges } from "./shell-state";

function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}


/**
 * Account menu. The Radix dropdown is not in the first-load bundle: it loads when the browser
 * is idle, or at once on hover / focus / tap (see lib/lazy.ts).
 */
function UserMenu() {
  const { user } = useAuth();
  const [Dropdown, load] = useDeferredImport(() => import("./UserMenuDropdown").then((m) => m.UserMenuDropdown));
  const [openOnLoad, setOpenOnLoad] = useState(false);
  if (!user) return null;
  if (Dropdown) return <Dropdown defaultOpen={openOnLoad} />;
  return (
    <UserMenuButton
      aria-haspopup="menu"
      aria-expanded={false}
      onPointerEnter={load}
      onFocus={load}
      onClick={() => {
        setOpenOnLoad(true);
        load();
      }}
    />
  );
}

/** Phone tab bar: the four everyday pages of this person and "Menu". */
function MobileBottomNav({ role, badges, menuOpen, onMenu, onMenuIntent }: { role: Role; badges: Badges; menuOpen: boolean; onMenu: () => void; onMenuIntent: () => void }) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  const { user } = useAuth();
  const items = bottomBarItems(role, user?.permissions);
  // Unread messages show on "Menu" when Messages is not in the bar itself (the bell already counts notifications).
  const messagesInMenu = !items.some((i) => i.badge === "messages") && visibleGroups(role, user?.permissions).some((g) => g.items.some((i) => i.badge === "messages"));
  const elsewhere = messagesInMenu ? badges.messages : 0;
  const cell = "group relative flex h-16 w-full flex-col items-center justify-center gap-0.5 px-0.5 text-[12.5px] font-medium leading-4 outline-none rtl:text-[13px]";
  const pill = "relative flex h-7 w-[52px] items-center justify-center rounded-full transition-colors duration-200 group-focus-visible:ring-2 group-focus-visible:ring-ring [&_svg]:h-6 [&_svg]:w-6";
  const bubble = "absolute -top-1 start-[calc(50%+6px)] flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-card bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground ltr-nums";
  return (
    <nav data-toast-avoid aria-label={t("common.menu")} className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden no-print">
      {/* One cell per link + "Menu": a driver's two links fill the bar instead of hugging one side. */}
      <ul className="mx-auto grid max-w-2xl" style={{ gridTemplateColumns: `repeat(${items.length + 1}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = !menuOpen && isActive(pathname, item.href);
          const Icon = item.icon;
          const area = AREA[areaFor(item.href)];
          const count = item.badge ? badges[item.badge] : 0;
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={cn(cell, active ? "text-foreground" : "text-muted-foreground")}>
                <span className={cn(pill, active ? cn(area.soft, area.text) : "group-active:bg-muted")}>
                  <Icon strokeWidth={active ? 2.25 : 1.9} aria-hidden />
                  {count > 0 && <span className={bubble}>{countLabel(count)}</span>}
                </span>
                <span className={cn("max-w-full truncate", active && "font-semibold")}>{t(item.short ?? item.label)}</span>
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={onMenu}
            onPointerDown={onMenuIntent}
            onFocus={onMenuIntent}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            data-testid="bottom-menu"
            className={cn(cell, menuOpen ? "text-foreground" : "text-muted-foreground")}
          >
            <span className={cn(pill, menuOpen ? "bg-primary/[.12] text-primary dark:bg-primary/[.18]" : "group-active:bg-muted")}>
              <Menu strokeWidth={menuOpen ? 2.25 : 1.9} aria-hidden />
              {elsewhere > 0 && <span className={bubble}>{countLabel(elsewhere)}</span>}
            </span>
            <span className={cn("max-w-full truncate", menuOpen && "font-semibold")}>{t("common.menu")}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

/**
 * Shown while the session is being checked: the outline of the page that is about to appear
 * (side menu, top bar, a heading and cards) instead of a lonely spinner.
 */
function ShellSkeleton({ label }: { label: string }) {
  return (
    <div className="min-h-dvh" role="status" aria-busy="true" data-testid="shell-loading">
      <span className="sr-only">{label}</span>
      <div className="fixed inset-y-0 start-0 hidden w-[272px] flex-col gap-3 border-e border-border/70 bg-sidebar p-4 lg:flex" aria-hidden>
        <div className="flex items-center gap-2.5 pb-2">
          <LogoMark size={36} />
          <Skeleton className="h-4 w-28" />
        </div>
        <Skeleton className="h-11 rounded-xl" />
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-1">
            <Skeleton className="h-[30px] w-[30px] rounded-[9px]" />
            <Skeleton className="h-3.5" style={{ width: `${46 + ((i * 17) % 34)}%` }} />
          </div>
        ))}
      </div>
      <div className="lg:ps-[272px]" aria-hidden>
        <div className="flex h-14 items-center gap-3 border-b border-border/60 px-4 rtl:h-[62px] lg:h-16 lg:px-8 rtl:lg:h-16">
          <span className="lg:hidden">
            <LogoMark size={32} />
          </span>
          <Skeleton className="h-4 w-36" />
          <Skeleton className="ms-auto h-9 w-9 rounded-full" />
        </div>
        <div className="page-container space-y-5">
          <div className="flex items-center gap-3.5">
            <Skeleton className="h-12 w-12 rounded-[14px]" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-6 w-48 max-w-[60%]" />
              <Skeleton className="h-3.5 w-72 max-w-[85%]" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
      {label && <p className="fixed inset-x-0 bottom-24 mx-auto w-fit max-w-[90vw] rounded-full border bg-card px-4 py-2 text-center text-sm text-muted-foreground shadow-soft lg:bottom-8">{label}</p>}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, status, unreachable } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const { t, tx, locale } = useI18n();
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const badges = useBadges();
  // A super admin's menu depends on their permission list: complete on every page, never half a menu first.
  const accessKnown = useSuperAdminAccess();
  // A teacher's "Canteen" link: only for the teachers who run the canteen.
  useStaffDuties();
  const [MenuSheet, loadMenu] = useDeferredImport(() => import("./MenuSheet").then((m) => m.MenuSheet));
  const [QuickSearch, loadSearch] = useDeferredImport(() => import("./QuickSearch").then((m) => m.QuickSearch));

  const wrongArea = !!user && isForeignPath(user.role, pathname);

  useEffect(() => {
    // Server unreachable at page load (bad signal, server restarting): stay here and retry
    // instead of throwing a signed-in user to the login page.
    if (status === "anonymous" && !unreachable) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, unreachable, router, pathname]);

  useEffect(() => {
    if (!unreachable) return;
    const retry = () => window.location.reload();
    const timer = window.setTimeout(retry, 15_000);
    window.addEventListener("online", retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [unreachable]);

  useEffect(() => {
    if (wrongArea && user) router.replace(`${homeFor(user.role)}?denied=1`);
  }, [wrongArea, user, router]);

  const toast = useToast();
  // No internet: a tap on a link would end on the browser's own "no connection" page and lose this
  // one (with anything typed on it). Stay here and say why; the page opens once they are back online.
  useEffect(() => {
    if (online) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || !linkTarget(e, window.location)) return;
      e.preventDefault();
      e.stopPropagation();
      toast.info(t("shell.offlineLinkTitle"), t("shell.offlineLinkBody"));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  // Sent back from another role's page (proxy or the redirect above): say why, once.
  useEffect(() => {
    if (status !== "authenticated" || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("denied") !== "1") return;
    toast.info(t("shell.deniedTitle"), t("shell.deniedBody"));
    url.searchParams.delete("denied");
    window.history.replaceState(window.history.state, "", url.pathname + (url.search || "") + url.hash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, pathname]);

  const signedIn = status === "authenticated" && !!user && !wrongArea;
  const groups = useMemo(() => (user ? visibleGroups(user.role, user.permissions) : []), [user]);
  const here = useMemo(() => currentItem(groups, pathname), [groups, pathname]);

  // A new page closes the menu and the search, and is remembered for "Opened recently".
  const userId = user?.id;
  const hereHref = here?.item.href;
  useEffect(() => {
    setMenu(false);
    setSearch(false);
    if (userId && hereHref) rememberPage(userId, hereHref);
  }, [pathname, userId, hereHref]);

  // Ctrl+K / ⌘K: find a page from anywhere.
  useEffect(() => {
    if (!signedIn) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        loadSearch();
        setMenu(false);
        setSearch((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [signedIn, loadSearch]);

  const openSearch = useCallback(() => {
    loadSearch();
    setSearch(true);
  }, [loadSearch]);
  const openMenu = useCallback(() => {
    loadMenu();
    setMenu(true);
  }, [loadMenu]);

  if (unreachable) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div role="alert" className="surface flex max-w-sm flex-col items-center gap-4 p-8 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-warning/15 text-[hsl(var(--warning-ink))]">
            <WifiOff className="h-8 w-8" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold">{t("shell.unreachableTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("shell.unreachableBody")}</p>
          <Button onClick={() => window.location.reload()}>{t("shell.retryNow")}</Button>
        </div>
      </div>
    );
  }

  if (!signedIn || !user || !accessKnown) return <ShellSkeleton label={wrongArea ? t("shell.wrongArea") : t("common.loading")} />;

  const schoolName = user.tenant?.name ?? (user.role === "SUPER_ADMIN" ? t("enums.role.SUPER_ADMIN") : null);
  // Phone top bar: where am I (page name), and under it whose school this is.
  const atHome = pathname === homeFor(user.role);
  const pageName = pathname === "/profile" ? t("nav.profile") : here && !atHome ? t(here.item.label) : null;
  const barTitle = pageName ?? schoolName ?? t("app.name");
  const barSub = pageName ? schoolName : tx(`enums.role.${user.role}`);
  const latin = (s: string | null | undefined) => locale === "ur" && !!s && !/[\u0600-\u06FF]/.test(s);
  const latinTitle = !pageName && latin(barTitle);

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:shadow-lift">
        {t("app.skipToContent")}
      </a>

      {/* Desktop side menu */}
      <aside className="fixed inset-y-0 start-0 z-40 hidden w-[272px] lg:block no-print">
        <Sidebar badges={badges} onSearch={openSearch} onSearchIntent={loadSearch} />
      </aside>

      <div className="lg:ps-[272px] print:!ps-0">
        <header className="sticky top-0 z-20 border-b border-border/60 bg-background/75 backdrop-blur-md no-print">
          {/* Urdu on phones: two Nastaliq lines need a little more room, or tall words lose their tops. */}
          <div className="flex h-14 items-center gap-1 px-3 rtl:h-[62px] sm:px-6 lg:h-16 lg:px-8 rtl:lg:h-16">
            <Link href={homeFor(user.role)} aria-label={t("shell.goHome")} className="me-1.5 shrink-0 rounded-xl lg:hidden">
              <SchoolMark logo={user.tenant?.logo} size={34} />
            </Link>
            <div className="min-w-0 flex-1 lg:hidden">
              {/* dir="auto": an English school name on an Urdu screen is cut at its end, not at its start. */}
              {/* A page name is one line with the school under it. On the home screen a long school name takes two short lines instead of being cut ("Allama Iqbal Pu…"). */}
              <p
                dir="auto"
                className={cn(
                  "font-display font-semibold rtl:text-right",
                  // A Latin-script name on an Urdu screen keeps Latin line spacing (the roomy Nastaliq spacing pulled its two lines apart).
                  latinTitle && "ltr-nums",
                  pageName ? "truncate text-[15px] leading-tight" : cn("line-clamp-2 text-balance", barTitle.length > 16 ? "text-[13px] leading-[1.2]" : "text-[15px] leading-tight")
                )}
              >
                {barTitle}
              </p>
              {/* With a two-line school name the role word goes: the home screen greets the person by name anyway. */}
              {/* Under a page name the school is one line, cut at its end: two lines pushed the page name out of the bar. */}
              {barSub && (pageName || barTitle.length <= 16) && (
                <p dir="auto" className={cn("truncate text-[11.5px] leading-[1.2] text-muted-foreground rtl:text-right", !pageName && "rtl:text-[12.5px]")}>
                  {barSub}
                </p>
              )}
            </div>
            <div className="hidden min-w-0 flex-1 lg:block">{schoolName && <p className="truncate text-sm font-semibold text-muted-foreground">{schoolName}</p>}</div>
            <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
              <Button variant="ghost" size="icon" className="lg:hidden" onClick={openSearch} onPointerEnter={loadSearch} onFocus={loadSearch} aria-label={t("shell.findPage")} aria-haspopup="dialog" data-testid="topbar-search">
                <Search className="!h-5 !w-5" />
              </Button>
              <LanguageToggle compact className="h-11 min-w-11 px-2 sm:px-2.5" />
              {/* On phones the light/dark switch lives in the Menu sheet, so the bar stays calm. */}
              <ThemeToggle className="hidden sm:inline-flex" />
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
          {/* useSearchParams inside: its own Suspense keeps the rest of the bar out of it. */}
          <Suspense fallback={null}>
            <RouteProgress />
          </Suspense>
          {!online && (
            <div role="status" className="flex items-center justify-center gap-2 border-t border-warning/30 bg-warning/[.16] px-4 py-2 text-center text-[13px] font-medium text-[hsl(var(--warning-ink))]">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden /> {t("app.offline")}
            </div>
          )}
        </header>
        <main id="main" tabIndex={-1} className="outline-none">
          {children}
        </main>
      </div>

      <MobileBottomNav role={user.role} badges={badges} menuOpen={menu} onMenu={openMenu} onMenuIntent={loadMenu} />

      {MenuSheet && <MenuSheet open={menu} onOpenChange={setMenu} badges={badges} />}
      {QuickSearch && <QuickSearch open={search} onOpenChange={setSearch} badges={badges} />}
    </div>
  );
}

"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, MoreHorizontal, WifiOff, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission, homeFor, isForeignPath } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useApi, invalidate } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { pickNum } from "@/lib/api/normalize";
import type { Rec, Role } from "@/lib/api/types";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { SOCKET_EVENTS, useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { Logo, LogoMark, SchoolMark } from "./Logo";
import { LanguageToggle, ThemeToggle } from "./ThemeToggle";
import { NotificationBell } from "./NotificationBell";
import { UserMenuButton } from "./UserMenuButton";
import { useDeferredImport } from "@/lib/lazy";
import { isActive, mobileNav, NAV, type NavItem } from "./nav";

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


function useBadges() {
  const { unread } = useNotifications();
  const { user } = useAuth();
  // Only roles that have a Messages link (not super admin, driver or alumni) may read the count.
  const hasMessages = !!user && NAV[user.role].some((g) => g.items.some((i) => i.badge === "messages"));
  const msgs = useApi<Rec | number>(hasMessages ? E.communication.unreadMessages : null);
  useSocketEvent(SOCKET_EVENTS.MESSAGE_NEW, () => invalidate(E.communication.unreadMessages));
  const m = typeof msgs.data === "number" ? msgs.data : pickNum(msgs.data as Rec, "messages", "count", "unreadCount", "unread");
  return { notifications: unread, messages: m };
}

function NavLinks({ role, permissions, onNavigate }: { role: Role; permissions?: string[] | null; onNavigate?: () => void }) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  const badges = useBadges();
  return (
    <nav aria-label={t("common.menu")} className="space-y-6">
      {NAV[role].map((group) => {
        // Super admin: permission-gated items appear once the permission list has loaded.
        const items = group.items.filter((i) => !i.permission || role !== "SUPER_ADMIN" || (Array.isArray(permissions) && hasPermission(permissions, i.permission)));
        if (items.length === 0) return null;
        return (
          <div key={group.label}>
            <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted">{t(group.label)}</p>
            <ul className="space-y-0.5">
              {items.map((item) => {
                const active = isActive(pathname, item.href);
                const count = item.badge ? badges[item.badge] : 0;
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors",
                        active ? "bg-primary text-primary-foreground shadow-sm" : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                      )}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
                      {count > 0 && (
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold ltr-nums", active ? "bg-primary-foreground/20" : "bg-destructive text-destructive-foreground")}>
                          {count > 99 ? "99+" : count}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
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

function MobileBottomNav({ role, onMore }: { role: Role; onMore: () => void }) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  const { user } = useAuth();
  const perms = user?.permissions;
  const items: NavItem[] =
    role === "SUPER_ADMIN"
      ? NAV[role]
          .flatMap((g) => g.items)
          .filter((i) => i.mobile && (!i.permission || (Array.isArray(perms) && hasPermission(perms, i.permission))))
          .slice(0, 4)
      : mobileNav(role);
  return (
    <nav data-toast-avoid aria-label={t("common.menu")} className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden no-print">
      {/* One cell per link + "More": a driver's two links fill the bar instead of hugging one side. */}
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${items.length + 1}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={cn("flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium", active ? "text-primary" : "text-muted-foreground")}>
                <Icon className="h-5 w-5" aria-hidden />
                <span className="max-w-full truncate">{t(item.short ?? item.label)}</span>
              </Link>
            </li>
          );
        })}
        <li>
          <button type="button" onClick={onMore} className="flex w-full flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium text-muted-foreground">
            <MoreHorizontal className="h-5 w-5" aria-hidden />
            <span>{t("common.more")}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, status, unreachable } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const { t } = useI18n();
  const online = useOnline();
  const [drawer, setDrawer] = useState(false);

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

  // Sent back from another role's page (proxy or the redirect above): say why, once.
  const toast = useToast();
  useEffect(() => {
    if (status !== "authenticated" || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("denied") !== "1") return;
    toast.info(t("shell.deniedTitle"), t("shell.deniedBody"));
    url.searchParams.delete("denied");
    window.history.replaceState(window.history.state, "", url.pathname + (url.search || "") + url.hash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, pathname]);

  useEffect(() => setDrawer(false), [pathname]);

  if (unreachable) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div role="alert" className="flex max-w-sm flex-col items-center gap-4 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/15 text-[hsl(var(--warning-ink))]">
            <WifiOff className="h-7 w-7" aria-hidden />
          </span>
          <h1 className="text-xl font-bold">{t("shell.unreachableTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("shell.unreachableBody")}</p>
          <Button onClick={() => window.location.reload()}>{t("shell.retryNow")}</Button>
        </div>
      </div>
    );
  }

  if (status !== "authenticated" || !user || wrongArea) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <LogoMark size={48} />
          <Spinner className="py-0" label={wrongArea ? t("shell.wrongArea") : undefined} />
        </div>
      </div>
    );
  }

  const schoolName = user.tenant?.name ?? (user.role === "SUPER_ADMIN" ? t("enums.role.SUPER_ADMIN") : null);

  const sidebar = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 shrink-0 items-center justify-between px-5">
        <Link href={homeFor(user.role)} className="min-w-0">
          <Logo subtitle={schoolName} schoolLogo={user.tenant?.logo} />
        </Link>
        <button type="button" className="rounded-lg p-2 hover:bg-sidebar-accent lg:hidden" onClick={() => setDrawer(false)} aria-label={t("common.closeMenu")}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 pt-2">
        <NavLinks role={user.role} permissions={user.permissions} onNavigate={() => setDrawer(false)} />
      </div>
      <div className="border-t border-white/10 p-3">
        <Link href="/profile" className="flex items-center gap-3 rounded-lg p-2 hover:bg-sidebar-accent">
          <Avatar name={`${user.firstName} ${user.lastName}`} src={user.avatar} size={36} />
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">{`${user.firstName} ${user.lastName}`}</p>
            <p className="truncate text-xs text-sidebar-muted ltr-nums">{user.uniqueId}</p>
          </div>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:shadow-lift">
        {t("app.skipToContent")}
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-[264px] lg:block no-print">{sidebar}</aside>

      {/* Phone / tablet drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button type="button" aria-label={t("common.closeMenu")} className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 start-0 w-[86%] max-w-[300px] animate-in slide-in-from-left rtl:slide-in-from-right">{sidebar}</div>
        </div>
      )}

      <div className="lg:ps-[264px] print:!ps-0">
        <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur no-print">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-6">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label={t("common.openMenu")}>
              <Menu className="!h-5 !w-5" />
            </Button>
            <div className="lg:hidden">
              <SchoolMark logo={user.tenant?.logo} size={30} />
            </div>
            <div className="hidden min-w-0 flex-1 lg:block">
              {schoolName && <p className="truncate text-sm font-semibold text-muted-foreground">{schoolName}</p>}
            </div>
            <div className="ms-auto flex items-center gap-1">
              <LanguageToggle />
              <ThemeToggle />
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
          {!online && (
            <div role="status" className="flex items-center justify-center gap-2 bg-warning px-4 py-1.5 text-center text-xs font-medium text-warning-foreground">
              <WifiOff className="h-3.5 w-3.5" aria-hidden /> {t("app.offline")}
            </div>
          )}
        </header>
        <main id="main" tabIndex={-1} className="outline-none">
          {children}
        </main>
      </div>

      <MobileBottomNav role={user.role} onMore={() => setDrawer(true)} />
    </div>
  );
}

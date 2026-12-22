"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, Menu, MoreHorizontal, UserRound, WifiOff, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission, homeFor, roleForPath } from "@/lib/auth/roles";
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
import { Logo, LogoMark } from "./Logo";
import { LanguageToggle, ThemeToggle } from "./ThemeToggle";
import { NotificationBell } from "./NotificationBell";
import { mobileNav, NAV, type NavItem } from "./nav";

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

function isActive(pathname: string, href: string) {
  const base = href.split("?")[0]!;
  const isRoot = base.split("/").filter(Boolean).length === 1 && ["/super-admin", "/principal", "/admin", "/teacher", "/student", "/parent"].includes(base);
  return isRoot ? pathname === base : pathname === base || pathname.startsWith(`${base}/`);
}

function useBadges() {
  const { unread } = useNotifications();
  const { user } = useAuth();
  const msgs = useApi<Rec | number>(user && user.role !== "SUPER_ADMIN" ? E.communication.unreadMessages : null);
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

function UserMenu() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  const name = `${user.firstName} ${user.lastName}`.trim();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" aria-label={t("shell.userMenu")} className="flex items-center gap-2 rounded-full p-0.5 hover:bg-muted sm:rounded-lg sm:p-1.5 sm:pe-3">
          <Avatar name={name} src={user.avatar} size={34} />
          <span className="hidden min-w-0 text-start leading-tight lg:block">
            <span className="block max-w-[160px] truncate text-sm font-semibold">{name}</span>
            <span className="block text-xs text-muted-foreground">{t(`enums.role.${user.role}` as never)}</span>
          </span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className="z-50 min-w-[220px] rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lift animate-in fade-in zoom-in-95">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-xs text-muted-foreground ltr-nums">{user.uniqueId}</p>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild>
            <Link href="/profile" className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-muted">
              <UserRound className="h-4 w-4" /> {t("nav.profile")}
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => void logout()}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-destructive outline-none data-[highlighted]:bg-destructive/10"
          >
            <LogOut className="h-4 w-4" /> {t("nav.logout")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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
    <nav aria-label={t("common.menu")} className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden no-print">
      <ul className="grid grid-cols-5">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={cn("flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium", active ? "text-primary" : "text-muted-foreground")}>
                <Icon className="h-5 w-5" aria-hidden />
                <span className="max-w-full truncate">{t(item.label)}</span>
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
  const { user, status } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const { t } = useI18n();
  const online = useOnline();
  const [drawer, setDrawer] = useState(false);

  const owner = roleForPath(pathname);
  const wrongArea = !!user && !!owner && owner !== user.role;

  useEffect(() => {
    if (status === "anonymous") router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);

  useEffect(() => {
    if (wrongArea && user) router.replace(homeFor(user.role));
  }, [wrongArea, user, router]);

  useEffect(() => setDrawer(false), [pathname]);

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
          <Logo subtitle={schoolName} />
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

      <div className="lg:ps-[264px]">
        <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur no-print">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-6">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label={t("common.openMenu")}>
              <Menu className="!h-5 !w-5" />
            </Button>
            <div className="lg:hidden">
              <LogoMark size={30} />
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

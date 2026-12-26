"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Search } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { areaFor } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Logo } from "./Logo";
import { currentItem, isActive, isCollapsible, openGroupLabels, visibleGroups, type NavGroup } from "./nav";
import { countLabel, useStoredGroups, type Badges } from "./shell-state";

/** "⌘K" on Apple keyboards, "Ctrl K" elsewhere (known only in the browser). */
function useShortcutHint() {
  const [hint, setHint] = useState("Ctrl K");
  useEffect(() => {
    if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) setHint("⌘K");
  }, []);
  return hint;
}

function NavRow({ item, active, count }: { item: NavGroup["items"][number]; active: boolean; count: number }) {
  const { t } = useI18n();
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "group flex min-h-10 items-center gap-3 rounded-xl px-2 py-1.5 text-[14px] transition-colors duration-150",
          active ? "bg-primary/[.11] font-semibold text-foreground dark:bg-primary/[.16]" : "font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
        )}
      >
        <AreaIcon area={areaFor(item.href)} solid={active} size={30} className={cn("transition-transform duration-150", !active && "group-hover:scale-105")}>
          <Icon aria-hidden />
        </AreaIcon>
        <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
        {count > 0 && <span className="rounded-full bg-destructive px-2 py-0.5 text-[11px] font-bold leading-4 text-destructive-foreground ltr-nums">{countLabel(count)}</span>}
      </Link>
    </li>
  );
}

function NavGroups({ groups, badges }: { groups: NavGroup[]; badges: Badges }) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  const [stored, store] = useStoredGroups();
  const collapsible = isCollapsible(groups);
  const activeGroup = currentItem(groups, pathname)?.group.label ?? null;
  // The group of the current page opens by itself on arrival; it can still be folded until the next page.
  const [foldedActive, setFoldedActive] = useState<string | null>(null);
  useEffect(() => setFoldedActive(null), [pathname]);
  const open = openGroupLabels(groups, pathname, stored);
  if (foldedActive) open.delete(foldedActive);

  return (
    <nav aria-label={t("common.menu")} className="space-y-1">
      {groups.map((group, gi) => {
        const isOpen = open.has(group.label);
        const id = `nav-group-${gi}`;
        const hidden = isOpen ? 0 : group.items.reduce((n, i) => n + (i.badge ? badges[i.badge] : 0), 0);
        const heading = "flex min-h-9 w-full items-center gap-2 px-2 text-[11.5px] font-semibold text-sidebar-muted rtl:text-[13px] ltr:uppercase ltr:tracking-[0.08em]";
        return (
          <div key={group.label} className={cn(gi > 0 && "pt-2")}>
            {collapsible ? (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={id}
                onClick={() => {
                  if (group.label === activeGroup) setFoldedActive(isOpen ? group.label : null);
                  store(group.label, !isOpen);
                }}
                className={cn(heading, "rounded-lg text-start transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground")}
              >
                <span className="min-w-0 flex-1 truncate">{t(group.label)}</span>
                {hidden > 0 && <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden />}
                {!isOpen && <span className="font-medium normal-case tracking-normal opacity-70 ltr-nums">{group.items.length}</span>}
                <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform duration-200", !isOpen && "ltr:-rotate-90 rtl:rotate-90")} aria-hidden />
              </button>
            ) : (
              <p className={heading}>{t(group.label)}</p>
            )}
            <ul id={id} hidden={!isOpen} className="mt-0.5 space-y-0.5">
              {group.items.map((item) => (
                <NavRow key={item.href} item={item} active={isActive(pathname, item.href)} count={item.badge ? badges[item.badge] : 0} />
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** The desktop side menu: school, "Find a page", the pages in groups, and who is signed in. */
export function Sidebar({ badges, onSearch, onSearchIntent }: { badges: Badges; onSearch: () => void; onSearchIntent?: () => void }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const hint = useShortcutHint();
  const pathname = usePathname() ?? "";
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const readMore = useCallback(() => {
    const el = scroller.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 6);
  }, []);
  // The current page's link is always in view, clear of the fade (scroll padding), also after a group unfolds.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const show = () => {
      el.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
      readMore();
    };
    show();
    const timer = window.setTimeout(show, 350);
    if (typeof ResizeObserver === "undefined") return () => window.clearTimeout(timer);
    const ro = new ResizeObserver(readMore);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [pathname, readMore]);
  if (!user) return null;
  const groups = visibleGroups(user.role, user.permissions);
  const schoolName = user.tenant?.name ?? (user.role === "SUPER_ADMIN" ? t("enums.role.SUPER_ADMIN") : null);
  const name = `${user.firstName} ${user.lastName}`.trim();
  return (
    <div className="flex h-full flex-col border-e border-border/70 bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 shrink-0 items-center px-4">
        <Link href={homeFor(user.role)} className="min-w-0 rounded-xl">
          <Logo subtitle={schoolName} schoolLogo={user.tenant?.logo} />
        </Link>
      </div>
      <div className="shrink-0 px-3 pb-2">
        <button
          type="button"
          onClick={onSearch}
          onPointerEnter={onSearchIntent}
          onFocus={onSearchIntent}
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          data-testid="sidebar-search"
          data-quick-search-open
          className="flex h-11 w-full items-center gap-2.5 rounded-xl border border-border/80 bg-card px-3 text-start text-sm text-muted-foreground shadow-soft transition hover:border-primary/40 hover:text-foreground dark:shadow-none"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("shell.findPage")}</span>
          <kbd className="rounded-md border bg-muted px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 text-muted-foreground ltr-nums">{hint}</kbd>
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={readMore} className="h-full scroll-pb-14 scroll-pt-3 overflow-y-auto overscroll-contain px-3 pb-10 pt-1 [scrollbar-width:thin]">
          <NavGroups groups={groups} badges={badges} />
        </div>
        {/* The fade says "there is more below": it is not drawn at the end of the list, and never over the current page. */}
        <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-sidebar to-transparent transition-opacity", more ? "opacity-100" : "opacity-0")} aria-hidden />
      </div>
      <div className="shrink-0 border-t border-border/70 p-3">
        <Link href="/profile" className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-sidebar-accent">
          <Avatar name={name} src={user.avatar} size={38} />
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-xs text-sidebar-muted ltr-nums">{user.uniqueId}</p>
          </div>
        </Link>
      </div>
    </div>
  );
}

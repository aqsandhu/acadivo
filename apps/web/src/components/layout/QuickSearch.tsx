"use client";
/**
 * "Find a page" (Ctrl/⌘K, the side-menu field, the search button of the top bar).
 * Plain words in English, Roman Urdu or Urdu find a page of this person's own menu.
 * Loaded lazily by AppShell — see lib/lazy.ts.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { CornerDownLeft, Search, SearchX, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { areaFor } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { bottomBarItems, isActive, searchPages, visibleGroups, type NavGroup, type NavItem } from "./nav";
import { countLabel, readRecent, type Badges } from "./shell-state";

interface Row {
  item: NavItem;
  group: NavGroup;
}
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

  const sections = useMemo<Section[]>(() => {
    if (!user) return [];
    if (query.trim()) {
      const hits = searchPages(groups, query);
      return hits.length ? [{ title: t("shell.searchResults"), rows: hits.slice(0, 12) }] : [];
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
  }, [user, groups, query, recent, pathname, t]);

  const flat = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const active = Math.min(cursor, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  if (!user) return null;

  const go = (row: Row | undefined) => {
    if (!row) return;
    onOpenChange(false);
    router.push(row.item.href);
  };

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
                  <p className="mt-1 text-sm text-muted-foreground">{t("shell.searchNothingBody")}</p>
                </div>
              </div>
            ) : (
              sections.map((section, si) => (
                <div key={`${section.title}-${si}`} role="group" aria-label={section.title}>
                  <p className="px-3 pb-1 pt-3 text-[11.5px] font-semibold text-muted-foreground rtl:text-[13px] ltr:uppercase ltr:tracking-[0.08em]">{section.title}</p>
                  {section.rows.map((row) => {
                    index += 1;
                    const i = index;
                    const Icon = row.item.icon;
                    const on = i === active;
                    const count = row.item.badge ? badges[row.item.badge] : 0;
                    return (
                      <div
                        key={`${si}-${row.item.href}`}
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
                          <span className={cn("block truncate text-[15px]", on ? "font-semibold" : "font-medium")}>{t(row.item.label)}</span>
                          {!!query.trim() && <span className="block truncate text-xs text-muted-foreground">{t(row.group.label)}</span>}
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

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded-md border bg-muted px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 ltr-nums">{children}</kbd>;
}

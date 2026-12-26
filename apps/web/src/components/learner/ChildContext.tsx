"use client";
/** Parent area: which child is being viewed (remembered across pages and visits). */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { ApiError } from "@/lib/api/client";
import type { Rec } from "@/lib/api/types";
import { shown } from "@/lib/i18n/names";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { ScrollRow } from "@/components/ui/scroll-row";

const KEY = "acadivo.parent.child";

export interface Child {
  id: string;
  name: string;
  firstName: string;
  uniqueId?: string;
  avatar?: string | null;
  className?: string;
  sectionName?: string;
  relation?: string;
  raw: Rec;
}

interface Ctx {
  children: Child[];
  child: Child | null;
  setChildId: (id: string) => void;
  loading: boolean;
  error?: ApiError;
  reload: () => void;
  /** API base for the selected child, e.g. /parent/children/:id */
  base: string | null;
}

const ChildCtx = createContext<Ctx | null>(null);

export function toChild(c: Rec): Child {
  const first = String(c.firstName ?? c.user?.firstName ?? "");
  const last = String(c.lastName ?? c.user?.lastName ?? "");
  return {
    id: String(c.id ?? c.userId),
    name: `${first} ${last}`.trim(),
    firstName: first,
    uniqueId: (c.uniqueId ?? c.user?.uniqueId) as string | undefined,
    avatar: (c.avatar ?? c.user?.avatar) as string | null | undefined,
    className: c.class?.name as string | undefined,
    sectionName: c.section?.name as string | undefined,
    relation: c.relation as string | undefined,
    raw: c,
  };
}

export function ChildProvider({ children: node }: { children: ReactNode }) {
  const q = useApi<unknown>(E.parent.children);
  const kids = useMemo(() => asList<Rec>(q.data, "children").map(toChild), [q.data]);
  const [id, setId] = useState<string | null>(null);

  // ?child=<studentId> (e.g. from a notification) selects that child once per new link.
  const urlChild = useSearchParams()?.get("child") ?? null;
  const appliedUrlChild = useRef<string | null>(null);
  useEffect(() => {
    if (!kids.length) return;
    const fromUrl = urlChild && urlChild !== appliedUrlChild.current && kids.some((k) => k.id === urlChild) ? urlChild : null;
    if (fromUrl) appliedUrlChild.current = fromUrl;
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(KEY) : null;
    const pick = [fromUrl, id, saved].find((x) => x && kids.some((k) => k.id === x)) ?? kids[0]!.id;
    if (pick !== id) setId(pick);
  }, [kids, id, urlChild]);

  const setChildId = useCallback((v: string) => {
    setId(v);
    try {
      window.localStorage.setItem(KEY, v);
    } catch {
      /* private mode */
    }
  }, []);

  const child = kids.find((k) => k.id === id) ?? null;
  const value: Ctx = {
    children: kids,
    child,
    setChildId,
    loading: q.initialLoading,
    error: q.error,
    reload: () => void q.reload(),
    base: child ? E.parent.child(child.id) : null,
  };
  return <ChildCtx.Provider value={value}>{node}</ChildCtx.Provider>;
}

export function useChild(): Ctx {
  const c = useContext(ChildCtx);
  if (!c) throw new Error("useChild must be used inside ChildProvider");
  return c;
}

/** Pill switcher between children (hidden when there is only one). */
export function ChildSwitcher({ className }: { className?: string }) {
  const { t } = useI18n();
  const { children, child, setChildId } = useChild();
  if (children.length < 2) return null;
  return (
    <ScrollRow role="radiogroup" aria-label={t("family.child.choose")} className={cn("-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1 no-print", className)}>
      {children.map((k) => {
        const on = k.id === child?.id;
        return (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setChildId(k.id)}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-full border py-1 pe-4 ps-1 text-sm transition-colors",
              on ? "border-primary bg-primary text-primary-foreground shadow-soft" : "bg-card hover:bg-muted"
            )}
          >
            <Avatar name={k.name} src={k.avatar} size={30} className={on ? "bg-card ring-2 ring-primary-foreground/60" : undefined} />
            <span className="text-start leading-tight">
              <span className="block font-semibold">{k.firstName}</span>
              {k.className && <span className={cn("block text-[11px]", on ? "opacity-80" : "text-muted-foreground")}>{shown.clsSec(k.className, k.sectionName)}</span>}
            </span>
          </button>
        );
      })}
    </ScrollRow>
  );
}

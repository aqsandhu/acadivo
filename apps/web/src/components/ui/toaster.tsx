"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";

type Kind = "success" | "error" | "info";
interface Toast {
  id: number;
  kind: Kind;
  title: string;
  body?: string;
  onClick?: () => void;
}

interface ToastApi {
  success: (title: string, body?: string) => void;
  error: (title: string, body?: string) => void;
  info: (title: string, body?: string, onClick?: () => void) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Bottom bars that toasts must not cover (sticky Save bars, the phone tab bar): mark them with
 * `data-toast-avoid`. Returns the px offset from the viewport bottom above the highest one shown.
 */
export function toastBottomOffset(doc: Document = document): number | null {
  let top = Infinity;
  doc.querySelectorAll<HTMLElement>("[data-toast-avoid]").forEach((el) => {
    const r = el.getBoundingClientRect();
    const vh = doc.defaultView?.innerHeight ?? 0;
    // Shown, and sitting in the bottom part of the screen (a sticky bar above the phone tab bar too).
    if (r.height > 0 && r.width > 0 && r.top < vh && r.bottom > vh - 140 && r.top > vh * 0.5) top = Math.min(top, r.top);
  });
  if (!Number.isFinite(top)) return null;
  return Math.max(0, Math.round((doc.defaultView?.innerHeight ?? 0) - top)) + 12;
}

/**
 * A dialog or bottom sheet is open: its main button sits at the bottom (the whole width on phones, the end corner
 * on wide screens), exactly where toasts appear. Toasts then go to the top of the screen instead.
 */
export function toastOverDialog(doc: Document = document): boolean {
  return Array.from(doc.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).some((el) => el.dataset.state !== "closed" && el.getAttribute("aria-hidden") !== "true");
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const closeLabel = useI18n().t("common.close");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

  const push = useCallback(
    (kind: Kind, title: string, body?: string, onClick?: () => void) => {
      const id = ++seq.current;
      setToasts((ts) => [...ts.slice(-3), { id, kind, title, body, onClick }]);
      setTimeout(() => dismiss(id), kind === "error" ? 7000 : 4500);
    },
    [dismiss]
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (t, b) => push("success", t, b),
      error: (t, b) => push("error", t, b),
      info: (t, b, c) => push("info", t, b, c),
    }),
    [push]
  );

  // Lift the stack above a Save bar / tab bar while toasts are shown (measured, not guessed:
  // CSS :has() is not available on older phones' WebViews).
  const [bottom, setBottom] = useState<number | null>(null);
  const [onTop, setOnTop] = useState(false);
  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    const place = () => {
      setBottom(toastBottomOffset());
      setOnTop(toastOverDialog());
    };
    place();
    // A dialog may open or close while the toast is still up ("Saved" → the next form).
    const timer = setInterval(place, 250);
    return () => clearInterval(timer);
  }, [toasts]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        data-toast-place={onTop ? "top" : "bottom"}
        style={onTop ? undefined : bottom !== null ? { bottom } : undefined}
        className={cn(
          "pointer-events-none fixed inset-x-0 z-[100] flex flex-col items-center gap-2 px-3 sm:end-6 sm:start-auto sm:items-end sm:px-0",
          onTop ? "top-[calc(0.75rem+env(safe-area-inset-top))] sm:top-6" : "bottom-4 sm:bottom-6"
        )}
      >
        {toasts.map((t) => {
          const Icon = t.kind === "success" ? Check : t.kind === "error" ? AlertTriangle : Info;
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-[20px] border bg-popover py-2.5 pe-2 ps-3 text-popover-foreground shadow-lift animate-in fade-in duration-200",
                onTop ? "slide-in-from-top-3" : "slide-in-from-bottom-3",
                t.onClick && "cursor-pointer transition-colors hover:bg-muted/60"
              )}
              onClick={() => {
                if (t.onClick) {
                  t.onClick();
                  dismiss(t.id);
                }
              }}
            >
              <span
                aria-hidden
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]",
                  t.kind === "success" && "bg-success/[.14] text-[hsl(var(--success-ink))]",
                  t.kind === "error" && "bg-destructive/[.12] text-[hsl(var(--destructive-ink))]",
                  t.kind === "info" && "bg-primary/[.12] text-primary"
                )}
              >
                <Icon className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <div className="min-w-0 flex-1 py-0.5">
                <p className="text-sm font-semibold leading-snug">{t.title}</p>
                {t.body && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{t.body}</p>}
              </div>
              <button
                type="button"
                aria-label={closeLabel}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(t.id);
                }}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return (
    useContext(ToastContext) ?? {
      success: () => undefined,
      error: () => undefined,
      info: () => undefined,
    }
  );
}

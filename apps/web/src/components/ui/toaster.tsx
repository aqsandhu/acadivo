"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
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

export function ToastProvider({ children }: { children: ReactNode }) {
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
  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    setBottom(toastBottomOffset());
  }, [toasts]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        style={bottom !== null ? { bottom } : undefined}
        className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:end-6 sm:start-auto sm:items-end"
      >
        {toasts.map((t) => {
          const Icon = t.kind === "success" ? CheckCircle2 : t.kind === "error" ? XCircle : Info;
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2",
                t.onClick && "cursor-pointer hover:bg-muted/60"
              )}
              onClick={() => {
                if (t.onClick) {
                  t.onClick();
                  dismiss(t.id);
                }
              }}
            >
              <Icon
                aria-hidden
                className={cn(
                  "mt-0.5 h-5 w-5 shrink-0",
                  t.kind === "success" && "text-success",
                  t.kind === "error" && "text-destructive",
                  t.kind === "info" && "text-primary"
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{t.title}</p>
                {t.body && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{t.body}</p>}
              </div>
              <button
                type="button"
                aria-label="Dismiss"
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(t.id);
                }}
              >
                <X className="h-4 w-4" />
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

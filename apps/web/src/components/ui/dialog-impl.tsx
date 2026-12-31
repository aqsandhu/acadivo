"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { onQuietStep, stepBackQuietly } from "@/lib/hooks/quietHistory";

import type { ModalProps } from "./dialog";

/**
 * The phone's back button (and the browser's Back) closes the open dialog instead of leaving the page
 * and losing what was typed. Each open dialog owns one step of the browser history, marked with its id:
 *  - opening adds the step; Back removes it and we close the dialog (only the top one when nested);
 *  - closing by hand (X, Escape, outside tap) walks that step back first, then closes, so a page that
 *    tidies its address on close never races with the history;
 *  - a dialog taken away by its page (after Save) has its left-over step removed a moment later, unless
 *    the page has already moved on; a left-over step met later is skipped;
 *  - a step back that we ask for ourselves (closing by hand, tidying) is a "quiet" one: the framework's
 *    router does not hear of it and so cannot drop a page that is still loading (lib/hooks/quietHistory.ts).
 */
const HISTORY_FLAG = "acadivoDialog";
type LiveDialog = { id: string; close: () => void };
const live: LiveDialog[] = [];
let listening = false;
/** settle() asked for a step back that has not arrived yet (history moves are asynchronous). */
let tidying = false;

const topFlag = (): string | undefined => {
  const f = (window.history.state as Record<string, unknown> | null)?.[HISTORY_FLAG];
  return typeof f === "string" ? f : undefined;
};
const isLive = (id: string | undefined) => !!id && live.some((d) => d.id === id);

/** Remove a history step whose dialog is gone. */
function settle() {
  const flag = topFlag();
  if (flag && !isLive(flag)) {
    tidying = true;
    stepBackQuietly();
  }
}

function claimStep(id: string) {
  const flag = topFlag();
  if (flag === id) return;
  const state = { ...(window.history.state as object | null), [HISTORY_FLAG]: id };
  // A step left by a dialog that has just gone (form saved, "done" sheet opens) is taken over, not stacked upon.
  if (flag && !isLive(flag)) window.history.replaceState(state, "");
  else window.history.pushState(state, "");
}

function onPopState() {
  const flag = topFlag();
  if (tidying) {
    // Our own tidying, not the user's Back: a dialog that opened meanwhile (the "saved" sheet after
    // a form) stays open and gets its step again.
    tidying = false;
    const top = live[live.length - 1];
    if (top && flag !== top.id) claimStep(top.id);
    else if (!top) settle();
    return;
  }
  if (flag && !isLive(flag)) return void window.history.back();
  // Everything opened after the dialog that owns this step (or every dialog, when the step is the page's own) closes.
  const keep = flag ? live.findIndex((d) => d.id === flag) : -1;
  const closing = live.slice(keep + 1);
  for (const d of closing.reverse()) d.close();
  // A form that refused to close (unsaved text) keeps its dialog: give it its step back.
  if (closing.length) {
    window.setTimeout(() => {
      const top = live[live.length - 1];
      if (top && closing.includes(top) && !topFlag()) claimStep(top.id);
    }, 200);
  }
}

function useBackCloses(open: boolean, onOpenChange: (open: boolean) => void) {
  const id = React.useId();
  const closeRef = React.useRef(onOpenChange);
  closeRef.current = onOpenChange;
  React.useEffect(() => {
    if (!open) return;
    if (!listening) {
      window.addEventListener("popstate", onPopState);
      // Our own steps back are kept from the router (lib/hooks/quietHistory.ts) and arrive here.
      onQuietStep(onPopState);
      listening = true;
    }
    const me: LiveDialog = { id, close: () => closeRef.current(false) };
    live.push(me);
    claimStep(id);
    return () => {
      const i = live.indexOf(me);
      if (i >= 0) live.splice(i, 1);
      // Later, not now: React's strict mode re-opens at once, and a page may be navigating away.
      window.setTimeout(settle, 0);
    };
  }, [open, id]);
  /** Closed by hand: first step back in the history; the popstate handler then closes the dialog. */
  return React.useCallback(() => {
    if (topFlag() === id) stepBackQuietly();
    else closeRef.current(false);
  }, [id]);
}

/** Desktop: start typing at once in the first box. Phones keep the keyboard down until a box is tapped. */
function focusFirstField(e: Event) {
  if (typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: fine)").matches) return;
  const box = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
    "[data-dialog-body] input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]), [data-dialog-body] textarea:not([disabled])"
  );
  if (!box) return;
  e.preventDefault();
  box.focus();
}

const sizes = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" };

/** Accessible modal (Radix); on phones it slides up as a bottom sheet. Loaded lazily by Modal in dialog.tsx. */
export function RadixModal({ open, onOpenChange, title, description, children, footer, size = "md" }: ModalProps) {
  const { t, dir } = useI18n();
  const dismiss = useBackCloses(open, onOpenChange);
  // What had the focus when the dialog opened (the button that opened it). Radix only hands the focus
  // back to its own <Trigger>, which these dialogs do not use: without this a keyboard user was left
  // at the top of the page after Esc.
  const opener = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => (o ? onOpenChange(true) : dismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[hsl(var(--shadow-color)/0.45)] backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          dir={dir}
          onOpenAutoFocus={(e) => {
            const el = document.activeElement;
            opener.current = el instanceof HTMLElement && el !== document.body ? el : null;
            focusFirstField(e);
          }}
          onCloseAutoFocus={(e) => {
            const el = opener.current;
            opener.current = null;
            if (!el?.isConnected) return;
            e.preventDefault();
            el.focus({ preventScroll: true });
          }}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-full flex-col rounded-t-3xl border bg-card text-card-foreground shadow-lift outline-none",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-bottom-8 data-[state=closed]:fade-out-0",
            "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[88vh] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:data-[state=open]:zoom-in-95 sm:data-[state=open]:slide-in-from-bottom-0",
            sizes[size]
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-display text-lg font-semibold leading-tight">{title}</DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">{description}</DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">{typeof title === "string" ? title : ""}</DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close className="rounded-xl p-2.5 -m-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("common.close")}>
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </div>
          <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-col-reverse gap-2 border-t px-5 py-3 sm:flex-row sm:justify-end">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

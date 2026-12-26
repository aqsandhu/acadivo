"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

const FLAG = "acadivoUnsaved";
const onGuardStep = () => !!(window.history.state as Record<string, unknown> | null)?.[FLAG];

type Target = { kind: "href"; href: string } | { kind: "back" } | { kind: "fn"; go: () => void };

export interface UnsavedGuardOptions {
  /** True while the page holds work that is not saved yet. */
  when: boolean;
  /** Saves the work; resolves true when it is stored. Without it the sheet only offers "leave" and "stay". */
  onSave?: () => Promise<boolean>;
  /** Heading of the question, e.g. "Attendance is not saved". */
  title?: ReactNode;
  /** One line under it, e.g. "3 students changed". */
  body?: ReactNode;
}

/**
 * Asks "Save first?" before unsaved work is left behind: on a link inside the app, on the
 * browser / phone back button and when the tab is closed or reloaded (the browser's own question).
 * Render `dialog` once on the page; wrap in-page switches (another class chip) in `guard(go)`.
 */
export function useUnsavedGuard({ when, onSave, title, body }: UnsavedGuardOptions) {
  const { t, dir } = useI18n();
  const router = useRouter();
  const [target, setTarget] = useState<Target | null>(null);
  const [saving, setSaving] = useState(false);
  const whenRef = useRef(when);
  whenRef.current = when;
  /** True while the top of the browser history is the extra step this hook added. */
  const onStep = useRef(false);
  /** Set while we leave on purpose, so our own navigation is not questioned again. */
  const leaving = useRef(false);

  // Closing or reloading the tab: only the browser may ask.
  useEffect(() => {
    if (!when) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [when]);

  // Links inside the app (bottom bar, sidebar, cards) do not fire beforeunload.
  useEffect(() => {
    if (!when) return;
    const h = (e: MouseEvent) => {
      if (leaving.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget({ kind: "href", href: url.pathname + url.search + url.hash });
    };
    document.addEventListener("click", h, true);
    return () => document.removeEventListener("click", h, true);
  }, [when]);

  // Back button: one extra history step catches it while there is unsaved work.
  useEffect(() => {
    onStep.current = onGuardStep();
    if (when && !onStep.current) {
      window.history.pushState({ ...(window.history.state as object | null), [FLAG]: true }, "");
      onStep.current = true;
    }
  }, [when]);
  useEffect(() => {
    const h = () => {
      if (onGuardStep()) {
        onStep.current = true;
        return;
      }
      const wasOnStep = onStep.current;
      onStep.current = false;
      if (!wasOnStep || leaving.current) return;
      // Our extra step was just taken away by "back".
      if (whenRef.current) setTarget({ kind: "back" });
      // Nothing unsaved any more: the step was ours, so go on to where "back" was meant to lead.
      else window.history.back();
    };
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, []);

  const go = useCallback(
    (to: Target) => {
      setTarget(null);
      if (to.kind === "fn") return to.go();
      leaving.current = true;
      if (to.kind === "back") window.history.back();
      // The new page takes the place of our extra step, so "back" from there needs one press.
      else if (onStep.current) router.replace(to.href);
      else router.push(to.href);
      window.setTimeout(() => (leaving.current = false), 1500);
    },
    [router]
  );

  const stay = () => {
    if (target?.kind === "back" && whenRef.current && !onGuardStep()) {
      window.history.pushState({ ...(window.history.state as object | null), [FLAG]: true }, "");
      onStep.current = true;
    }
    setTarget(null);
  };

  const saveAndGo = async () => {
    if (!onSave || !target) return;
    setSaving(true);
    const ok = await onSave().catch(() => false);
    setSaving(false);
    if (ok) go(target);
    else stay();
  };

  /** For switches inside the page (another class, another exam): asks first when there is unsaved work. */
  const guard = useCallback((fn: () => void) => {
    if (whenRef.current) setTarget({ kind: "fn", go: fn });
    else fn();
  }, []);

  const dialog = (
    <Dialog.Root open={!!target} onOpenChange={(o) => !o && !saving && stay()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-[hsl(var(--shadow-color)/0.45)] backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content
          dir={dir}
          data-testid="unsaved-guard"
          className="fixed inset-x-0 bottom-0 z-[60] flex w-full flex-col gap-4 rounded-t-3xl border bg-card p-5 text-card-foreground shadow-lift outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-8 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:data-[state=open]:zoom-in-95 sm:data-[state=open]:slide-in-from-bottom-0"
        >
          <div className="flex items-start gap-3">
            <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-warning/[.16] text-[hsl(var(--warning-ink))]">
              <Save className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <Dialog.Title className="font-display text-lg font-semibold leading-snug">{title ?? t("common.unsaved.title")}</Dialog.Title>
              <Dialog.Description className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{body ?? t("common.unsaved.body")}</Dialog.Description>
            </div>
          </div>
          <div className="grid gap-2">
            {onSave && (
              <Button size="lg" loading={saving} onClick={() => void saveAndGo()} data-testid="unsaved-save">
                <Save /> {t("common.unsaved.save")}
              </Button>
            )}
            <Button size="lg" variant="outline" disabled={saving} onClick={stay} data-testid="unsaved-stay">
              {t("common.unsaved.stay")}
            </Button>
            <Button size="lg" variant="ghost" className="text-[hsl(var(--destructive-ink))]" disabled={saving} onClick={() => target && go(target)} data-testid="unsaved-leave">
              {t("common.unsaved.leave")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );

  return { dialog, guard };
}

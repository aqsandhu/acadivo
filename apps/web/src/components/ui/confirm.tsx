"use client";

import { useState, type ReactNode } from "react";
import { AlertTriangle, CircleHelp } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Modal } from "./dialog";

/** Ask before a destructive action. */
export function useConfirm() {
  const { t } = useI18n();
  const [state, setState] = useState<{ title: ReactNode; body?: ReactNode; danger?: boolean; confirmLabel?: string; cancelLabel?: string; canUndo?: boolean; resolve: (v: boolean) => void } | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = (opts: { title: ReactNode; body?: ReactNode; danger?: boolean; confirmLabel?: string; /** Use when the action itself is a "cancel" (e.g. "Keep order"), so the two buttons do not both say Cancel. */ cancelLabel?: string; /** The action can be reversed later (deactivate, hide results): do not say "cannot be undone". */ canUndo?: boolean }) =>
    new Promise<boolean>((resolve) => setState({ ...opts, resolve }));

  const close = (v: boolean) => {
    state?.resolve(v);
    setState(null);
    setBusy(false);
  };

  const danger = !!state?.danger;
  const dialog = (
    <Modal
      open={!!state}
      onOpenChange={(o) => !o && close(false)}
      title={
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]",
              danger ? "bg-destructive/[.12] text-[hsl(var(--destructive-ink))]" : "bg-primary/[.12] text-primary"
            )}
          >
            {danger ? <AlertTriangle className="h-5 w-5" /> : <CircleHelp className="h-5 w-5" />}
          </span>
          <span className="min-w-0">{state?.title ?? ""}</span>
        </span>
      }
      size="sm"
      // The safe way out comes first; the button that does the thing is last (on phones: at the bottom).
      footer={
        <>
          <Button data-testid="confirm-cancel" variant="outline" className="order-2 sm:order-none" onClick={() => close(false)}>
            {state?.cancelLabel ?? t("common.cancel")}
          </Button>
          <Button
            data-testid="confirm-accept"
            variant={danger ? "destructive" : "default"}
            loading={busy}
            className="order-1 sm:order-none"
            onClick={() => {
              setBusy(true);
              close(true);
            }}
          >
            {state?.confirmLabel ?? t("common.confirm")}
          </Button>
        </>
      }
    >
      {/* What will happen, in plain words; "cannot be undone" unless the caller says otherwise. */}
      <div className={cn("rounded-2xl px-4 py-3 text-[15px] leading-relaxed", danger ? "bg-destructive/[.06] text-foreground" : "bg-muted/60 text-foreground")}>{state?.body ?? t("common.cannotUndo")}</div>
      {/* The caller named the thing ("Class 5 – A"): still say that deleting is for good. */}
      {danger && state?.body && !state?.canUndo && <p className="mt-3 px-1 text-sm text-muted-foreground">{t("common.cannotUndo")}</p>}
    </Modal>
  );
  return { confirm, dialog };
}

"use client";

import { useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "./button";
import { Modal } from "./dialog";

/** Ask before a destructive action. */
export function useConfirm() {
  const { t } = useI18n();
  const [state, setState] = useState<{ title: ReactNode; body?: ReactNode; danger?: boolean; confirmLabel?: string; cancelLabel?: string; resolve: (v: boolean) => void } | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = (opts: { title: ReactNode; body?: ReactNode; danger?: boolean; confirmLabel?: string; /** Use when the action itself is a "cancel" (e.g. "Keep order"), so the two buttons do not both say Cancel. */ cancelLabel?: string }) =>
    new Promise<boolean>((resolve) => setState({ ...opts, resolve }));

  const close = (v: boolean) => {
    state?.resolve(v);
    setState(null);
    setBusy(false);
  };

  const dialog = (
    <Modal
      open={!!state}
      onOpenChange={(o) => !o && close(false)}
      title={state?.title ?? ""}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => close(false)}>
            {state?.cancelLabel ?? t("common.cancel")}
          </Button>
          <Button
            variant={state?.danger ? "destructive" : "default"}
            loading={busy}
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
      <p className="text-sm text-muted-foreground">{state?.body ?? t("common.cannotUndo")}</p>
    </Modal>
  );
  return { confirm, dialog };
}

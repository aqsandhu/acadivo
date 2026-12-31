"use client";
/**
 * Opening the drawer, and the plain notice every "take cash" screen shows while it is closed:
 * cash cannot be taken → one button "Open the drawer" (it opens right there, no detour).
 */
import { useState, type FormEvent } from "react";
import { Banknote, LockKeyhole } from "lucide-react";
import { api } from "@/lib/api/client";
import { useMutation } from "@/lib/api/hooks";
import { CASH, parseAmount, refreshCash } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toaster";
import type { CashSession } from "./types";

/** The float and an optional note; saving opens the drawer. */
export function OpenDrawerForm({ onOpened, autoFocus, formId = "open-drawer", hideSubmit }: { onOpened?: (s: CashSession) => void; autoFocus?: boolean; formId?: string; hideSubmit?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [float, setFloat] = useState("0");
  const [note, setNote] = useState("");
  const m = useMutation(() => api.post<CashSession>(CASH.open, { openingFloat: parseAmount(float), ...(note.trim() ? { note: note.trim() } : {}) }), {
    onSuccess: ({ data }) => {
      refreshCash();
      toast.success(t("cash.drawer.openedToast"));
      if (data) onOpened?.(data);
    },
    onError: (e) => {
      // Open already (another tab, the phone app): just show it.
      if (e.code === "CASH_DRAWER_ALREADY_OPEN") refreshCash();
    },
  });
  const bad = float.trim() !== "" && !/^[\d,\s]*(\.\d{0,2})?$/.test(float.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!m.pending && !bad) void m.run();
  };
  return (
    <form id={formId} onSubmit={submit} className="space-y-4" data-testid="open-drawer-form">
      <FormError message={m.error?.message} />
      <Field label={t("cash.drawer.floatLabel")} hint={t("cash.drawer.floatHint")} error={bad ? t("cash.drawer.floatBad") : m.fieldErrors.openingFloat}>
        <Input inputMode="decimal" autoFocus={autoFocus} value={float} onChange={(e) => setFloat(e.target.value)} onFocus={(e) => e.target.select()} className="h-14 font-display text-2xl font-semibold ltr-nums" />
      </Field>
      <Field label={t("cash.drawer.openNote")} optional>
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </Field>
      {!hideSubmit && (
        <Button type="submit" size="lg" loading={m.pending} className="w-full sm:w-auto" data-testid="open-drawer-submit">
          <Banknote /> {t("cash.drawer.open")}
        </Button>
      )}
    </form>
  );
}

export function OpenDrawerModal({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened?: (s: CashSession) => void }) {
  const { t } = useI18n();
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={t("cash.drawer.open")} description={t("cash.drawer.openWhy")}>
      <OpenDrawerForm
        autoFocus
        onOpened={(s) => {
          onOpened?.(s);
          onClose();
        }}
      />
    </Modal>
  );
}

/**
 * "Your cash drawer is closed": shown instead of a cash form (or above it) so nobody fills a
 * form that cannot be saved. `soft`: other ways of paying still work on this screen.
 */
export function DrawerClosedNotice({ soft, className, onOpened }: { soft?: boolean; className?: string; onOpened?: (s: CashSession) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <section role="status" data-testid="drawer-closed" className={cn("surface flex flex-wrap items-center gap-x-4 gap-y-3 border-warning/40 bg-warning/[.08] p-4 sm:p-5", className)}>
      <AreaIcon area="marigold" size={48}>
        <LockKeyhole />
      </AreaIcon>
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-display text-[17px] font-semibold leading-snug">{t("cash.gate.title")}</p>
        <p className="text-sm text-muted-foreground">{soft ? t("cash.gate.soft") : t("cash.gate.body")}</p>
      </div>
      <Button onClick={() => setOpen(true)} className="max-sm:w-full" data-testid="open-drawer">
        <Banknote /> {t("cash.drawer.open")}
      </Button>
      <OpenDrawerModal open={open} onClose={() => setOpen(false)} onOpened={onOpened} />
    </section>
  );
}

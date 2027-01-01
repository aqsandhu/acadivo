"use client";

/**
 * Manual grants (super admin, permission SUBSCRIPTIONS_MANAGE) — sales before a payment gateway
 * exists. Contract: docs/AI_AND_BILLING_CONTRACT.md → "Manual grants".
 *  - PaymentFields: the offline payment (method, reference, amount, date, note) shared by the
 *    school-plan grant and the Student AI grant
 *  - StudentAiPlans: list / grant / extend / end Student AI plans
 *  - PaymentsLedger: every payment for Acadivo plans (offline and online), with its receipt number, the
 *    receipt as PDF and "Take back" for a wrong one (docs/CASH_OFFICE_CONTRACT.md → Reversals)
 */
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Banknote, Building2, CheckCircle2, ChevronRight, Download, Plus, Receipt, Search, Sparkles, Undo2, XCircle } from "lucide-react";
import { ApiError, api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { AREA } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, dateInputToISO, todayISODate } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { MoreOptions, SchoolMark } from "@/app/(app)/super-admin/_parts";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";
import { PC, canAskReversal, type PlanPayment } from "@/lib/hooks/platformCash";
import { TakeBackModal } from "@/components/feature/platform-cash/PlanParts";

export const PAYMENT_METHODS = ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CASH", "CHEQUE", "OTHER"] as const;

// ── Offline payment ───────────────────────────────────────────────────────

export interface PaymentForm {
  record: boolean;
  method: string;
  reference: string;
  amount: string;
  paidAt: string;
  note: string;
}

export const emptyPayment = (amount = ""): PaymentForm => ({ record: false, method: "BANK_TRANSFER", reference: "", amount, paidAt: "", note: "" });

/** The `payment` object of a grant body, or undefined for a free / complimentary grant. */
export function paymentBody(p: PaymentForm): Rec | undefined {
  if (!p.record) return undefined;
  return {
    method: p.method,
    reference: p.reference.trim(),
    amount: Number(p.amount || 0),
    ...(p.paidAt ? { paidAt: dateInputToISO(p.paidAt) } : {}),
    ...(p.note.trim() ? { note: p.note.trim() } : {}),
  };
}

export function paymentReady(p: PaymentForm): boolean {
  return !p.record || (p.reference.trim().length >= 2 && p.amount !== "" && Number(p.amount) >= 0);
}

export function PaymentFields({ value, onChange, errors = {} }: { value: PaymentForm; onChange: (p: PaymentForm) => void; errors?: Record<string, string> }) {
  const { t, tx } = useI18n();
  const set = (k: keyof PaymentForm) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const err = (k: string) => errors[`payment.${k}`] ?? errors[k];
  return (
    <fieldset className={cn("rounded-2xl border transition-colors", value.record ? cn("border-area-marigold/35", AREA.marigold.wash) : "bg-card")} data-testid="payment-fields">
      <legend className="sr-only">{t("platform.grants.paymentTitle")}</legend>
      <label className="flex cursor-pointer items-start gap-3 p-4">
        <Checkbox checked={value.record} onChange={(e) => onChange({ ...value, record: e.target.checked })} aria-label={t("platform.grants.recordPayment")} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-semibold">
            <Banknote className={cn("h-[18px] w-[18px]", AREA.marigold.text)} aria-hidden /> {t("platform.grants.paymentReceived")}
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{value.record ? t("platform.grants.recordPayment") : t("platform.grants.complimentary")}</span>
        </span>
      </label>
      {value.record && (
        <div className="space-y-4 border-t border-area-marigold/20 p-4">
          {/* The order people say it in: how much, how it was paid, its number; the rest is optional. */}
          <Field label={t("platform.grants.amount")} error={err("amount")} className="max-w-xs">
            <Input type="number" min={0} inputMode="decimal" value={value.amount} onChange={set("amount")} className="h-12 text-lg font-semibold ltr-nums" />
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("platform.grants.method")}</p>
            <ChipGroup single label={t("platform.grants.method")} value={[value.method]} onChange={(v) => onChange({ ...value, method: v[0] ?? value.method })} options={PAYMENT_METHODS.map((m) => ({ value: m as string, label: tx(`enums.payment.${m}`) }))} />
            {err("method") && <p className="text-[13px] font-medium text-[hsl(var(--destructive-ink))]">{err("method")}</p>}
          </div>
          <FormGrid cols={2}>
            <Field label={t("platform.grants.reference")} hint={t("platform.grants.referenceHint")} error={err("reference")} className="sm:col-span-2">
              <Input value={value.reference} onChange={set("reference")} maxLength={100} className="ltr-nums" />
            </Field>
            <Field label={t("platform.grants.paidAt")} optional hint={t("platform.grants.paidAtHint")} error={err("paidAt")}>
              <DateField value={value.paidAt} max={todayISODate()} onChange={set("paidAt")} />
            </Field>
            <Field label={t("platform.grants.paymentNote")} optional error={err("note")}>
              <Input value={value.note} onChange={set("note")} maxLength={500} />
            </Field>
          </FormGrid>
        </div>
      )}
    </fieldset>
  );
}

/**
 * Run a grant; on 409 DUPLICATE_PAYMENT_REFERENCE ask whether the same reference really pays for
 * this one too (e.g. one transfer for two siblings) and send it again with allowDuplicateReference.
 */
export function useDuplicateAwareGrant() {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
  const send = async <R,>(post: (allowDuplicateReference: boolean) => Promise<R>): Promise<R> => {
    try {
      return await post(false);
    } catch (e) {
      if (e instanceof ApiError && e.code === "DUPLICATE_PAYMENT_REFERENCE") {
        const again = await confirm({ title: t("platform.grants.duplicateTitle"), body: t("platform.grants.duplicateBody"), confirmLabel: t("platform.grants.recordAgain") });
        if (again) return post(true);
      }
      throw e;
    }
  };
  return { send, dialog };
}

export function GrantWarnings({ warnings }: { warnings: string[] }) {
  const { t } = useI18n();
  if (warnings.length === 0) return null;
  return (
    <div role="status" className="rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-3 text-sm">
      <p className="font-semibold">{t("platform.grants.warnings")}</p>
      <ul className="mt-1 list-disc ps-5">
        {warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

// ── Student AI plans ─────────────────────────────────────────────────────

const STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", EXPIRED: "neutral", CANCELLED: "danger" };

function studentLabel(s?: Rec | null) {
  if (!s) return "—";
  return `${fullName(s)} · ${pickStr(s, "uniqueId")}`;
}

export function StudentAiPlans() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [qText, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [grantFor, setGrantFor] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<Rec | null>(null);
  const q = useApi<Rec[]>(E.superAdmin.studentAi, { page, limit: 20, q: qText || undefined, status: status || undefined });
  const stateOf = (r: Rec) => (r.active ? "ACTIVE" : r.status === "ACTIVE" ? "EXPIRED" : String(r.status));
  return (
    <div className="page-container">
      <PageHeader
        icon={<Sparkles />}
        title={t("platform.studentAi.title")}
        description={t("platform.studentAi.subtitle")}
        actions={
          <Button onClick={() => setGrantFor("")}>
            <Plus /> {t("platform.studentAi.grant")}
          </Button>
        }
      />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput value={qText} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("platform.studentAi.search")} className="lg:max-w-sm" />
        <ChipGroup
          single
          label={t("common.status")}
          value={[status]}
          onChange={(v) => { setStatus(v[0] ?? ""); setPage(1); }}
          options={[{ value: "", label: t("platform.studentAi.allStatuses") }, ...["ACTIVE", "EXPIRED", "CANCELLED"].map((s) => ({ value: s, label: tx(`platform.studentAi.status.${s}`) }))]}
        />
      </div>
      <DataTable
        rows={q.data ? asList<Rec>(q.data) : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        empty={
          <EmptyState
            area="violet"
            title={qText || status ? t("platform.studentAi.noneFound") : t("platform.studentAi.noneYet")}
            description={qText || status ? undefined : t("platform.studentAi.noneYetHint")}
            action={
              <Button onClick={() => setGrantFor("")}>
                <Plus /> {t("platform.studentAi.grant")}
              </Button>
            }
          />
        }
        columns={[
          {
            key: "student",
            header: t("platform.studentAi.student"),
            primary: true,
            cell: (r) => (
              <div className="flex items-center gap-3">
                <Avatar name={fullName(r.student as Rec)} size={36} />
                <div className="min-w-0">
                  <p className="font-medium ltr-nums [overflow-wrap:anywhere]">{studentLabel(r.student as Rec)}</p>
                  <p className="text-xs font-normal text-muted-foreground md:hidden">{pickStr(r, "school.name")}</p>
                </div>
              </div>
            ),
          },
          { key: "school", header: t("platform.schools.institute"), cell: (r) => pickStr(r, "school.name") || "—", mobileHidden: true },
          { key: "status", header: t("common.status"), trailing: true, cell: (r) => <Badge tone={STATUS_TONE[stateOf(r)] ?? "neutral"}>{tx(`platform.studentAi.status.${stateOf(r)}`)}</Badge> },
          { key: "period", header: t("platform.studentAi.period"), meta: true, cell: (r) => <span className="ltr-nums">{f.date(r.periodStart)} – {f.date(r.periodEnd)}</span> },
          { key: "usage", header: t("platform.studentAi.today"), cell: (r) => (r.active ? <span className="ltr-nums">{t("platform.studentAi.usage", { used: f.number(pickNum(r, "usedToday")), limit: f.number(pickNum(r, "dailyLimit")) })}</span> : <span className="text-muted-foreground" aria-label={t("platform.studentAi.noUsageEnded")}>—</span>), mobileHidden: true },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex flex-wrap justify-end gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setGrantFor(pickStr(r, "student.uniqueId", "studentId"))}>
                  {t("platform.studentAi.grant")}
                </Button>
                {r.active ? (
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(r)}>
                    <XCircle /> {t("platform.studentAi.revoke")}
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />
      {grantFor !== null && (
        <GrantStudentAiModal
          initialStudent={grantFor}
          onClose={() => setGrantFor(null)}
          onDone={(extended) => {
            toast.success(extended ? t("platform.studentAi.extended") : t("platform.studentAi.granted"));
            invalidate(E.superAdmin.studentAi, E.superAdmin.payments);
          }}
        />
      )}
      {revoke && <RevokeModal row={revoke} onClose={() => setRevoke(null)} />}
    </div>
  );
}

/** `payFirst`: opened from "Record a payment", so the payment box starts ticked. */
export function GrantStudentAiModal({ initialStudent, onClose, onDone, payFirst }: { initialStudent: string; onClose: () => void; onDone: (extended: boolean) => void; payFirst?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const [ref, setRef] = useState(initialStudent);
  const [lookupRef, setLookupRef] = useState(initialStudent);
  const look = useApi<Rec>(lookupRef ? E.superAdmin.studentAiLookup : null, { student: lookupRef });
  const info = look.data;
  const [months, setMonths] = useState("1");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PaymentForm>({ ...emptyPayment(), record: Boolean(payFirst) });
  const [warnings, setWarnings] = useState<string[]>([]);
  const { send, dialog } = useDuplicateAwareGrant();
  const plan = (info?.plan ?? {}) as Rec;
  const perDay = pickNum(plan, "dailyLimit");
  const student = (info?.student ?? null) as Rec | null;
  const current = (info?.subscription ?? null) as Rec | null;
  const notCurrent = student ? student.isCurrent === false : false;
  const m = useMutation(
    () =>
      send((allowDuplicateReference) =>
        api.post<Rec>(E.superAdmin.studentAiGrants, {
          student: String(student?.uniqueId ?? lookupRef).trim(),
          months: Number(months) || 1,
          ...(paymentBody(payment) ? { payment: paymentBody(payment) } : {}),
          ...(allowDuplicateReference ? { allowDuplicateReference: true } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        })
      ),
    {
      onSuccess: (r) => {
        const w = asList<string>(r.data?.warnings);
        onDone(Boolean(r.data?.extended));
        if (w.length) setWarnings(w);
        else onClose();
      },
    }
  );
  const [refMissing, setRefMissing] = useState(false);
  const find = () => {
    const id = ref.trim().toUpperCase();
    setRefMissing(id.length < 3);
    if (id.length >= 3) setLookupRef(id);
  };
  const done = warnings.length > 0;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.studentAi.grantTitle")}
      size="lg"
      footer={
        done ? (
          <Button onClick={onClose}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            {/* Until a student is found the one thing to do is "Find": no greyed-out main button to puzzle over. */}
            {student && (
              <Button loading={m.pending} disabled={notCurrent || !paymentReady(payment)} onClick={() => void m.run()} data-testid="grant-submit">
                <CheckCircle2 /> {t("platform.studentAi.grant")}
              </Button>
            )}
          </>
        )
      }
    >
      {dialog}
      <div className="space-y-4">
        <FormError message={m.error?.message ?? (look.error && lookupRef ? look.error.message : undefined)} />
        <GrantWarnings warnings={warnings} />
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            find();
          }}
        >
          <Field label={t("platform.studentAi.studentRef")} className="flex-1" error={refMissing ? t("platform.studentAi.refMissing") : undefined}>
            <Input value={ref} onChange={(e) => { setRef(e.target.value); setRefMissing(false); }} placeholder="STD-LHR001-0001" autoCapitalize="characters" spellCheck={false} className="ltr-nums" autoFocus={!initialStudent} />
          </Field>
          <Button type="submit" variant={student ? "outline" : "default"} className={refMissing ? "mb-6" : undefined} loading={look.loading && !!lookupRef}>
            <Search /> {t("platform.studentAi.find")}
          </Button>
        </form>
        {student && (
          <div className={cn("rounded-2xl border p-4 text-sm", AREA.violet.ring, AREA.violet.wash)} data-testid="grant-student">
            <p className="font-display text-base font-semibold ltr-nums">{studentLabel(student)}</p>
            <p className="text-muted-foreground">
              {pickStr(info, "school.name")}
              {pickStr(student, "className") ? ` · ${shown.clsSec(pickStr(student, "className"), pickStr(student, "sectionName"))}` : ""}
            </p>
            {asList<Rec>(info?.parents).length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("platform.studentAi.parents")}: {asList<Rec>(info?.parents).map((p) => `${fullName(p)} (${pickStr(p, "uniqueId")})`).join(", ")}
              </p>
            )}
            <p className="mt-2">
              <span className="font-medium">{t("platform.studentAi.currentPlan")}: </span>
              {current ? (
                <span className="ltr-nums">
                  {current.active ? t("platform.studentAi.status.ACTIVE") : t("platform.studentAi.status.EXPIRED")} · {f.date(current.periodEnd)} ·{" "}
                  {t("platform.studentAi.usage", { used: f.number(pickNum(current, "usedToday")), limit: f.number(pickNum(current, "dailyLimit")) })}
                </span>
              ) : (
                t("platform.studentAi.noPlan")
              )}
            </p>
            {current?.active ? <p className="mt-1 text-xs text-muted-foreground">{t("platform.studentAi.willExtend")}</p> : null}
            {notCurrent && <p className="mt-2 font-medium text-destructive">{t("platform.studentAi.notCurrent")}</p>}
            {plan.enabled === false && <p className="mt-2 text-warning">{t("platform.studentAi.disabled")}</p>}
          </div>
        )}
        {student && !notCurrent && !done && (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t("platform.schools.howLong")}</p>
              <ChipGroup single label={t("platform.schools.howLong")} value={["1", "3", "6", "12"].includes(months) ? [months] : []} onChange={(v) => setMonths(v[0] ?? months)} options={["1", "3", "6", "12"].map((n) => ({ value: n, label: t("platform.schools.monthsN", { n }) }))} />
            </div>
            <MoreOptions forceOpen={Boolean(m.fieldErrors.months)} defaultOpen={!["1", "3", "6", "12"].includes(months)}>
              <Field label={t("platform.studentAi.months")} error={m.fieldErrors.months} className="sm:max-w-xs">
                <Input type="number" min={1} max={24} value={months} onChange={(e) => setMonths(e.target.value)} />
              </Field>
            </MoreOptions>
            {perDay > 0 && (
              <p className="text-sm text-muted-foreground" data-testid="grant-daily-limit">
                {t("platform.studentAi.dailyLimitInfo", { n: f.number(perDay) })}
              </p>
            )}
            <PaymentFields value={payment} onChange={setPayment} errors={m.fieldErrors} />
            <Field label={t("platform.grants.note")} optional error={m.fieldErrors.note}>
              <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

function RevokeModal({ row, onClose }: { row: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const m = useMutation(() => api.post(E.superAdmin.studentAiRevoke(pickStr(row, "studentId", "student.id")), { reason: reason.trim() }), {
    onSuccess: () => {
      toast.success(t("platform.studentAi.revoked"));
      invalidate(E.superAdmin.studentAi);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.studentAi.revokeTitle")}
      description={t("platform.studentAi.revokeBody")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" loading={m.pending} disabled={reason.trim().length < 3} onClick={() => void m.run()}>
            {t("platform.studentAi.revoke")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm font-medium ltr-nums">{studentLabel(row.student as Rec)}</p>
        <FormError message={m.error?.message} />
        <Field label={t("platform.studentAi.reason")} error={m.fieldErrors.reason}>
          <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// ── Payments ledger ──────────────────────────────────────────────────────

type Period = "month" | "last" | "year" | "all" | "custom";

/** First and last day (yyyy-mm-dd, Pakistan time) of a period chip. */
function periodRange(p: Period): { from: string; to: string } {
  const today = todayISODate();
  const [y, m] = today.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (p === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (p === "last") {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(new Date(ly, lm, 0).getDate())}` };
  }
  if (p === "year") return { from: `${y}-01-01`, to: today };
  return { from: "", to: "" };
}

export function PaymentsLedger() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const params = useSearchParams();
  const urlStatus = (params?.get("status") ?? "").toUpperCase();
  const [qText, setQ] = useState(params?.get("q") ?? "");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [status, setStatus] = useState(["PENDING", "COMPLETED", "FAILED", "REVERSED"].includes(urlStatus) ? urlStatus : "");
  // Opened from a "payments waiting" reminder or a school's page: show every date, not only this month.
  const [period, setPeriod] = useState<Period>(urlStatus || params?.get("q") ? "all" : "month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [record, setRecord] = useState(params?.get("record") === "1");
  /** The payment a super admin is taking back (a wrong receipt is never deleted). */
  const [takeBack, setTakeBack] = useState<Rec | null>(null);
  const [pdfBusy, setPdfBusy] = useState("");
  /** "Taken back" is worded by the cash desk; the other states keep their words. */
  const statusLabel = (v: unknown) => (v === "REVERSED" ? t("platformCash.status.REVERSED") : tx(`platform.payments.status.${String(v)}`, String(v)));
  const receiptPdf = async (r: Rec) => {
    if (pdfBusy) return;
    setPdfBusy(String(r.id));
    try {
      await downloadFile(PC.receiptPdf(String(r.id)), `receipt-${pickStr(r, "receiptNumber") || String(r.id)}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPdfBusy("");
    }
  };
  // "From" typed after "To": read the two dates the other way round instead of showing an error.
  const range = period === "custom" ? (from && to && from > to ? { from: to, to: from } : { from, to }) : periodRange(period);
  const filters = {
    q: qText || undefined,
    kind: kind || undefined,
    method: method || undefined,
    status: status || undefined,
    from: range.from ? dateInputToISO(range.from) : undefined,
    to: range.to ? dateInputToISO(`${range.to}T23:59:59`) : undefined,
  };
  const q = useApi<Rec[]>(E.superAdmin.payments, { page, limit: 25, ...filters });
  // The total on top: the same filters, up to the 100 newest payments the API gives in one go.
  const sumQ = useApi<Rec[]>(E.superAdmin.payments, { page: 1, limit: 100, ...filters });
  const sum = useMemo(() => {
    const rows = asList<Rec>(sumQ.data).filter((r) => r.status === "COMPLETED");
    const add = (k?: string) => rows.filter((r) => !k || r.kind === k).reduce((a, r) => a + pickNum(r, "amount"), 0);
    return { total: add(), school: add("INSTITUTION"), student: add("STUDENT_AI"), count: rows.length };
  }, [sumQ.data]);
  const partial = (sumQ.meta?.total ?? 0) > asList<Rec>(sumQ.data).length;
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  const extra = (method ? 1 : 0) + (status ? 1 : 0) + (period === "custom" && (from || to) ? 1 : 0);
  const periodLabel: Record<Period, string> = { month: t("platform.payments.thisMonth"), last: t("platform.payments.lastMonth"), year: t("platform.payments.thisYear"), all: t("platform.payments.allTime"), custom: t("platform.payments.custom") };
  const filtered = Boolean(qText || kind || extra || period !== "month");
  const clear = () => {
    setQ("");
    setKind("");
    setMethod("");
    setStatus("");
    setPeriod("month");
    setFrom("");
    setTo("");
    setPage(1);
  };
  return (
    <div className="page-container">
      <PageHeader
        icon={<Receipt />}
        title={t("platform.payments.title")}
        description={t("platform.payments.subtitle")}
        actions={
          <Button onClick={() => setRecord(true)} data-testid="record-payment">
            <Plus /> {t("platform.dash.jobPayment")}
          </Button>
        }
      />

      <section className={cn("surface relative mb-5 overflow-hidden", AREA.marigold.wash)} data-testid="payments-total" aria-label={t("platform.payments.received")}>
        <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1.5", AREA.marigold.bar)} />
        <div className="flex flex-col gap-4 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <AreaIcon area="marigold" solid size={48}>
              <Banknote />
            </AreaIcon>
            <div>
              <p className="text-sm text-muted-foreground">
                {t("platform.payments.received")} · {periodLabel[period]}
              </p>
              {sumQ.initialLoading ? <Skeleton className="mt-1 h-10 w-40" /> : <p className="num-block font-display text-[32px] font-semibold leading-tight tracking-tight sm:text-[38px]">{f.money(sum.total)}</p>}
              <p className="mt-0.5 text-[13px] text-muted-foreground">{partial ? t("platform.payments.partialTotal", { n: f.number(sum.count) }) : t("platform.payments.countLine", { n: f.number(sum.count) })}</p>
            </div>
          </div>
          {sum.total > 0 && (
            <dl className="grid grid-cols-2 gap-x-8 gap-y-1 border-t pt-3 lg:border-s lg:border-t-0 lg:ps-8 lg:pt-0">
              {[
                { k: "INSTITUTION", v: sum.school },
                { k: "STUDENT_AI", v: sum.student },
              ].map((x) => (
                <div key={x.k}>
                  <dt className="text-xs text-muted-foreground">{tx(`platform.payments.kind.${x.k}`)}</dt>
                  <dd className="num-block font-display text-lg font-semibold">{f.money(x.v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="border-t px-5 py-3 sm:px-6">
          <ChipGroup
            single
            label={t("platform.analytics.period")}
            value={[period]}
            onChange={(v) => reset(setPeriod)((v[0] ?? "month") as Period)}
            options={(["month", "last", "year", "all", "custom"] as Period[]).map((p) => ({ value: p as string, label: periodLabel[p] }))}
            className="flex-nowrap overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] sm:flex-wrap [&::-webkit-scrollbar]:hidden [&>button]:shrink-0"
          />
          {period === "custom" && (
            <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
              {/* A date box shows only "mm/dd/yyyy" until filled: keep From / To visible above it. */}
              <label className="space-y-1 text-sm text-muted-foreground">
                <span>{t("platform.payments.from")}</span>
                <DateField value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} className="h-11" />
              </label>
              <label className="space-y-1 text-sm text-muted-foreground">
                <span>{t("platform.payments.to")}</span>
                <DateField value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="h-11" />
              </label>
            </div>
          )}
        </div>
      </section>

      <div className="mb-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput value={qText} onChange={reset(setQ)} placeholder={t("platform.payments.search")} className="lg:max-w-sm" />
          <ChipGroup
            single
            label={t("platform.payments.for")}
            value={[kind]}
            onChange={(v) => reset(setKind)(v[0] ?? "")}
            options={[{ value: "", label: t("platform.payments.allKinds") }, ...["INSTITUTION", "STUDENT_AI"].map((k) => ({ value: k, label: tx(`platform.payments.kind.${k}`) }))]}
          />
          <MoreOptions icon="filter" label={t("platform.ui.moreFilters")} count={extra} defaultOpen={Boolean(status)} className="lg:ms-auto [&>div]:lg:absolute [&>div]:lg:end-0 [&>div]:lg:z-20 [&>div]:lg:w-[26rem] lg:relative">
            <div className="surface grid gap-3 p-4 sm:grid-cols-2">
              <Select
                aria-label={t("platform.grants.method")}
                value={method}
                onChange={(e) => reset(setMethod)(e.target.value)}
                placeholder={t("platform.payments.allMethods")}
                options={PAYMENT_METHODS.map((m) => ({ value: m, label: tx(`enums.payment.${m}`) }))}
                className="h-11"
              />
              <Select
                aria-label={t("common.status")}
                value={status}
                onChange={(e) => reset(setStatus)(e.target.value)}
                placeholder={t("platform.payments.anyStatus")}
                options={["COMPLETED", "PENDING", "FAILED", "REVERSED"].map((x) => ({ value: x, label: statusLabel(x) }))}
                className="h-11"
              />
            </div>
          </MoreOptions>
        </div>
      </div>

      <DataTable
        rows={q.data ? asList<Rec>(q.data) : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        empty={
          <EmptyState
            area="marigold"
            title={filtered ? t("platform.payments.noneFound") : t("platform.payments.noneThisMonth")}
            description={filtered ? undefined : t("platform.payments.noneHint")}
            action={
              filtered ? (
                <Button variant="outline" onClick={clear}>
                  {t("platform.ui.clearFilters")}
                </Button>
              ) : (
                <Button onClick={() => setRecord(true)}>
                  <Plus /> {t("platform.dash.jobPayment")}
                </Button>
              )
            }
          />
        }
        columns={[
          {
            key: "for",
            header: t("platform.payments.for"),
            primary: true,
            cell: (r) => (
              // A floor for the name: "break anywhere" otherwise lets a narrow table squeeze it to one word a line.
              <div className="flex items-center gap-3 md:min-w-[230px]">
                <AreaIcon area={r.kind === "STUDENT_AI" ? "violet" : "marigold"} size={38}>
                  {r.kind === "STUDENT_AI" ? <Sparkles /> : <Building2 />}
                </AreaIcon>
                <div className="min-w-0">
                  <p className="font-medium [overflow-wrap:anywhere]">{pickStr(r, "school.name") || tx(`platform.payments.kind.${r.kind}`)}</p>
                  <p className="text-xs font-normal text-muted-foreground">
                    {tx(`platform.payments.kind.${r.kind}`)}
                    {r.tier ? ` · ${tx(`enums.plan.${r.tier}`)}` : ""}
                    {r.student ? <span className="ltr-nums"> · {studentLabel(r.student as Rec)}</span> : null}
                  </p>
                </div>
              </div>
            ),
          },
          { key: "when", header: t("platform.grants.paidAt"), meta: true, cell: (r) => f.date(r.paidAt ?? r.createdAt) },
          {
            key: "method",
            header: t("platform.grants.method"),
            meta: true,
            cell: (r) => (r.gateway === "OFFLINE" ? tx(`enums.payment.${r.method}`) : <Badge tone="info">{t("platform.payments.online")}</Badge>),
          },
          {
            key: "ref",
            header: t("platform.grants.reference"),
            mobileHidden: true,
            // The receipt number sits over the reference: one narrow column for both, so the name keeps its room.
            cell: (r) => (
              <span className="block font-mono text-xs ltr-nums">
                {pickStr(r, "receiptNumber") && (
                  <bdi className="block whitespace-nowrap font-semibold" title={t("platformCash.receipt.number")} data-testid="receipt-no">
                    {pickStr(r, "receiptNumber")}
                  </bdi>
                )}
                <bdi className="block text-muted-foreground [overflow-wrap:anywhere]">{pickStr(r, "reference") === pickStr(r, "receiptNumber") ? "" : pickStr(r, "reference") || (pickStr(r, "receiptNumber") ? "" : "—")}</bdi>
              </span>
            ),
          },
          { key: "by", header: t("platform.payments.recordedBy"), cell: (r) => (r.recordedBy ? fullName(r.recordedBy as Rec) : "—"), mobileHidden: true },
          {
            key: "amount",
            header: t("platform.grants.amount"),
            trailing: true,
            align: "end",
            cell: (r) => (
              <span className="inline-flex flex-col items-end gap-0.5">
                <b className={cn("font-display ltr-nums", r.status === "REVERSED" && "font-medium text-muted-foreground line-through")}>{f.money(pickNum(r, "amount"))}</b>
                {r.status !== "COMPLETED" && (
                  <Badge tone={r.status === "FAILED" || r.status === "REVERSED" ? "danger" : "warning"} data-testid={r.status === "REVERSED" ? "badge-reversed" : undefined}>
                    {statusLabel(r.status)}
                  </Badge>
                )}
              </span>
            ),
          },
          // Shown on its own only on wide screens: the everyday state stays a quiet tick.
          { key: "status", header: t("common.status"), mobileHidden: true, cell: (r) => (r.status === "COMPLETED" ? <Badge tone="quiet">{tx("platform.payments.status.COMPLETED")}</Badge> : <span className="text-muted-foreground">—</span>) },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) =>
              r.status === "COMPLETED" || r.status === "REVERSED" ? (
                <div className="flex flex-nowrap justify-end gap-1">
                  <Button size="icon-sm" variant="ghost" loading={pdfBusy === String(r.id)} onClick={() => void receiptPdf(r)} aria-label={t("platformCash.receipt.pdf")} title={t("platformCash.receipt.pdf")} data-testid="receipt-pdf">
                    {pdfBusy === String(r.id) ? null : <Download />}
                  </Button>
                  {canAskReversal(r as unknown as PlanPayment) && (
                    <Button size="icon-sm" variant="ghost" className="text-[hsl(var(--destructive-ink))] hover:bg-destructive/10 hover:text-[hsl(var(--destructive-ink))]" onClick={() => setTakeBack(r)} aria-label={t("platformCash.reversal.takeBack")} title={t("platformCash.reversal.takeBack")} data-testid="take-back">
                      <Undo2 />
                    </Button>
                  )}
                </div>
              ) : null,
          },
        ]}
      />
      {takeBack && (
        <TakeBackModal
          mode="now"
          payment={{
            id: String(takeBack.id),
            amount: pickNum(takeBack, "amount"),
            receiptNumber: pickStr(takeBack, "receiptNumber") || null,
            kind: takeBack.kind === "STUDENT_AI" ? "STUDENT_AI" : "INSTITUTION",
            school: takeBack.school ? { id: pickStr(takeBack, "school.id"), name: pickStr(takeBack, "school.name"), code: pickStr(takeBack, "school.code") } : null,
            student: takeBack.student ? { uniqueId: pickStr(takeBack, "student.uniqueId"), name: pickStr(takeBack, "student.name") || fullName(takeBack.student as Rec) } : null,
          }}
          also={[E.superAdmin.payments, E.superAdmin.studentAi, E.superAdmin.subscriptions, E.superAdmin.schools]}
          onClose={() => setTakeBack(null)}
        />
      )}
      {record && (
        <RecordPaymentModal
          onClose={() => setRecord(false)}
          onStudentDone={(extended) => {
            toast.success(extended ? t("platform.studentAi.extended") : t("platform.studentAi.granted"));
            invalidate(E.superAdmin.studentAi, E.superAdmin.payments);
          }}
        />
      )}
    </div>
  );
}

/**
 * "Record a payment": first say what the money is for. A school's plan opens that school's
 * payment form; a student's AI plan opens the grant form.
 */
function RecordPaymentModal({ onClose, onStudentDone }: { onClose: () => void; onStudentDone: (extended: boolean) => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [kind, setKind] = useState<"" | "INSTITUTION" | "STUDENT_AI">("");
  const [search, setSearch] = useState("");
  const schools = useApi<unknown>(kind === "INSTITUTION" ? E.superAdmin.schools : null, { limit: 8, search: search || undefined });
  const found = asList<Rec>(schools.data, "schools");
  if (kind === "STUDENT_AI") return <GrantStudentAiModal initialStudent="" payFirst onClose={onClose} onDone={onStudentDone} />;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t("platform.dash.jobPayment")} description={kind ? t("platform.payments.whichSchool") : t("platform.payments.whatFor")}>
      {kind === "" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { k: "INSTITUTION", icon: <Building2 />, area: "marigold", title: t("platform.payments.forSchool"), body: t("platform.payments.forSchoolHint") },
              { k: "STUDENT_AI", icon: <Sparkles />, area: "violet", title: t("platform.payments.forStudent"), body: t("platform.payments.forStudentHint") },
            ] as const
          ).map((x) => (
            <button
              key={x.k}
              type="button"
              data-testid={`pay-for-${x.k}`}
              onClick={() => setKind(x.k)}
              className="surface flex flex-col items-start gap-3 p-4 text-start transition duration-200 hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
            >
              <AreaIcon area={x.area} solid size={46}>
                {x.icon}
              </AreaIcon>
              <span>
                <span className="font-display block font-semibold">{x.title}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{x.body}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <SearchInput value={search} onChange={setSearch} placeholder={t("platform.broadcast.schoolsSearch")} className="max-w-none" />
          {schools.initialLoading ? (
            <Skeleton className="h-40" />
          ) : found.length === 0 ? (
            <EmptyState compact illustration="search" title={t("platform.schools.noneFound")} />
          ) : (
            <ul className="divide-y overflow-hidden rounded-2xl border" data-testid="pay-schools">
              {found.map((s) => (
                <li key={String(s.id)}>
                  <button type="button" onClick={() => router.push(`/super-admin/schools/${s.id}?pay=1`)} className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                    <SchoolMark name={s.name} code={s.code} logoUrl={s.logoUrl} size={38} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium [overflow-wrap:anywhere]">{String(s.name)}</span>
                      <span className="block text-xs text-muted-foreground">
                        <span className="ltr-nums">{String(s.code ?? "")}</span>
                        {s.city ? ` · ${String(s.city)}` : ""}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

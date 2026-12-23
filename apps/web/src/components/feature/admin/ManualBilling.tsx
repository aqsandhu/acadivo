"use client";

/**
 * Manual grants (super admin, permission SUBSCRIPTIONS_MANAGE) — sales before a payment gateway
 * exists. Contract: docs/AI_AND_BILLING_CONTRACT.md → "Manual grants".
 *  - PaymentFields: the offline payment (method, reference, amount, date, note) shared by the
 *    school-plan grant and the Student AI grant
 *  - StudentAiPlans: list / grant / extend / end Student AI plans
 *  - PaymentsLedger: every payment for Acadivo plans (offline and online)
 */
import { useState } from "react";
import { CheckCircle2, Plus, Receipt, Search, Sparkles, XCircle } from "lucide-react";
import { ApiError, api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { dateInputToISO, todayISODate } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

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
    <fieldset className="space-y-3 rounded-xl border p-4" data-testid="payment-fields">
      <legend className="px-1 text-sm font-semibold">{t("platform.grants.paymentTitle")}</legend>
      <label className="flex items-start gap-3 text-sm font-medium">
        <Checkbox checked={value.record} onChange={(e) => onChange({ ...value, record: e.target.checked })} aria-label={t("platform.grants.recordPayment")} />
        <span>{t("platform.grants.recordPayment")}</span>
      </label>
      {!value.record ? (
        <p className="text-xs text-muted-foreground">{t("platform.grants.complimentary")}</p>
      ) : (
        <FormGrid cols={2}>
          <Field label={t("platform.grants.method")} error={err("method")}>
            <Select value={value.method} onChange={set("method")} options={PAYMENT_METHODS.map((m) => ({ value: m, label: tx(`enums.payment.${m}`) }))} />
          </Field>
          <Field label={t("platform.grants.reference")} hint={t("platform.grants.referenceHint")} error={err("reference")}>
            <Input value={value.reference} onChange={set("reference")} maxLength={100} className="ltr-nums" />
          </Field>
          <Field label={t("platform.grants.amount")} error={err("amount")}>
            <Input type="number" min={0} inputMode="decimal" value={value.amount} onChange={set("amount")} className="ltr-nums" />
          </Field>
          <Field label={t("platform.grants.paidAt")} optional error={err("paidAt")}>
            <Input type="date" value={value.paidAt} max={todayISODate()} onChange={set("paidAt")} />
          </Field>
          <Field label={t("platform.grants.paymentNote")} optional error={err("note")} className="sm:col-span-2">
            <Input value={value.note} onChange={set("note")} maxLength={500} />
          </Field>
        </FormGrid>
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
    <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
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
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={qText} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("platform.studentAi.search")} />
        <div className="sm:w-48">
          <Select
            aria-label={t("common.status")}
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            placeholder={t("platform.studentAi.allStatuses")}
            options={["ACTIVE", "EXPIRED", "CANCELLED"].map((s) => ({ value: s, label: tx(`platform.studentAi.status.${s}`) }))}
            className="h-10"
          />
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
        columns={[
          { key: "student", header: t("platform.studentAi.student"), cell: (r) => <span className="ltr-nums">{studentLabel(r.student as Rec)}</span>, primary: true },
          { key: "school", header: t("platform.schools.institute"), cell: (r) => pickStr(r, "school.name") || "—", mobileHidden: true },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={STATUS_TONE[r.active ? "ACTIVE" : String(r.status)] ?? "neutral"}>{tx(`platform.studentAi.status.${r.active ? "ACTIVE" : r.status === "ACTIVE" ? "EXPIRED" : r.status}`)}</Badge> },
          { key: "period", header: t("platform.studentAi.period"), cell: (r) => <span className="ltr-nums">{f.date(r.periodStart)} – {f.date(r.periodEnd)}</span> },
          { key: "usage", header: t("platform.studentAi.today"), cell: (r) => (r.active ? <span className="ltr-nums">{t("platform.studentAi.usage", { used: f.number(pickNum(r, "usedToday")), limit: f.number(pickNum(r, "dailyLimit")) })}</span> : <span className="text-muted-foreground" aria-label={t("platform.studentAi.noUsageEnded")}>—</span>), mobileHidden: true },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end gap-1">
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

export function GrantStudentAiModal({ initialStudent, onClose, onDone }: { initialStudent: string; onClose: () => void; onDone: (extended: boolean) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [ref, setRef] = useState(initialStudent);
  const [lookupRef, setLookupRef] = useState(initialStudent);
  const look = useApi<Rec>(lookupRef ? E.superAdmin.studentAiLookup : null, { student: lookupRef });
  const info = look.data;
  const [months, setMonths] = useState("1");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PaymentForm>(emptyPayment());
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
  const find = () => setLookupRef(ref.trim().toUpperCase());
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
            <Button loading={m.pending} disabled={!student || notCurrent || !paymentReady(payment)} onClick={() => void m.run()} data-testid="grant-submit">
              <CheckCircle2 /> {t("platform.studentAi.grant")}
            </Button>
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
          <Field label={t("platform.studentAi.studentRef")} className="flex-1">
            <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="STD-LHR001-0001" autoCapitalize="characters" spellCheck={false} className="ltr-nums" />
          </Field>
          <Button type="submit" variant="outline" disabled={ref.trim().length < 3} loading={look.loading && !!lookupRef}>
            <Search /> {t("platform.studentAi.find")}
          </Button>
        </form>
        {student && (
          <div className="rounded-xl bg-muted/40 p-4 text-sm" data-testid="grant-student">
            <p className="font-semibold ltr-nums">{studentLabel(student)}</p>
            <p className="text-muted-foreground">
              {pickStr(info, "school.name")}
              {pickStr(student, "className") ? ` · ${pickStr(student, "className")}${pickStr(student, "sectionName") ? ` – ${pickStr(student, "sectionName")}` : ""}` : ""}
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
            <FormGrid cols={2}>
              <Field label={t("platform.studentAi.months")} error={m.fieldErrors.months}>
                <Input type="number" min={1} max={24} value={months} onChange={(e) => setMonths(e.target.value)} />
              </Field>
            </FormGrid>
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

export function PaymentsLedger() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [qText, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<Rec[]>(E.superAdmin.payments, {
    page,
    limit: 25,
    q: qText || undefined,
    kind: kind || undefined,
    method: method || undefined,
    from: from ? dateInputToISO(from) : undefined,
    to: to ? dateInputToISO(`${to}T23:59:59`) : undefined,
  });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  return (
    <div className="page-container">
      <PageHeader icon={<Receipt />} title={t("platform.payments.title")} description={t("platform.payments.subtitle")} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))]">
        <SearchInput value={qText} onChange={reset(setQ)} placeholder={t("platform.payments.search")} className="sm:max-w-none" />
        <Select
          aria-label={t("platform.payments.for")}
          value={kind}
          onChange={(e) => reset(setKind)(e.target.value)}
          placeholder={t("platform.payments.allKinds")}
          options={["INSTITUTION", "STUDENT_AI"].map((k) => ({ value: k, label: tx(`platform.payments.kind.${k}`) }))}
          className="h-10"
        />
        <Select
          aria-label={t("platform.grants.method")}
          value={method}
          onChange={(e) => reset(setMethod)(e.target.value)}
          placeholder={t("platform.payments.allMethods")}
          options={PAYMENT_METHODS.map((m) => ({ value: m, label: tx(`enums.payment.${m}`) }))}
          className="h-10"
        />
        {/* A date box shows only "mm/dd/yyyy" until filled: keep From / To visible beside it. */}
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="shrink-0">{t("platform.payments.from")}</span>
          <Input type="date" value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} className="h-10 min-w-0 flex-1" />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="shrink-0">{t("platform.payments.to")}</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="h-10 min-w-0 flex-1" />
        </label>
      </div>
      <DataTable
        rows={q.data ? asList<Rec>(q.data) : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "when", header: t("platform.grants.paidAt"), cell: (r) => f.date(r.paidAt ?? r.createdAt), primary: true },
          {
            key: "for",
            header: t("platform.payments.for"),
            cell: (r) => (
              <div className="min-w-0">
                <p className="font-medium">{tx(`platform.payments.kind.${r.kind}`)}{r.tier ? ` · ${tx(`enums.plan.${r.tier}`)}` : ""}</p>
                <p className="text-xs text-muted-foreground ltr-nums">
                  {pickStr(r, "school.name")}
                  {r.student ? ` · ${studentLabel(r.student as Rec)}` : ""}
                </p>
              </div>
            ),
          },
          { key: "amount", header: t("platform.grants.amount"), cell: (r) => <b className="ltr-nums">{f.money(pickNum(r, "amount"))}</b>, align: "end" },
          {
            key: "method",
            header: t("platform.grants.method"),
            cell: (r) => (r.gateway === "OFFLINE" ? tx(`enums.payment.${r.method}`) : <Badge tone="info">{t("platform.payments.online")}</Badge>),
          },
          { key: "ref", header: t("platform.grants.reference"), cell: (r) => <span className="font-mono text-xs ltr-nums">{pickStr(r, "reference") || "—"}</span>, mobileHidden: true },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={r.status === "COMPLETED" ? "success" : r.status === "FAILED" ? "danger" : "warning"}>{tx(`platform.payments.status.${r.status}`, String(r.status))}</Badge> },
          { key: "by", header: t("platform.payments.recordedBy"), cell: (r) => (r.recordedBy ? fullName(r.recordedBy as Rec) : "—"), mobileHidden: true },
        ]}
      />
    </div>
  );
}

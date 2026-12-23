"use client";
/** Fee bills, installments and online payment for one student (student or parent). */
import { useEffect, useState } from "react";
import { CreditCard, Receipt, Wallet } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, num, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { ReceiptButton } from "./ReceiptButton";

const METHODS = ["JAZZCASH", "EASYPAYSA", "CARD"] as const;

/**
 * Until the school has a real payment gateway the API answers 501 GATEWAY_NOT_CONFIGURED.
 * Remember that for the session so the "Pay online" button is hidden instead of failing again.
 */
const PAY_OFF_KEY = "acadivo.onlinePayOff";
let payOffMemo = false;
export function onlinePayIsOff(): boolean {
  if (payOffMemo) return true;
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(PAY_OFF_KEY) === "1";
  } catch {
    return false;
  }
}
export function markOnlinePayOff(): void {
  payOffMemo = true;
  try {
    window.sessionStorage.setItem(PAY_OFF_KEY, "1");
  } catch {
    /* storage blocked: the in-memory flag still works */
  }
}
export function isGatewayOff(e: { status?: number; code?: string } | undefined | null): boolean {
  return !!e && (e.code === "GATEWAY_NOT_CONFIGURED" || e.status === 501);
}

export function FeesView({ path }: { path: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(path);
  const sum = (q.data?.summary ?? {}) as Rec;
  const records = asList<Rec>(q.data?.records);
  const payments = asList<Rec>(q.data?.payments);
  const [paying, setPaying] = useState<Rec | null>(null);
  const [payOff, setPayOff] = useState(false);
  useEffect(() => setPayOff(onlinePayIsOff()), []);

  if (q.error && !q.data) {
    return (
      <div className="surface">
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      </div>
    );
  }
  const loading = q.initialLoading;
  const next = sum.nextDue as Rec | null | undefined;
  return (
    <div className="space-y-6">
      <StatGrid cols={3}>
        <StatCard loading={loading} tone="rose" icon={<Wallet />} label={t("family.fees.outstanding")} value={f.money(pickNum(sum, "outstanding"))} hint={pickNum(sum, "overdueCount") ? t("family.fees.overdue", { n: f.number(pickNum(sum, "overdueCount")) }) : next ? t("family.fees.nextDue", { name: String(next.name ?? ""), date: f.date(next.dueDate) }) : undefined} />
        <StatCard loading={loading} icon={<Receipt />} label={t("family.fees.totalPaid")} value={f.money(pickNum(sum, "totalPaid"))} />
        <StatCard loading={loading} tone="blue" icon={<CreditCard />} label={t("family.fees.totalBilled")} value={f.money(pickNum(sum, "totalBilled"))} />
      </StatGrid>

      {payOff && (
        <p role="status" className="rounded-xl border border-info/40 bg-info/10 p-3 text-sm text-muted-foreground">
          {t("family.fees.onlineOff")}
        </p>
      )}
      <Panel title={t("family.fees.title")} bodyClassName="p-0">
        {loading ? (
          <div className="p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : records.length === 0 ? (
          <EmptyState compact title={t("family.fees.noBills")} />
        ) : (
          <ul className="divide-y">
            {records.map((r) => {
              const balance = num(r.balance);
              const open = r.status !== "PAID" && r.status !== "WAIVED" && balance > 0;
              const overdue = open && new Date(String(r.dueDate)).getTime() < Date.now();
              const inst = asList<Rec>(r.installments);
              return (
                <li key={String(r.id)} className="p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{pickStr(r, "feeStructure.name")}</p>
                      <p className={cn("text-sm text-muted-foreground", overdue && "text-destructive")}>
                        {t("common.dueDate")}: {f.date(r.dueDate)}
                        {r.feeStructure?.feeType ? ` · ${tx(`enums.feeType.${r.feeStructure.feeType}`)}` : ""}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                        <span>
                          {t("common.amount")}: <b className="ltr-nums">{f.money(num(r.finalAmount ?? r.amount))}</b>
                        </span>
                        {num(r.discountAmount) > 0 && (
                          <span>
                            {t("family.fees.discount")}: <span className="ltr-nums">−{f.money(num(r.discountAmount))}</span>
                          </span>
                        )}
                        {num(r.fineAmount) > 0 && (
                          <span>
                            {t("family.fees.fine")}: <span className="ltr-nums">+{f.money(num(r.fineAmount))}</span>
                          </span>
                        )}
                        {r.receiptNumber && <span>{t("family.fees.receiptNo", { no: String(r.receiptNumber) })}</span>}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <Badge tone={toneFor(overdue ? "OVERDUE" : String(r.status))}>{tx(`enums.feeStatus.${overdue ? "OVERDUE" : r.status}`)}</Badge>
                      {open && (
                        <p className="text-sm">
                          {t("family.fees.balance")}: <b className="ltr-nums">{f.money(balance)}</b>
                        </p>
                      )}
                      {open && !payOff && (
                        <Button size="sm" onClick={() => setPaying(r)}>
                          <CreditCard /> {t("family.fees.payNow")}
                        </Button>
                      )}
                    </div>
                  </div>
                  {inst.length > 0 && (
                    <div className="mt-3 rounded-lg border bg-muted/30 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("family.fees.installments")}</p>
                      <ul className="space-y-1 text-sm">
                        {inst.map((i) => (
                          <li key={String(i.id)} className="flex items-center justify-between gap-2">
                            <span>
                              {t("family.fees.installment", { n: String(i.installmentNumber) })} · {f.date(i.dueDate)}
                            </span>
                            <span className="flex items-center gap-2">
                              <span className="ltr-nums">{f.money(num(i.amount))}</span>
                              <Badge tone={toneFor(String(i.status))}>{tx(`enums.feeStatus.${i.status}`)}</Badge>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {payments.length > 0 && (
        <Panel title={t("family.fees.history")}>
          <ul className="divide-y">
            {payments.map((p, i) => (
              <li key={`${p.id ?? p.feeRecordId}-${i}`} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="line-clamp-2 font-medium">{String(p.name ?? "")}</p>
                  <p className="text-xs text-muted-foreground">
                    {f.date(p.paidDate)}
                    {p.paymentMethod ? ` · ${tx(`enums.payment.${p.paymentMethod}`)}` : ""}
                    {p.receiptNumber ? ` · ${t("family.fees.receiptNo", { no: String(p.receiptNumber) })}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <b className="ltr-nums">{f.money(num(p.paidAmount))}</b>
                  {p.id && <ReceiptButton paymentId={String(p.id)} receiptNumber={String(p.receiptNumber ?? p.id)} compact />}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {paying && <PayModal record={paying} onClose={() => { setPaying(null); setPayOff(onlinePayIsOff()); }} />}
    </div>
  );
}

function PayModal({ record, onClose }: { record: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const balance = num(record.balance);
  const open = asList<Rec>(record.installments).filter((i) => i.status !== "PAID" && i.status !== "WAIVED");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("JAZZCASH");
  const [installmentId, setInstallmentId] = useState(open[0] ? String(open[0].id) : "");
  const inst = open.find((i) => String(i.id) === installmentId);
  const [amount, setAmount] = useState(String(inst ? num(inst.amount) - num(inst.paidAmount) : balance));
  const m = useMutation(
    () =>
      api.post<Rec>(E.fee.payOnline(String(record.id)), {
        method,
        amount: Number(amount) || undefined,
        installmentId: installmentId || undefined,
      }),
    {
      onSuccess: (res) => {
        const url = String(res?.data?.checkoutUrl ?? "");
        if (/^https?:\/\//i.test(url)) {
          const u = new URL(url);
          // Same-site checkout (the test gateway) stays inside the app.
          window.location.assign(u.origin === window.location.origin ? `${u.pathname}${u.search}` : url);
        }
      },
      onError: (e) => {
        if (isGatewayOff(e)) markOnlinePayOff();
      },
    }
  );
  const gatewayOff = isGatewayOff(m.error);
  const tooMuch = Number(amount) > balance;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("family.fees.payTitle")}
      description={`${pickStr(record, "feeStructure.name")} · ${t("family.fees.balance")} ${f.money(balance)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!Number(amount) || tooMuch || gatewayOff}>
            {t("family.fees.continue")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ChipGroup label={t("family.fees.method")} single options={METHODS.map((v) => ({ value: v, label: tx(`enums.payment.${v}`) }))} value={[method]} onChange={(v) => v[0] && setMethod(v[0])} />
        {open.length > 0 && (
          <Field label={t("family.fees.installments")}>
            <Select
              value={installmentId}
              onChange={(e) => {
                setInstallmentId(e.target.value);
                const i = open.find((x) => String(x.id) === e.target.value);
                setAmount(String(i ? num(i.amount) - num(i.paidAmount) : balance));
              }}
              options={open.map((i) => ({ value: String(i.id), label: `${t("family.fees.installment", { n: String(i.installmentNumber) })} · ${f.money(num(i.amount))}` }))}
              placeholder={t("common.all")}
            />
          </Field>
        )}
        <Field label={t("family.fees.amount")} hint={t("family.fees.amountHint")} error={tooMuch ? `≤ ${f.money(balance)}` : m.fieldErrors.amount}>
          <Input type="number" inputMode="decimal" min={1} max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <FormError message={gatewayOff ? t("family.fees.onlineOff") : m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

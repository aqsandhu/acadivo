"use client";
/** Fee bills, installments and online payment for one student (student or parent). */
import { useEffect, useRef, useState } from "react";
import { Check, CreditCard, Receipt, Wallet } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, num, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AreaIcon } from "@/components/ui/area-icon";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { DUE_TEXT, daysFromToday, useDueWords } from "./due";
import { ReceiptButton } from "./ReceiptButton";
import { shown } from "@/lib/i18n/names";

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
  const dueWords = useDueWords();
  const q = useApi<Rec>(path);
  const sum = (q.data?.summary ?? {}) as Rec;
  const records = asList<Rec>(q.data?.records);
  const payments = asList<Rec>(q.data?.payments);
  const [paying, setPaying] = useState<Rec | null>(null);
  const [payOff, setPayOff] = useState(false);
  useEffect(() => setPayOff(onlinePayIsOff()), []);

  const isOpen = (r: Rec) => r.status !== "PAID" && r.status !== "WAIVED" && num(r.balance) > 0;
  const isLate = (r: Rec) => isOpen(r) && (daysFromToday(r.dueDate) ?? 0) < 0;
  // The bill to pay first: the one whose date comes first.
  const openBills = records.filter(isOpen).sort((a, b) => new Date(String(a.dueDate)).getTime() - new Date(String(b.dueDate)).getTime());
  const first = openBills[0];

  // "Pay" on the home screen lands here with ?pay=1: open the payment sheet straight away, once.
  const autoPay = useRef(false);
  useEffect(() => {
    if (autoPay.current || !first || onlinePayIsOff()) return;
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("pay") === "1") {
      autoPay.current = true;
      setPaying(first);
      dropUrlParams("pay");
    }
  }, [first]);

  if (q.error && !q.data) {
    return (
      <div className="surface">
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      </div>
    );
  }
  const loading = q.initialLoading;
  const outstanding = pickNum(sum, "outstanding");
  const billed = pickNum(sum, "totalBilled");
  const paid = pickNum(sum, "totalPaid");
  const firstDue = first ? dueWords(first.dueDate) : null;
  const lateCount = openBills.filter(isLate).length;

  return (
    <div className="space-y-6">
      {loading ? (
        <div className="surface p-5">
          <ListSkeleton rows={3} />
        </div>
      ) : outstanding > 0 && first ? (
        <section data-testid="fee-due-card" aria-label={t("family.fees.outstanding")} className={cn("surface relative overflow-hidden p-5 sm:p-6", lateCount > 0 ? "border-destructive/30" : "border-area-marigold/35")}>
          <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-area-marigold/[.14] via-area-marigold/[.05] to-transparent" />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-4">
              <AreaIcon area="marigold" solid size={52}>
                <Wallet />
              </AreaIcon>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">{t("family.fees.outstanding")}</p>
                <p className="font-display num-block text-[34px] font-semibold leading-tight tracking-tight sm:text-[40px]">{f.money(outstanding)}</p>
                <p className={cn("mt-1 text-[15px] font-medium", lateCount > 0 ? DUE_TEXT.late : "text-foreground/80")}>
                  {lateCount > 0 && firstDue ? t("family.fee.wasDue", { date: f.date(first.dueDate), words: firstDue.text }) : t("family.fee.payBy", { date: f.date(first.dueDate) })}
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  <bdi>{shown.fee(pickStr(first, "feeStructure.name"))}</bdi>
                  {openBills.length > 1 ? ` · ${t("family.fee.moreBills", { n: f.number(openBills.length - 1) })}` : ""}
                </p>
              </div>
            </div>
            {!payOff && (
              <Button size="lg" className="w-full sm:w-auto" onClick={() => setPaying(first)} data-testid="fee-pay-main">
                <CreditCard /> {t("family.fees.payNow")}
              </Button>
            )}
          </div>
          {payOff && (
            <p role="status" className="relative mt-4 rounded-2xl border border-info/30 bg-info/10 p-3 text-sm">
              {t("family.fees.onlineOff")}
            </p>
          )}
          {billed > 0 && (
            <div className="relative mt-5">
              <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((paid / billed) * 100)} aria-label={t("family.fees.totalPaid")} className="h-2.5 overflow-hidden rounded-full bg-card ring-1 ring-border/70">
                <div className="h-full rounded-full bg-success transition-[width] duration-700" style={{ width: `${Math.min(100, (paid / billed) * 100)}%` }} />
              </div>
              <p className="mt-2 flex flex-wrap justify-between gap-x-4 text-[13px] text-muted-foreground">
                <span>
                  {t("family.fees.totalPaid")}: <b className="text-foreground ltr-nums">{f.money(paid)}</b>
                </span>
                <span>
                  {t("family.fees.totalBilled")}: <b className="text-foreground ltr-nums">{f.money(billed)}</b>
                </span>
              </p>
            </div>
          )}
        </section>
      ) : records.length > 0 ? (
        <section data-testid="fee-clear-card" className="surface flex items-center gap-4 border-success/30 bg-success/[.06] p-5">
          <DrawnTick size={60} />
          <div className="min-w-0">
            <p className="font-display text-lg font-semibold">{t("family.fee.allPaid")}</p>
            <p className="text-sm text-muted-foreground">
              {t("family.fees.totalPaid")}: <b className="text-foreground ltr-nums">{f.money(paid)}</b>
            </p>
          </div>
        </section>
      ) : null}

      {!loading && payOff && !(outstanding > 0 && first) && (
        <p role="status" className="rounded-2xl border border-info/30 bg-info/10 p-3 text-sm text-muted-foreground">
          {t("family.fees.onlineOff")}
        </p>
      )}

      {!loading && records.length === 0 ? (
        <div className="surface">
          <EmptyState title={t("family.fees.noBills")} description={t("family.fee.noBillsHint")} />
        </div>
      ) : !loading ? (
        <Panel title={t("family.fee.bills")} bodyClassName="p-0">
          <ul className="divide-y">
            {records.map((r) => {
              const balance = num(r.balance);
              const open = isOpen(r);
              const overdue = isLate(r);
              const inst = asList<Rec>(r.installments);
              const status = overdue ? "OVERDUE" : String(r.status);
              return (
                <li key={String(r.id)} className="px-5 py-4" data-testid="fee-bill">
                  <div className="flex items-start gap-3">
                    <span aria-hidden className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full", open ? (overdue ? "bg-destructive/10 text-[hsl(var(--destructive-ink))]" : "bg-area-marigold/[.14] text-area-marigold") : "bg-success/15 text-success")}>
                      {open ? <Receipt className="h-[18px] w-[18px]" /> : <Check className="h-[18px] w-[18px]" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p className="text-balance font-semibold leading-snug" dir="auto">
                          {shown.fee(r.remarks || pickStr(r, "feeStructure.name"))}
                        </p>
                        <b className="font-display shrink-0 ltr-nums">{f.money(num(r.finalAmount ?? r.amount))}</b>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                        <Badge tone={toneFor(status)}>{tx(`enums.feeStatus.${status}`)}</Badge>
                        <span className={cn(overdue && DUE_TEXT.late)}>{open ? `${t("common.dueDate")}: ${f.date(r.dueDate)}` : r.paidDate ? t("family.fee.paidOn", { date: f.date(r.paidDate) }) : f.date(r.dueDate)}</span>
                        {r.feeStructure?.feeType ? <span>{tx(`enums.feeType.${r.feeStructure.feeType}`)}</span> : null}
                      </p>
                      {(num(r.discountAmount) > 0 || num(r.fineAmount) > 0 || r.receiptNumber || (open && balance !== num(r.finalAmount ?? r.amount))) && (
                        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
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
                          {open && balance !== num(r.finalAmount ?? r.amount) && (
                            <span>
                              {t("family.fees.balance")}: <b className="ltr-nums">{f.money(balance)}</b>
                            </span>
                          )}
                          {r.receiptNumber && <span>{t("family.fees.receiptNo", { no: ltrIsolate(r.receiptNumber) })}</span>}
                        </p>
                      )}
                      {inst.length > 0 && (
                        <div className="mt-3 rounded-2xl bg-muted/50 p-3">
                          <p className="mb-2 text-xs font-semibold text-muted-foreground">{t("family.fees.installments")}</p>
                          <ul className="space-y-1.5 text-sm">
                            {inst.map((i) => (
                              <li key={String(i.id)} className="flex flex-wrap items-center justify-between gap-2">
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
                      {open && !payOff && (openBills.length > 1 || r !== first) && (
                        <Button size="sm" variant="soft" className="mt-3" onClick={() => setPaying(r)}>
                          <CreditCard /> {t("family.fee.payThis", { amount: f.money(balance) })}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}

      {payments.length > 0 && (
        <Panel title={t("family.fees.history")}>
          <ol className="relative ms-[9px] space-y-5 border-s-2 border-success/25 ps-6" data-testid="fee-history">
            {payments.map((p, i) => (
              <li key={`${p.id ?? p.feeRecordId}-${i}`} className="relative">
                <span aria-hidden className="absolute -start-[34px] top-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-success text-success-foreground ring-4 ring-card">
                  <Check className="h-3 w-3" strokeWidth={3.5} />
                </span>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="text-[13px] font-medium text-muted-foreground">{f.date(p.paidDate)}</p>
                    <p className="font-display text-lg font-semibold leading-tight ltr-nums num-block">{f.money(num(p.paidAmount))}</p>
                    <p className="mt-0.5 text-sm" dir="auto">
                      {shown.fee(p.name ?? "")}
                    </p>
                    <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      {p.paymentMethod ? <span>{tx(`enums.payment.${p.paymentMethod}`)}</span> : null}
                      {p.receiptNumber ? <span>{t("family.fees.receiptNo", { no: ltrIsolate(p.receiptNumber) })}</span> : null}
                    </p>
                  </div>
                  {p.id && <ReceiptButton paymentId={String(p.id)} receiptNumber={String(p.receiptNumber ?? p.id)} compact />}
                </div>
              </li>
            ))}
          </ol>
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
  const [needAmount, setNeedAmount] = useState(false);
  const pay = () => {
    // Stays enabled: a tap with no amount points at the amount box instead of doing nothing.
    if (!Number(amount)) return setNeedAmount(true);
    if (!tooMuch) void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("family.fees.payTitle")}
      description={`${shown.fee(record.remarks || pickStr(record, "feeStructure.name"))} · ${t("family.fees.balance")} ${f.money(balance)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={pay} loading={m.pending} disabled={gatewayOff}>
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
        <Field label={t("family.fees.amount")} hint={t("family.fees.amountHint")} error={tooMuch ? t("family.fee.maxAmount", { amount: f.money(balance) }) : needAmount && !Number(amount) ? t("family.fee.needAmount") : m.fieldErrors.amount}>
          <Input type="number" inputMode="decimal" min={1} max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} dir="ltr" className="font-display text-lg" />
        </Field>
        <FormError message={gatewayOff ? t("family.fees.onlineOff") : m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BellRing, Download, FilePlus2, HandCoins, Layers, Pencil, Percent, Plus, Trash2, Undo2, Users, Wallet } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, compact, currentAcademicYear, dateInputToISO, isoToDateInput, todayISODate } from "@/lib/utils";
import { AreaChart, BarChart, ChartEmpty, DonutChart, monthLabel, statusColor } from "@/components/charts/charts";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { CollectFee, PaymentModal, usePeriodLabel } from "@/components/feature/school/CollectFee";
import { FeeDefaulters } from "@/components/feature/SchoolReports";
import { MenuItem, RowMenu } from "@/components/feature/school/RowMenu";
import { ExportMenu } from "@/components/feature/admin/PeopleImportExport";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { ReversedBadge } from "@/components/feature/cash/parts";
import { TakeBackModal } from "@/components/feature/cash/receipts";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

type Tab = "collect" | "defaulters" | "records" | "structures" | "discounts" | "payments" | "overview";
const TABS: Tab[] = ["collect", "defaulters", "records", "structures", "discounts", "payments", "overview"];
const FEE_TYPES = ["TUITION", "ADMISSION", "EXAM", "LAB", "SPORTS", "LIBRARY", "TRANSPORT", "MISC"];
const FREQ = ["MONTHLY", "QUARTERLY", "SEMESTERLY", "YEARLY", "ONE_TIME"];

/** Fees for administration and principal. Tabs are in the order of daily use; `?tab=` and `?q=` open the right one. */
export function FeesManager() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const wanted = sp?.get("tab") as Tab | null;
  const q = sp?.get("q") ?? "";
  const status = sp?.get("status") ?? "";
  const [tab, setTab] = useState<Tab>(wanted && TABS.includes(wanted) ? wanted : "collect");
  // A link to another tab of this same page (home shortcuts, the person sheet) switches the tab too.
  useEffect(() => {
    if (wanted && TABS.includes(wanted)) setTab(wanted);
  }, [wanted]);
  const go = (v: Tab) => {
    setTab(v);
    router.replace(`${pathname}?tab=${v}`);
  };
  return (
    <div className="page-container">
      <PageHeader
        icon={<Wallet />}
        title={t("school.fees.title")}
        description={t("school.fees.subtitle")}
        actions={
          tab !== "collect" ? (
            <Button onClick={() => go("collect")}>
              <HandCoins /> {t("school.fees.collect")}
            </Button>
          ) : undefined
        }
      />
      <Tabs
        className="mb-5"
        label={t("school.fees.title")}
        value={tab}
        onChange={go}
        items={[
          { value: "collect", label: t("school.fees.collect"), icon: <HandCoins /> },
          { value: "defaulters", label: t("school.fees.defaulters") },
          { value: "records", label: t("school.fees.records") },
          { value: "structures", label: t("school.fees.structures") },
          { value: "discounts", label: t("school.fees.discounts") },
          { value: "payments", label: t("school.fees.payments") },
          { value: "overview", label: t("school.fees.overview") },
        ]}
      />
      {tab === "collect" && <CollectFee initialQuery={q} />}
      {tab === "overview" && <Overview />}
      {tab === "records" && <Records initialQuery={q} initialStatus={status} />}
      {tab === "structures" && <Structures />}
      {tab === "discounts" && <Discounts />}
      {tab === "payments" && <Payments />}
      {tab === "defaulters" && (
        <FeeDefaulters
          path={E.fee.defaulters}
          collectHref={(uniqueId) => `${pathname}?tab=collect&q=${encodeURIComponent(uniqueId)}`}
          remind={async (studentIds, classId, message, sms) => {
            if (studentIds?.length) {
              for (const sid of studentIds) await api.post(E.schoolAdmin.feeNotices, compact({ studentId: sid, message, notifyParents: true, notifyStudent: true, sms }));
            } else await api.post(E.fee.sendReminders, compact({ classId, everyone: true, message, sms: sms || undefined }));
          }}
        />
      )}
    </div>
  );
}

function Overview() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.fee.summary, { academicYear: currentAcademicYear() });
  const d = q.data;
  if (q.initialLoading) return <Spinner />;
  if (!d) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const months = asList<Rec>(d.collectionsByMonth).map((m) => ({ label: monthLabel(String(m.month ?? ""), locale), value: pickNum(m, "amount") }));
  const classes = asList<Rec>(d.byClass).map((c) => ({ label: shown.cls(c.className ?? ""), value: pickNum(c, "outstanding", "balance") }));
  const status = Object.entries((d.byStatus ?? {}) as Record<string, number | Rec>).map(([k, v]) => ({ label: tx(`enums.feeStatus.${k}`), value: typeof v === "number" ? v : pickNum(v, "count", "records"), color: statusColor(k) }));
  const rate = pickNum(d, "collectionRate");
  return (
    <div className="space-y-6">
      <section className="surface p-5 sm:p-6" data-testid="fees-headline">
        <p className="font-display text-lg font-semibold leading-snug sm:text-xl">
          {t("school.fees.headline", { collected: f.money(pickNum(d, "collected")), billed: f.money(pickNum(d, "billed")), rate: f.percent(rate) })}
        </p>
        <div role="progressbar" aria-valuenow={Math.round(rate)} aria-valuemin={0} aria-valuemax={100} aria-label={t("school.fees.collectionRate")} className="mt-4 flex h-4 w-full overflow-hidden rounded-full bg-warning/25">
          <div className="h-full rounded-full bg-success transition-[width] duration-700" style={{ width: `${Math.min(100, Math.max(0, rate))}%` }} />
        </div>
        <div className="mt-2.5 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-success" aria-hidden /> {t("school.fees.collected")} <b className="num-block font-semibold">{f.money(pickNum(d, "collected"))}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-warning/60" aria-hidden /> {t("school.fees.outstanding")} <b className="num-block font-semibold">{f.money(pickNum(d, "outstanding"))}</b>
          </span>
        </div>
      </section>
      <StatGrid>
        <StatCard area="marigold" icon={<Wallet />} label={t("school.fees.billed")} value={f.money(pickNum(d, "billed"))} />
        <StatCard area="marigold" icon={<HandCoins />} label={t("school.fees.collected")} value={f.money(pickNum(d, "collected"))} hint={`${t("school.fees.collectionRate")}: ${f.percent(rate)}`} />
        <StatCard area="marigold" icon={<Wallet />} label={t("school.fees.outstanding")} value={f.money(pickNum(d, "outstanding"))} hint={`${t("school.fees.overdue")}: ${f.money(pickNum(d, "overdue"))}`} />
        <StatCard area="marigold" icon={<Users />} label={t("school.fees.defaulters")} value={f.number(pickNum(d, "defaulters"))} />
      </StatGrid>
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title={t("school.fees.byMonth")} className="lg:col-span-2">
          {months.length >= 4 ? <AreaChart data={months} format={(n) => f.money(n)} /> : months.length ? <BarChart data={months} format={(n) => f.money(n)} label={t("school.fees.byMonth")} color="hsl(var(--success))" /> : <ChartEmpty />}
        </Panel>
        <Panel title={t("school.fees.billsByStatus")}>{status.length ? <DonutChart data={status} format={f.number} /> : <ChartEmpty />}</Panel>
      </div>
      {classes.some((c) => c.value > 0) && (
        <Panel title={t("school.fees.outstandingByClass")}>
          <BarChart data={classes} format={(n) => f.money(n)} label={t("school.fees.outstandingByClass")} color="hsl(var(--warning))" />
        </Panel>
      )}
    </div>
  );
}

function Records({ initialQuery = "", initialStatus = "" }: { initialQuery?: string; initialStatus?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const periodLabel = usePeriodLabel();
  const { classOptions } = useClasses();
  const [status, setStatus] = useState(["UNPAID", "PARTIAL", "OVERDUE", "PAID", "WAIVED"].includes(initialStatus.toUpperCase()) ? initialStatus.toUpperCase() : "");
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState(initialQuery);
  const [page, setPage] = useState(1);
  const [pay, setPay] = useState<Rec | null>(null);
  const [plan, setPlan] = useState<Rec | null>(null);
  const [waive, setWaive] = useState<Rec | null>(null);
  const [correct, setCorrect] = useState<Rec | null>(null);
  const [generate, setGenerate] = useState(false);
  const q = useApi<unknown>(E.fee.records, { page, limit: 25, status: status || undefined, classId: classId || undefined, search: search.trim() || undefined });
  const totals = ((q.meta as unknown as Rec | undefined)?.totals ?? (q.data as Rec | undefined)?.totals) as Rec | undefined;
  const remind = async (r: Rec) => {
    try {
      await api.post(E.fee.remind(String(r.id)), {});
      toast.success(t("school.fees.reminded"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const open = (r: Rec) => pickNum(r, "balance") > 0 && r.status !== "WAIVED";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("school.fees.searchStudent")} className="w-full sm:w-72" />
        <div className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
          <Select aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={["UNPAID", "PARTIAL", "OVERDUE", "PAID", "WAIVED"].map((s) => ({ value: s, label: tx(`enums.feeStatus.${s}`) }))} placeholder={t("platform.schools.allStatuses")} className="h-10" />
        </div>
        <div className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
          <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
        </div>
        <div className="flex w-full gap-2 sm:ms-auto sm:w-auto">
          <ExportMenu path={E.export.fee} name="fees" query={{ classId: classId || undefined, status: status || undefined }} />
          <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => setGenerate(true)}>
            <FilePlus2 /> {t("school.fees.generate")}
          </Button>
        </div>
      </div>
      {totals && (
        <p className="mb-3 px-1 text-sm text-muted-foreground" data-testid="fee-totals">
          {t("school.fees.totalsLine", { billed: f.money(pickNum(totals, "billed")), paid: f.money(pickNum(totals, "paid")), balance: f.money(pickNum(totals, "balance")) })}
        </p>
      )}
      <DataTable
        rows={q.data ? asList<Rec>(q.data, "records") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        onRowClick={(r) => (open(r) ? setPay(r) : undefined)}
        empty={<EmptyState title={t("school.fees.noRecords")} description={t("school.fees.noRecordsHint")} action={<Button onClick={() => setGenerate(true)}><FilePlus2 /> {t("school.fees.generate")}</Button>} />}
        columns={[
          {
            key: "student",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{fullName(r.student?.user as Rec)}</p>
                <p className="truncate text-xs text-muted-foreground">
                  <bdi className="ltr-nums">{shortClassLabel(pickStr(r, "student.class.name"), pickStr(r, "student.section.name") || undefined)}</bdi> · <bdi className="ltr-nums">{pickStr(r, "student.user.uniqueId")}</bdi>
                </p>
              </div>
            ),
          },
          { key: "feeName", header: t("school.fees.feeName"), meta: true, cell: (r) => <span className="block max-w-[20rem] truncate" title={pickStr(r, "feeStructure.name")}>{pickStr(r, "feeStructure.name")}</span> },
          { key: "period", header: t("school.fees.period"), meta: true, cell: (r) => (r.period ? periodLabel(r.period) : "—") },
          { key: "due", header: t("common.dueDate"), cell: (r) => f.date(r.dueDate), mobileHidden: true },
          {
            key: "final",
            header: t("school.fees.final"),
            align: "end",
            mobileHidden: true,
            // A total that is not the plain fee says why: late fee added, discount taken off.
            cell: (r) => (
              <span>
                {f.money(r.finalAmount)}
                {pickNum(r, "fineAmount") > 0 && <span className="block text-xs font-normal text-destructive">{`${t("school.fees.fine")}: +${f.money(r.fineAmount)}`}</span>}
                {pickNum(r, "discountAmount") > 0 && r.status !== "WAIVED" && <span className="block text-xs font-normal text-muted-foreground">{`${t("school.fees.discount")}: −${f.money(r.discountAmount)}`}</span>}
              </span>
            ),
          },
          { key: "balance", header: t("school.fees.balance"), trailing: true, cell: (r) => <span className={pickNum(r, "balance") > 0 ? "font-semibold text-destructive" : "text-muted-foreground"}>{f.money(r.balance)}</span>, align: "end" },
          { key: "status", header: t("common.status"), meta: true, cell: (r) => <Badge tone={toneFor(r.isOverdue ? "OVERDUE" : String(r.status))}>{tx(`enums.feeStatus.${r.isOverdue && r.status !== "PAID" ? "OVERDUE" : r.status}`)}</Badge> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) =>
              // A paid bill (also one brought to Rs 0 by a wrong discount) can still be corrected; a waived one is closed.
              r.status !== "WAIVED" ? (
                <div className="flex items-center justify-end gap-1.5">
                  {open(r) && (
                    <Button size="sm" onClick={() => setPay(r)}>
                      <HandCoins /> {t("school.fees.recordPayment")}
                    </Button>
                  )}
                  <RowMenu words label={`${t("common.more")} — ${fullName(r.student?.user as Rec)}`}>
                    {open(r) && (
                      <>
                        <MenuItem icon={<Layers />} onSelect={() => setPlan(r)}>
                          {t("school.fees.installments")}
                        </MenuItem>
                        <MenuItem icon={<BellRing />} onSelect={() => void remind(r)}>
                          {t("school.fees.remindParents")}
                        </MenuItem>
                      </>
                    )}
                    <MenuItem icon={<Pencil />} onSelect={() => setCorrect(r)}>
                      {t("school.fees.correctBill")}
                    </MenuItem>
                    {open(r) && (
                      <MenuItem icon={<Percent />} danger onSelect={() => setWaive(r)}>
                        {t("school.fees.waiveFee")}
                      </MenuItem>
                    )}
                  </RowMenu>
                </div>
              ) : null,
          },
        ]}
      />
      {pay && <PaymentModal record={pay} onClose={() => setPay(null)} />}
      {plan && <InstallmentModal record={plan} onClose={() => setPlan(null)} />}
      {waive && <WaiveModal record={waive} onClose={() => setWaive(null)} />}
      {correct && <CorrectBillModal record={correct} onClose={() => setCorrect(null)} />}
      {generate && <GenerateModal onClose={() => setGenerate(false)} />}
    </div>
  );
}

function InstallmentModal({ record, onClose }: { record: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<unknown>(E.fee.installments(String(record.id)));
  const items = asList<Rec>(q.data, "installments");
  const [count, setCount] = useState("3");
  const [first, setFirst] = useState(isoToDateInput(record.dueDate as string) || todayISODate());
  const [every, setEvery] = useState("1");
  const [pay, setPay] = useState<Rec | null>(null);
  const m = useMutation(() => api.post(E.fee.installments(String(record.id)), { count: Number(count), firstDueDate: dateInputToISO(first), intervalMonths: Number(every) }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.fee.installments(String(record.id)), E.fee.records);
    },
  });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t("school.fees.installments")} description={`${fullName(record.student?.user as Rec)} · ${f.money(record.finalAmount)}`} size="lg">
      {q.initialLoading ? (
        <Spinner />
      ) : items.length > 0 ? (
        <ul className="divide-y rounded-lg border">
          {items.map((i, n) => (
            <li key={String(i.id)} className="flex items-center gap-3 px-3 py-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-sm font-bold">{n + 1}</span>
              <div className="flex-1">
                <p className="font-medium">{f.money(i.amount)}</p>
                <p className="text-xs text-muted-foreground">{t("school.fees.dueOn", { date: f.date(i.dueDate) })}</p>
              </div>
              <Badge tone={toneFor(String(i.status))}>{tx(`enums.feeStatus.${i.status}`)}</Badge>
              {i.status !== "PAID" && (
                <Button size="sm" variant="outline" onClick={() => setPay(i)}>
                  {t("school.fees.payInstallment")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{t("school.fees.noInstallments")}</p>
          <FormError message={m.error?.message} />
          <FormGrid cols={3}>
            <Field label={t("school.fees.splitInto")}>
              <Input type="number" min={2} max={24} value={count} onChange={(e) => setCount(e.target.value)} />
            </Field>
            <Field label={t("school.fees.firstDue")}>
              <DateField value={first} onChange={(e) => setFirst(e.target.value)} />
            </Field>
            <Field label={t("school.fees.everyMonths")}>
              <Input type="number" min={1} max={12} value={every} onChange={(e) => setEvery(e.target.value)} />
            </Field>
          </FormGrid>
          <Button loading={m.pending} onClick={() => void m.run()}>
            <Layers /> {t("school.fees.createPlan")}
          </Button>
        </div>
      )}
      {pay && <PaymentModal record={record} installment={pay} onClose={() => { setPay(null); void q.reload(); }} />}
    </Modal>
  );
}

/** "1,200.50" → 1200.5; anything that is not an amount of 0 or more → NaN. */
const moneyIn = (v: string) => (/^\d+(\.\d{1,2})?$/.test(v.replace(/[,\s]/g, "")) ? Number(v.replace(/[,\s]/g, "")) : NaN);

/** The office puts a wrong bill right (fee, discount, due date) with a reason; the family gets a notice. */
export function CorrectBillModal({ record: r, onClose }: { record: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const periodLabel = usePeriodLabel();
  const was = { amount: pickNum(r, "amount"), discount: pickNum(r, "discountAmount"), due: isoToDateInput(String(r.dueDate ?? "")) };
  const fine = pickNum(r, "fineAmount");
  const paid = pickNum(r, "paidAmount");
  const [form, setForm] = useState({ amount: String(was.amount), discount: String(was.discount), due: was.due, reason: "" });
  const [touched, setTouched] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const amount = moneyIn(form.amount);
  const discount = form.discount.trim() === "" ? 0 : moneyIn(form.discount);
  const known = Number.isFinite(amount) && Number.isFinite(discount);
  const total = known ? Math.round((amount - discount + fine) * 100) / 100 : NaN;
  // A late fee that grows by the day is counted again by the server for the new fee or date.
  const lateFeeMoves = fine > 0 && String(r.fineReason ?? "").startsWith("Late fee") && (amount !== was.amount || form.due !== was.due);
  const changed = amount !== was.amount || discount !== was.discount || form.due !== was.due;
  const errors = {
    amount: !Number.isFinite(amount) ? t("school.fees.correctNeedAmount") : undefined,
    discount: !Number.isFinite(discount) ? t("school.fees.correctNeedAmount") : known && discount > amount ? t("school.fees.correctDiscountTooBig") : known && !lateFeeMoves && total < paid ? t("school.fees.correctBelowPaid", { amount: f.money(paid) }) : undefined,
    due: !form.due ? t("school.fees.correctNeedDate") : undefined,
    reason: form.reason.trim().length < 3 ? t("school.fees.correctNeedReason") : undefined,
  };
  const m = useMutation(
    () =>
      api.put(E.fee.record(String(r.id)), {
        ...(amount !== was.amount ? { amount } : {}),
        ...(discount !== was.discount ? { discountAmount: discount, discountReason: form.reason.trim() } : {}),
        ...(form.due !== was.due ? { dueDate: form.due } : {}),
        reason: form.reason.trim(),
      }),
    {
      onSuccess: () => {
        toast.success(t("school.fees.corrected"));
        invalidate(E.fee.records, E.fee.summary, E.fee.defaulters);
        onClose();
      },
    }
  );
  const submit = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    setTouched(true);
    if (changed && !Object.values(errors).some(Boolean) && !m.pending) void m.run();
  };
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.correctBill")}
      description={
        <>
          {fullName(r.student?.user as Rec)} · {shown.fee(pickStr(r, "feeStructure.name"))}
          {r.period ? ` · ${periodLabel(r.period)}` : ""}
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!changed} title={changed ? undefined : t("school.fees.correctNothing")} onClick={() => submit()} data-testid="correct-save">
            {t("school.fees.correctSave")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="correct-form">
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("school.fees.correctFee")} error={show("amount")}>
            <Input inputMode="decimal" value={form.amount} onChange={set("amount")} className="ltr-nums" />
          </Field>
          <Field label={t("school.fees.discount")} hint={t("school.fees.correctDiscountHint")} error={show("discount")}>
            <Input inputMode="decimal" value={form.discount} onChange={set("discount")} className="ltr-nums" />
          </Field>
        </FormGrid>
        <Field label={t("common.dueDate")} error={show("due")}>
          <DateField value={form.due} onChange={set("due")} />
        </Field>
        <Field label={t("school.fees.correctReason")} hint={t("school.fees.correctReasonHint")} error={show("reason")}>
          <Input value={form.reason} onChange={set("reason")} maxLength={190} />
        </Field>
        <dl className="space-y-1.5 rounded-2xl bg-muted/60 px-4 py-3 text-sm" data-testid="correct-sum">
          {fine > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("school.fees.fine")}</dt>
              <dd className="num-block">{lateFeeMoves ? t("school.fees.correctLateFeeMoves") : f.money(fine)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t("school.fees.correctPaid")}</dt>
            <dd className="num-block">{f.money(paid)}</dd>
          </div>
          {!lateFeeMoves && (
            <div className="flex justify-between gap-3 text-base font-semibold">
              <dt>{t("school.fees.correctLeft")}</dt>
              <dd className="num-block" data-testid="correct-left">{known && total >= paid ? f.money(Math.round((total - paid) * 100) / 100) : "—"}</dd>
            </div>
          )}
        </dl>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function WaiveModal({ record, onClose }: { record: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const m = useMutation(() => api.post(E.fee.waive(String(record.id)), { reason }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.fee.records, E.fee.summary);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.waive")}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" loading={m.pending} disabled={reason.trim().length < 3} onClick={() => void m.run()}>
            {t("school.fees.waive")}
          </Button>
        </>
      }
    >
      <FormError message={m.error?.message} />
      <Field label={t("school.fees.waiveReason")}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** The one way a period is written for each kind of fee (the API accepts nothing else, so a month is never billed twice). */
export function feePeriodFor(frequency: string, dueDate: string, academicYear: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(dueDate);
  if (!m) return "";
  const [, y, mm] = m;
  const month = Number(mm);
  switch (frequency) {
    case "MONTHLY":
      return `${y}-${mm}`;
    case "QUARTERLY":
      return `${y}-Q${Math.floor((month - 1) / 3) + 1}`;
    case "SEMESTERLY":
      return `${y}-H${month <= 6 ? 1 : 2}`;
    case "YEARLY":
      return academicYear;
    default:
      return "";
  }
}

function GenerateModal({ onClose }: { onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const structures = asList<Rec>(useApi<unknown>(E.fee.structures, { isActive: "true" }).data, "structures");
  const [form, setForm] = useState({ feeStructureId: "", classId: "", sectionId: "", dueDate: todayISODate(), period: "", notify: true });
  // The period is filled in for the chosen fee head (month, quarter, half-year, school year) from
  // the due date, until the person writes their own.
  const [periodTouched, setPeriodTouched] = useState(false);
  const head = structures.find((x) => String(x.id) === form.feeStructureId);
  const frequency = String(head?.frequency ?? "");
  const autoPeriod = head ? feePeriodFor(frequency, form.dueDate, String(head.academicYear ?? "")) : "";
  const period = periodTouched ? form.period : autoPeriod;
  const m = useMutation(() => api.post<Rec>(E.fee.generate, compact({ ...form, period: period.trim() || undefined, dueDate: dateInputToISO(form.dueDate) })), {
    onSuccess: ({ data }) => {
      toast.success(t("school.fees.generated", { n: pickNum(data, "created", "count") }));
      invalidate(E.fee.records, E.fee.summary);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.generate")}
      description={t("school.fees.generateHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!form.feeStructureId} onClick={() => void m.run()}>
            <FilePlus2 /> {t("school.fees.generate")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <Field label={t("school.fees.feeName")} error={m.fieldErrors.feeStructureId}>
          <Select value={form.feeStructureId} onChange={(e) => setForm((p) => ({ ...p, feeStructureId: e.target.value }))} options={structures.map((s) => ({ value: String(s.id), label: `${shown.fee(s.name)} · ${tx(`enums.frequency.${s.frequency}`)}` }))} placeholder={t("common.selectPlaceholder")} />
        </Field>
        <FormGrid>
          <Field label={t("common.class")} optional>
            <Select value={form.classId} onChange={(e) => setForm((p) => ({ ...p, classId: e.target.value, sectionId: "" }))} options={classOptions} placeholder={t("school.fees.allClassesFee")} />
          </Field>
          <Field label={t("common.section")} optional>
            <Select value={form.sectionId} onChange={(e) => setForm((p) => ({ ...p, sectionId: e.target.value }))} options={sectionsOf(form.classId)} placeholder={t("comms.compose.allSections")} disabled={!form.classId} />
          </Field>
          <Field label={t("common.dueDate")} error={m.fieldErrors.dueDate}>
            <DateField value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} />
          </Field>
          <Field label={t("school.fees.period")} optional>
            <Input
              value={period}
              onChange={(e) => {
                setPeriodTouched(true);
                setForm((p) => ({ ...p, period: e.target.value }));
              }}
              placeholder={frequency === "ONE_TIME" ? t("school.fees.periodOnePh") : autoPeriod || t("school.fees.periodPh")}
            />
          </Field>
        </FormGrid>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.notify} onChange={(e) => setForm((p) => ({ ...p, notify: e.target.checked }))} /> {t("school.fees.notifyFamilies")}
        </label>
      </div>
    </Modal>
  );
}

function Structures() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.fee.structures);
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">{t("school.fees.structuresHint")}</p>
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("school.fees.newStructure")}
        </Button>
      </div>
      <DataTable
        onRowClick={(r) => setEdit(r)}
        empty={<EmptyState title={t("school.fees.noStructures")} description={t("school.fees.structuresHint")} action={<Button onClick={() => setEdit(null)}><Plus /> {t("school.fees.newStructure")}</Button>} />}
        rows={q.data ? asList<Rec>(q.data, "structures") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "name", header: t("school.fees.feeName"), primary: true, cell: (r) => <span className="font-medium">{String(r.name)}</span> },
          { key: "type", header: t("school.fees.feeType"), cell: (r) => tx(`enums.feeType.${r.feeType}`) },
          { key: "class", header: t("common.class"), cell: (r) => shown.cls(pickStr(r, "class.name")) || t("school.fees.allClassesFee") },
          { key: "freq", header: t("school.fees.frequency"), cell: (r) => tx(`enums.frequency.${r.frequency}`) },
          { key: "amount", header: t("common.amount"), cell: (r) => <span className="font-semibold">{f.money(r.amount)}</span>, align: "end" },
          { key: "active", header: t("common.status"), cell: (r) => <Badge tone={r.isActive === false ? "neutral" : "quiet"}>{r.isActive === false ? t("common.inactive") : t("common.active")}</Badge> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex items-center justify-end gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setEdit(r)}>
                  <Pencil /> {t("common.edit")}
                </Button>
                <RowMenu words label={`${t("common.more")} — ${String(r.name)}`}>
                  <MenuItem
                    danger
                    icon={<Trash2 />}
                    onSelect={async () => {
                      if (!(await confirm({ title: t("common.confirmDelete"), body: String(r.name), danger: true, confirmLabel: t("common.delete") }))) return;
                      try {
                        await api.delete(E.fee.structure(String(r.id)));
                        invalidate(E.fee.structures);
                        toast.success(t("common.deletedOk"));
                      } catch (e) {
                        // The head already has bills: say so, and remove it only on a second yes.
                        const err = e as { code?: string; details?: { bills?: number }; message: string };
                        if (err.code !== "FEE_STRUCTURE_IN_USE") return void toast.error(err.message);
                        if (!(await confirm({ title: t("school.fees.headInUseAsk", { n: Number(err.details?.bills ?? 0) }), body: t("school.fees.headInUseBody"), danger: true, confirmLabel: t("school.fees.headInUseRemove") }))) return;
                        try {
                          await api.delete(`${E.fee.structure(String(r.id))}?force=true`);
                          invalidate(E.fee.structures);
                          toast.success(t("common.deletedOk"));
                        } catch (e2) {
                          toast.error((e2 as Error).message);
                        }
                      }
                    }}
                  >
                    {t("common.delete")}
                  </MenuItem>
                </RowMenu>
              </div>
            ),
          },
        ]}
      />
      {edit !== undefined && <StructureForm structure={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function StructureForm({ structure, onClose }: { structure: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { classOptions } = useClasses();
  const [form, setForm] = useState({
    name: String(structure?.name ?? ""),
    feeType: String(structure?.feeType ?? "TUITION"),
    classId: String(structure?.classId ?? ""),
    amount: String(structure?.amount ?? ""),
    frequency: String(structure?.frequency ?? "MONTHLY"),
    dueDay: String(structure?.dueDay ?? "10"),
    lateFeePerDay: String(structure?.lateFeePerDay ?? ""),
    academicYear: String(structure?.academicYear ?? currentAcademicYear()),
    description: String(structure?.description ?? ""),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = {
        name: form.name,
        feeType: form.feeType,
        classId: form.classId || null,
        amount: Number(form.amount),
        frequency: form.frequency,
        dueDay: form.dueDay ? Number(form.dueDay) : null,
        lateFeePerDay: form.lateFeePerDay ? Number(form.lateFeePerDay) : null,
        academicYear: form.academicYear,
        description: form.description || null,
      };
      return structure ? api.put(E.fee.structure(String(structure.id)), body) : api.post(E.fee.structures, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.fee.structures);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={structure ? t("school.fees.editStructure") : t("school.fees.newStructure")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("school.fees.feeName")} error={fe.name} className="sm:col-span-2">
            <Input value={form.name} onChange={set("name")} placeholder={t("school.fees.feeNamePh")} />
          </Field>
          <Field label={t("school.fees.feeType")}>
            <Select value={form.feeType} onChange={set("feeType")} options={FEE_TYPES.map((x) => ({ value: x, label: tx(`enums.feeType.${x}`) }))} />
          </Field>
          <Field label={t("common.class")} optional>
            <Select value={form.classId} onChange={set("classId")} options={classOptions} placeholder={t("school.fees.allClassesFee")} />
          </Field>
          <Field label={t("common.amount")} error={fe.amount}>
            <Input type="number" min={1} value={form.amount} onChange={set("amount")} />
          </Field>
          <Field label={t("school.fees.frequency")}>
            <Select value={form.frequency} onChange={set("frequency")} options={FREQ.map((x) => ({ value: x, label: tx(`enums.frequency.${x}`) }))} />
          </Field>
          <Field label={t("school.fees.dueDay")} optional error={fe.dueDay}>
            <Input type="number" min={1} max={28} value={form.dueDay} onChange={set("dueDay")} />
          </Field>
          <Field label={t("school.fees.lateFee")} optional hint={t("school.fees.lateFeeHint")} error={m.fieldErrors.lateFeePerDay}>
            <Input type="number" min={0} value={form.lateFeePerDay} onChange={set("lateFeePerDay")} />
          </Field>
          <Field label={t("common.academicYear")} error={fe.academicYear}>
            <Input value={form.academicYear} onChange={set("academicYear")} className="ltr-nums" />
          </Field>
          <Field label={t("common.description")} optional>
            <Input value={form.description} onChange={set("description")} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

function StudentSearch({ value, onChange }: { value: Rec | null; onChange: (s: Rec | null) => void }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const q = useApi<unknown>(search.length >= 2 ? E.schoolAdmin.students : null, { search, limit: 8 });
  if (value)
    return (
      <div className="flex items-center justify-between rounded-lg border bg-primary/5 px-3 py-2 text-sm">
        <span>
          {fullName(value)} <span className="font-mono text-xs ltr-nums">{String(value.uniqueId ?? "")}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          {t("common.edit")}
        </Button>
      </div>
    );
  return (
    <div className="space-y-2">
      <SearchInput value={search} onChange={setSearch} className="sm:max-w-none" />
      <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border empty:hidden">
        {asList<Rec>(q.data).map((s) => (
          <li key={String(s.id)}>
            <button type="button" onClick={() => onChange(s)} className="flex w-full justify-between px-3 py-2 text-start text-sm hover:bg-muted">
              <span>{fullName(s)}</span>
              <span className="font-mono text-xs text-muted-foreground ltr-nums">{String(s.uniqueId ?? "")}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Discounts() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.fee.discounts);
  const [mode, setMode] = useState<"student" | "sibling" | null>(null);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
        <p className="me-auto max-w-xl text-sm text-muted-foreground">{t("school.fees.discountsHint")}</p>
        <Button variant="outline" onClick={() => setMode("sibling")}>
          <Users /> {t("school.fees.siblingDiscount")}
        </Button>
        <Button onClick={() => setMode("student")}>
          <Percent /> {t("school.fees.newDiscount")}
        </Button>
      </div>
      <DataTable
        empty={<EmptyState title={t("school.fees.noDiscounts")} description={t("school.fees.discountsHint")} />}
        rows={q.data ? asList<Rec>(q.data, "discounts") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "student", header: t("common.student"), primary: true, cell: (r) => fullName((r.student?.user ?? r.student) as Rec) || String(r.studentId ?? "").slice(0, 8) },
          { key: "value", header: t("school.fees.discount"), cell: (r) => <Badge tone="success">{r.type === "PERCENTAGE" ? f.percent(r.value) : f.money(r.value)}</Badge> },
          { key: "cat", header: t("school.fees.category"), cell: (r) => tx(`school.fees.discountCat.${r.category ?? "OTHER"}`) },
          { key: "fee", header: t("school.fees.feeName"), cell: (r) => pickStr(r, "feeStructure.name") || t("common.all") },
          { key: "until", header: t("school.fees.expiry"), cell: (r) => (r.expiryDate ? f.date(r.expiryDate) : "—"), mobileHidden: true },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={async () => {
                  if (!(await confirm({ title: t("school.fees.removeDiscountAsk"), body: t("school.fees.removeDiscountBody"), danger: true, confirmLabel: t("school.fees.removeDiscount") }))) return;
                  try {
                    await api.delete(E.fee.discount(String(r.id)));
                    invalidate(E.fee.discounts);
                    toast.success(t("common.deletedOk"));
                  } catch (e) {
                    toast.error((e as Error).message);
                  }
                }}
              >
                <Trash2 /> {t("school.fees.removeDiscount")}
              </Button>
            ),
          },
        ]}
      />
      {mode && <DiscountForm sibling={mode === "sibling"} onClose={() => setMode(null)} />}
      {dialog}
    </div>
  );
}

function DiscountForm({ sibling, onClose }: { sibling: boolean; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const structures = asList<Rec>(useApi<unknown>(E.fee.structures).data, "structures");
  const [student, setStudent] = useState<Rec | null>(null);
  const [form, setForm] = useState({ type: "PERCENTAGE", value: "", feeStructureId: "", category: "SCHOLARSHIP", reason: "", expiryDate: "", applyToOpenRecords: true });
  const m = useMutation(
    () => {
      const base = compact({ type: form.type, value: Number(form.value), feeStructureId: form.feeStructureId || undefined, expiryDate: dateInputToISO(form.expiryDate) }) as Rec;
      return sibling
        ? api.post(E.fee.siblingDiscount, { ...base, applyToOpenRecords: form.applyToOpenRecords })
        : api.post(E.fee.discounts, { ...base, studentId: student ? String(student.id) : undefined, category: form.category, reason: form.reason || null, applyToOpenRecords: form.applyToOpenRecords });
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.fee.discounts, E.fee.records);
        onClose();
      },
    }
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={sibling ? t("school.fees.siblingDiscount") : t("school.fees.newDiscount")}
      description={sibling ? t("school.fees.siblingHint") : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!form.value || (!sibling && !student)} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        {!sibling && (
          <Field label={t("common.student")} error={m.fieldErrors.studentId}>
            <div>
              <StudentSearch value={student} onChange={setStudent} />
            </div>
          </Field>
        )}
        <FormGrid>
          <Field label={t("common.type")}>
            <Select value={form.type} onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))} options={[{ value: "PERCENTAGE", label: t("school.fees.percentage") }, { value: "FIXED", label: t("school.fees.fixed") }]} />
          </Field>
          <Field label={t("school.fees.value")} error={m.fieldErrors.value}>
            <Input type="number" min={1} value={form.value} onChange={(e) => setForm((p) => ({ ...p, value: e.target.value }))} />
          </Field>
          <Field label={t("school.fees.feeName")} optional>
            <Select value={form.feeStructureId} onChange={(e) => setForm((p) => ({ ...p, feeStructureId: e.target.value }))} options={structures.map((s) => ({ value: String(s.id), label: String(s.name) }))} placeholder={t("common.all")} />
          </Field>
          {!sibling && (
            <Field label={t("school.fees.category")}>
              <Select value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} options={["SCHOLARSHIP", "STAFF_CHILD", "MERIT", "NEED_BASED", "SIBLING", "OTHER"].map((c) => ({ value: c, label: tx(`school.fees.discountCat.${c}`) }))} />
            </Field>
          )}
          <Field label={t("school.fees.expiry")} optional>
            <DateField value={form.expiryDate} onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))} />
          </Field>
          {!sibling && (
            <Field label={t("common.remarks")} optional>
              <Input value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} />
            </Field>
          )}
        </FormGrid>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.applyToOpenRecords} onChange={(e) => setForm((p) => ({ ...p, applyToOpenRecords: e.target.checked }))} /> {t("school.fees.applyToOpen")}
        </label>
      </div>
    </Modal>
  );
}

function Payments() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [takeBack, setTakeBack] = useState<Rec | null>(null);
  // The payments list has no search of its own: while searching, look through the latest 100.
  const term = search.trim().toLowerCase();
  const q = useApi<unknown>(E.fee.payments, term ? { page: 1, limit: 100 } : { page, limit: 25 });
  const all = asList<Rec>(q.data, "payments");
  const rows = term
    ? all.filter((r) => {
        const st = (r.student ?? r.feeRecord?.student) as Rec | undefined;
        return [fullName((st?.user ?? st) as Rec), pickStr(st, "user.uniqueId"), String(r.receiptNumber ?? "")].join(" ").toLowerCase().includes(term);
      })
    : all;
  const total = pickNum(q.meta as unknown as Rec, "totalAmount");
  // Receipts that were taken back are in the list but not in this sum, so they are not counted either.
  const count = pickNum(q.meta as unknown as Rec, "counted", "total");
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("school.fees.searchPayments")} className="w-full sm:w-80" />
        {count > 0 && !term && <p className="text-sm text-muted-foreground">{t("school.fees.paymentsLine", { n: count, amount: f.money(total) })}</p>}
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={term ? undefined : q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        empty={<EmptyState title={t("school.fees.noPayments")} description={t("school.fees.noPaymentsHint")} />}
        columns={[
          {
            key: "student",
            header: t("common.student"),
            primary: true,
            // The API nests the student under the fee record: payment.feeRecord.student.user.
            cell: (r) => {
              const st = (r.student ?? r.feeRecord?.student) as Rec | undefined;
              const name = fullName((st?.user ?? st) as Rec);
              if (!name) return "—";
              return (
                <div className="min-w-0">
                  <p className="truncate font-medium">{name}</p>
                  <p className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    <bdi className="ltr-nums">{pickStr(st, "user.uniqueId")}</bdi>
                    {pickStr(r, "feeRecord.feeStructure.name") ? (
                      <>
                        {" · "}
                        <bdi>{shown.fee(pickStr(r, "feeRecord.feeStructure.name"))}</bdi>
                      </>
                    ) : null}
                  </p>
                </div>
              );
            },
          },
          { key: "receipt", header: t("school.fees.receipt"), mobileHidden: true, cell: (r) => <bdi dir="ltr" className="whitespace-nowrap font-mono text-[13px]">{String(r.receiptNumber ?? "—")}</bdi> },
          {
            key: "amount",
            header: t("common.amount"),
            trailing: true,
            align: "end",
            // A receipt that was taken back stays in the list, crossed out, so the books still add up.
            cell: (r) =>
              r.status === "REVERSED" ? (
                <span className="inline-flex flex-col items-end gap-0.5" data-testid="payment-reversed">
                  <span className="font-semibold text-muted-foreground line-through">{f.money(r.amount)}</span>
                  <ReversedBadge />
                </span>
              ) : (
                <span className="font-semibold">{f.money(r.amount)}</span>
              ),
          },
          { key: "method", header: t("school.fees.method"), meta: true, cell: (r) => tx(`enums.payment.${r.method}`) },
          { key: "date", header: t("school.fees.paidAt"), meta: true, cell: (r) => f.date(r.paidAt ?? r.createdAt) },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <span className="inline-flex flex-wrap justify-end gap-2">
                {r.status !== "REVERSED" && (
                  <Button size="sm" variant="outline" onClick={() => void downloadFile(E.fee.receiptPdf(String(r.id)), `receipt-${r.receiptNumber ?? r.id}.pdf`).catch((e: Error) => toast.error(e.message))}>
                    <Download /> {t("school.fees.receipt")}
                  </Button>
                )}
                {/* A wrong receipt is never deleted: the office takes it back with a reason. Online payments are refunded at the gateway. */}
                {(r.status ?? "COMPLETED") === "COMPLETED" && !r.gateway && r.receiptNumber && (
                  <Button size="sm" variant="ghost" className="text-[hsl(var(--destructive-ink))]" onClick={() => setTakeBack(r)} data-testid="payment-take-back">
                    <Undo2 /> {t("cash.reversal.takeBack")}
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
      {takeBack && (
        <TakeBackModal
          mode="office"
          receipt={{ id: String(takeBack.id), receiptNumber: String(takeBack.receiptNumber ?? ""), amount: pickNum(takeBack, "amount"), payer: { name: fullName((((takeBack.student ?? takeBack.feeRecord?.student) as Rec | undefined)?.user ?? takeBack.student) as Rec) } }}
          onClose={() => setTakeBack(null)}
        />
      )}
    </div>
  );
}

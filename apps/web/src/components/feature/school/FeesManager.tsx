"use client";

import { useState, type FormEvent } from "react";
import { BellRing, Download, FilePlus2, HandCoins, Layers, Pencil, Percent, Plus, Receipt, Trash2, Users, Wallet } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { compact, currentAcademicYear, dateInputToISO, isoToDateInput, todayISODate } from "@/lib/utils";
import { AreaChart, BarChart, DonutChart, ProgressBar, monthLabel, statusColor } from "@/components/charts/charts";
import { FeeDefaulters } from "@/components/feature/SchoolReports";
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
import { useToast } from "@/components/ui/toaster";

type Tab = "overview" | "records" | "structures" | "discounts" | "payments" | "defaulters";
const FEE_TYPES = ["TUITION", "ADMISSION", "EXAM", "LAB", "SPORTS", "LIBRARY", "TRANSPORT", "MISC"];
const FREQ = ["MONTHLY", "QUARTERLY", "SEMESTERLY", "YEARLY", "ONE_TIME"];
const METHODS = ["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA", "CHEQUE", "CARD"];

export function FeesManager() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="page-container">
      <PageHeader icon={<Wallet />} title={t("school.fees.title")} description={t("school.fees.subtitle")} />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: t("school.fees.overview") },
          { value: "records", label: t("school.fees.records") },
          { value: "structures", label: t("school.fees.structures") },
          { value: "discounts", label: t("school.fees.discounts") },
          { value: "payments", label: t("school.fees.payments") },
          { value: "defaulters", label: t("school.fees.defaulters") },
        ]}
      />
      {tab === "overview" && <Overview />}
      {tab === "records" && <Records />}
      {tab === "structures" && <Structures />}
      {tab === "discounts" && <Discounts />}
      {tab === "payments" && <Payments />}
      {tab === "defaulters" && (
        <FeeDefaulters
          path={E.fee.defaulters}
          remind={async (studentIds, classId, message, sms) => {
            if (studentIds?.length) {
              for (const sid of studentIds) await api.post(E.schoolAdmin.feeNotices, compact({ studentId: sid, message, notifyParents: true, notifyStudent: true, sms }));
            } else await api.post(E.fee.sendReminders, compact({ classId }));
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
  const classes = asList<Rec>(d.byClass).map((c) => ({ label: String(c.className ?? ""), value: pickNum(c, "outstanding", "balance") }));
  const status = Object.entries((d.byStatus ?? {}) as Record<string, number | Rec>).map(([k, v]) => ({ label: tx(`enums.feeStatus.${k}`), value: typeof v === "number" ? v : pickNum(v, "count", "records"), color: statusColor(k) }));
  return (
    <div className="space-y-6">
      <StatGrid>
        <StatCard icon={<Wallet />} label={t("school.fees.billed")} value={f.money(pickNum(d, "billed"))} />
        <StatCard tone="blue" icon={<HandCoins />} label={t("school.fees.collected")} value={f.money(pickNum(d, "collected"))} hint={`${t("school.fees.collectionRate")}: ${f.percent(pickNum(d, "collectionRate"))}`} />
        <StatCard tone="rose" icon={<Wallet />} label={t("school.fees.outstanding")} value={f.money(pickNum(d, "outstanding"))} hint={`${t("school.fees.overdue")}: ${f.money(pickNum(d, "overdue"))}`} />
        <StatCard tone="amber" icon={<Users />} label={t("school.fees.defaulters")} value={f.number(pickNum(d, "defaulters"))} />
      </StatGrid>
      <Panel title={t("school.fees.collectionRate")}>
        <ProgressBar value={pickNum(d, "collectionRate")} tone="success" label={t("school.fees.collectionRate")} />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title={t("school.fees.byMonth")} className="lg:col-span-2">
          {months.length ? <AreaChart data={months} format={(n) => f.money(n)} /> : <EmptyState compact />}
        </Panel>
        <Panel title={t("common.status")}>{status.length ? <DonutChart data={status} format={f.number} /> : <EmptyState compact />}</Panel>
      </div>
      <Panel title={`${t("school.fees.byClass")} — ${t("school.fees.outstanding")}`}>{classes.length ? <BarChart data={classes} format={(n) => f.money(n)} /> : <EmptyState compact />}</Panel>
    </div>
  );
}

function Records() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { classOptions } = useClasses();
  const [status, setStatus] = useState("");
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pay, setPay] = useState<Rec | null>(null);
  const [plan, setPlan] = useState<Rec | null>(null);
  const [waive, setWaive] = useState<Rec | null>(null);
  const [generate, setGenerate] = useState(false);
  const q = useApi<unknown>(E.fee.records, { page, limit: 25, status: status || undefined, classId: classId || undefined, search: search.trim() || undefined });
  const raw = q.data as Rec | undefined;
  const remind = async (r: Rec) => {
    try {
      await api.post(E.fee.remind(String(r.id)), {});
      toast.success(t("school.fees.reminded"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("school.fees.searchStudent")} className="w-full sm:w-64" />
        <div className="w-44">
          <Select aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={["UNPAID", "PARTIAL", "OVERDUE", "PAID", "WAIVED"].map((s) => ({ value: s, label: tx(`enums.feeStatus.${s}`) }))} placeholder={t("platform.schools.allStatuses")} className="h-10" />
        </div>
        <div className="w-44">
          <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
        </div>
        <div className="ms-auto flex gap-2">
          <ExportMenu path={E.export.fee} name="fees" query={{ classId: classId || undefined, status: status || undefined }} />
          <Button onClick={() => setGenerate(true)}>
            <FilePlus2 /> {t("school.fees.generate")}
          </Button>
        </div>
      </div>
      {raw?.totals && (
        <div className="mb-4 grid grid-cols-3 gap-3 text-center">
          {(["billed", "paid", "balance"] as const).map((k) => (
            <div key={k} className="surface p-3">
              <p className="text-xs text-muted-foreground">{t(`school.fees.${k === "paid" ? "collected" : k === "balance" ? "outstanding" : "billed"}` as TKey)}</p>
              <p className="font-bold">{f.money(pickNum(raw.totals as Rec, k))}</p>
            </div>
          ))}
        </div>
      )}
      <DataTable
        rows={q.data ? asList<Rec>(q.data, "records") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          {
            key: "student",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div>
                <p className="font-medium">{fullName(r.student?.user as Rec)}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono ltr-nums">{pickStr(r, "student.user.uniqueId")}</span> · {pickStr(r, "student.class.name")} {pickStr(r, "student.section.name")}
                </p>
              </div>
            ),
          },
          { key: "fee", header: t("school.fees.feeName"), cell: (r) => `${pickStr(r, "feeStructure.name")}${r.period ? ` · ${r.period}` : ""}` },
          { key: "due", header: t("common.dueDate"), cell: (r) => f.date(r.dueDate), mobileHidden: true },
          { key: "final", header: t("school.fees.final"), cell: (r) => f.money(r.finalAmount), align: "end" },
          { key: "balance", header: t("school.fees.balance"), cell: (r) => <span className={pickNum(r, "balance") > 0 ? "font-semibold text-destructive" : ""}>{f.money(r.balance)}</span>, align: "end" },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={toneFor(r.isOverdue ? "OVERDUE" : String(r.status))}>{tx(`enums.feeStatus.${r.isOverdue && r.status !== "PAID" ? "OVERDUE" : r.status}`)}</Badge> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) =>
              pickNum(r, "balance") > 0 && r.status !== "WAIVED" ? (
                <div className="flex justify-end gap-1">
                  <Button size="sm" onClick={() => setPay(r)}>
                    <HandCoins /> {t("school.fees.recordPayment")}
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t("school.fees.installments")} title={t("school.fees.installments")} onClick={() => setPlan(r)}>
                    <Layers />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t("school.fees.remind")} title={t("school.fees.remind")} onClick={() => void remind(r)}>
                    <BellRing />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t("school.fees.waive")} title={t("school.fees.waive")} onClick={() => setWaive(r)}>
                    <Percent />
                  </Button>
                </div>
              ) : null,
          },
        ]}
      />
      {pay && <PaymentModal record={pay} onClose={() => setPay(null)} />}
      {plan && <InstallmentModal record={plan} onClose={() => setPlan(null)} />}
      {waive && <WaiveModal record={waive} onClose={() => setWaive(null)} />}
      {generate && <GenerateModal onClose={() => setGenerate(false)} />}
    </div>
  );
}

function PaymentModal({ record, installment, onClose }: { record: Rec; installment?: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [form, setForm] = useState({ amount: String(installment ? pickNum(installment, "amount") - pickNum(installment, "paidAmount") : pickNum(record, "balance")), method: "CASH", transactionId: "", paidAt: todayISODate(), remarks: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => api.post<Rec>(E.fee.pay(String(record.id)), compact({ amount: Number(form.amount), method: form.method, transactionId: form.transactionId, paidAt: dateInputToISO(form.paidAt), remarks: form.remarks, installmentId: installment?.id })),
    {
      onSuccess: ({ data }) => {
        const p = (data?.payment ?? data) as Rec;
        toast.success(t("school.fees.paymentRecorded", { no: String(p?.receiptNumber ?? "") }));
        invalidate(E.fee.records, E.fee.summary, E.fee.payments, E.fee.defaulters);
        if (p?.id) void downloadFile(E.fee.receiptPdf(String(p.id)), `receipt-${p.receiptNumber ?? p.id}.pdf`).catch(() => undefined);
        onClose();
      },
    }
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.recordPayment")}
      description={`${fullName(record.student?.user as Rec)} · ${pickStr(record, "feeStructure.name")} · ${t("school.fees.balance")}: ${f.money(record.balance)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            <Receipt /> {t("school.fees.recordPayment")}
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); void m.run(); }}>
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.amount")} error={m.fieldErrors.amount}>
            <Input type="number" min={1} value={form.amount} onChange={set("amount")} />
          </Field>
          <Field label={t("school.fees.method")}>
            <Select value={form.method} onChange={set("method")} options={METHODS.map((x) => ({ value: x, label: tx(`enums.payment.${x}`) }))} />
          </Field>
          <Field label={t("school.fees.transactionId")} optional>
            <Input value={form.transactionId} onChange={set("transactionId")} />
          </Field>
          <Field label={t("school.fees.paidAt")}>
            <Input type="date" value={form.paidAt} onChange={set("paidAt")} />
          </Field>
        </FormGrid>
        <Field label={t("common.remarks")} optional>
          <Input value={form.remarks} onChange={set("remarks")} />
        </Field>
      </form>
    </Modal>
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
              <Input type="date" value={first} onChange={(e) => setFirst(e.target.value)} />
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

function GenerateModal({ onClose }: { onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const structures = asList<Rec>(useApi<unknown>(E.fee.structures, { isActive: "true" }).data, "structures");
  const now = new Date();
  const [form, setForm] = useState({ feeStructureId: "", classId: "", sectionId: "", dueDate: todayISODate(), period: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, notify: true });
  const m = useMutation(() => api.post<Rec>(E.fee.generate, compact({ ...form, dueDate: dateInputToISO(form.dueDate) })), {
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
          <Select value={form.feeStructureId} onChange={(e) => setForm((p) => ({ ...p, feeStructureId: e.target.value }))} options={structures.map((s) => ({ value: String(s.id), label: `${s.name} · ${tx(`enums.frequency.${s.frequency}`)}` }))} placeholder={t("common.selectPlaceholder")} />
        </Field>
        <FormGrid>
          <Field label={t("common.class")} optional>
            <Select value={form.classId} onChange={(e) => setForm((p) => ({ ...p, classId: e.target.value, sectionId: "" }))} options={classOptions} placeholder={t("school.fees.allClassesFee")} />
          </Field>
          <Field label={t("common.section")} optional>
            <Select value={form.sectionId} onChange={(e) => setForm((p) => ({ ...p, sectionId: e.target.value }))} options={sectionsOf(form.classId)} placeholder={t("comms.compose.allSections")} disabled={!form.classId} />
          </Field>
          <Field label={t("common.dueDate")} error={m.fieldErrors.dueDate}>
            <Input type="date" value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} />
          </Field>
          <Field label={t("school.fees.period")} optional>
            <Input value={form.period} onChange={(e) => setForm((p) => ({ ...p, period: e.target.value }))} placeholder={t("school.fees.periodPh")} />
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
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("school.fees.newStructure")}
        </Button>
      </div>
      <DataTable
        rows={q.data ? asList<Rec>(q.data, "structures") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "name", header: t("school.fees.feeName"), primary: true, cell: (r) => <span className="font-medium">{String(r.name)}</span> },
          { key: "type", header: t("school.fees.feeType"), cell: (r) => tx(`enums.feeType.${r.feeType}`) },
          { key: "class", header: t("common.class"), cell: (r) => pickStr(r, "class.name") || t("school.fees.allClassesFee") },
          { key: "freq", header: t("school.fees.frequency"), cell: (r) => tx(`enums.frequency.${r.frequency}`) },
          { key: "amount", header: t("common.amount"), cell: (r) => <span className="font-semibold">{f.money(r.amount)}</span>, align: "end" },
          { key: "active", header: t("common.status"), cell: (r) => <Badge tone={r.isActive === false ? "neutral" : "quiet"}>{r.isActive === false ? t("common.inactive") : t("common.active")}</Badge> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end">
                <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                  <Pencil />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("common.delete")}
                  onClick={async () => {
                    if (!(await confirm({ title: t("common.confirmDelete"), body: String(r.name), danger: true, confirmLabel: t("common.delete") }))) return;
                    try {
                      await api.delete(E.fee.structure(String(r.id)));
                      invalidate(E.fee.structures);
                      toast.success(t("common.deletedOk"));
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  <Trash2 />
                </Button>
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
          <Field label={t("school.fees.lateFee")} optional>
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
      <div className="mb-4 flex justify-end gap-2">
        <Button variant="outline" onClick={() => setMode("sibling")}>
          <Users /> {t("school.fees.siblingDiscount")}
        </Button>
        <Button onClick={() => setMode("student")}>
          <Percent /> {t("school.fees.newDiscount")}
        </Button>
      </div>
      <DataTable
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
                size="icon-sm"
                variant="ghost"
                aria-label={t("common.delete")}
                onClick={async () => {
                  if (!(await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") }))) return;
                  try {
                    await api.delete(E.fee.discount(String(r.id)));
                    invalidate(E.fee.discounts);
                    toast.success(t("common.deletedOk"));
                  } catch (e) {
                    toast.error((e as Error).message);
                  }
                }}
              >
                <Trash2 />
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
            <Input type="date" value={form.expiryDate} onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))} />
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
  const q = useApi<unknown>(E.fee.payments, { page, limit: 25 });
  return (
    <DataTable
      rows={q.data ? asList<Rec>(q.data, "payments") : undefined}
      loading={q.loading}
      error={q.error}
      onRetry={() => void q.reload()}
      meta={q.meta}
      onPage={setPage}
      rowKey={(r) => String(r.id)}
      columns={[
        { key: "receipt", header: t("school.fees.receipt"), primary: true, cell: (r) => <span className="font-mono ltr-nums">{String(r.receiptNumber ?? "—")}</span> },
        {
          key: "student",
          header: t("common.student"),
          // The API nests the student under the fee record: payment.feeRecord.student.user.
          cell: (r) => {
            const st = (r.student ?? r.feeRecord?.student) as Rec | undefined;
            const name = fullName((st?.user ?? st) as Rec);
            if (!name) return "—";
            return (
              <div className="min-w-0">
                <p className="truncate font-medium">{name}</p>
                <p className="truncate text-xs text-muted-foreground ltr-nums">{[pickStr(st, "user.uniqueId"), pickStr(r, "feeRecord.feeStructure.name")].filter(Boolean).join(" · ")}</p>
              </div>
            );
          },
        },
        { key: "amount", header: t("common.amount"), cell: (r) => <span className="font-semibold">{f.money(r.amount)}</span>, align: "end" },
        { key: "method", header: t("school.fees.method"), cell: (r) => tx(`enums.payment.${r.method}`) },
        { key: "date", header: t("school.fees.paidAt"), cell: (r) => f.date(r.paidAt ?? r.createdAt) },
        {
          key: "actions",
          header: "",
          align: "end",
          cell: (r) => (
            <Button size="sm" variant="outline" onClick={() => void downloadFile(E.fee.receiptPdf(String(r.id)), `receipt-${r.receiptNumber ?? r.id}.pdf`).catch((e: Error) => toast.error(e.message))}>
              <Download /> {t("school.fees.receipt")}
            </Button>
          ),
        },
      ]}
    />
  );
}

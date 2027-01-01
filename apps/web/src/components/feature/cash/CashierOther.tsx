"use client";
/** Money that is not a fee: canteen wallet top-ups and library fines. */
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BookMarked, HandCoins, UtensilsCrossed, Wallet } from "lucide-react";
import { api } from "@/lib/api/client";
import { useApi, useMutation } from "@/lib/api/hooks";
import { CASH, parseAmount, refreshCash, useDrawer } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { DrawerClosedNotice, OpenDrawerModal } from "./DrawerGate";

type Tab = "canteen" | "library";
export interface WalletRow {
  studentId: string;
  name: string;
  uniqueId: string;
  className: string | null;
  sectionName: string | null;
  balance: number;
}
export interface FineRow {
  loanId: string;
  borrower: { name: string; uniqueId: string; role: string };
  book: string;
  fine: number;
  since: string | null;
}
/** How a canteen top-up may be paid at the counter. */
export const TOPUP_METHODS = ["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA"];
const QUICK = [100, 200, 500, 1000];
/** The most one top-up may be (the API says the same). */
export const TOPUP_MAX = 50_000;

export function CashierOther() {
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
  const wanted: Tab = sp?.get("tab") === "library" ? "library" : "canteen";
  const [tab, setTab] = useState<Tab>(wanted);
  useEffect(() => setTab(wanted), [wanted]);
  const drawer = useDrawer();
  const drawerOpen = !!drawer.data?.session;
  return (
    <div className="page-container" data-testid="cashier-other">
      <PageHeader icon={<UtensilsCrossed />} area="clay" title={t("cash.other.title")} description={t("cash.other.sub")} />
      {drawer.data !== undefined && !drawerOpen && <DrawerClosedNotice soft={tab === "canteen"} className="mb-4" />}
      <Tabs
        className="mb-5"
        label={t("cash.other.title")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          router.replace(`${pathname}?tab=${v}`);
        }}
        items={[
          { value: "canteen", label: t("cash.other.tabCanteen"), icon: <UtensilsCrossed /> },
          { value: "library", label: t("cash.other.tabLibrary"), icon: <BookMarked /> },
        ]}
      />
      {tab === "canteen" ? <Canteen drawerOpen={drawerOpen} /> : <Fines drawerOpen={drawerOpen} />}
    </div>
  );
}

function Canteen({ drawerOpen }: { drawerOpen: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [top, setTop] = useState<WalletRow | null>(null);
  const term = search.trim();
  const q = useApi<WalletRow[]>(CASH.wallets, { search: term.length >= 2 ? term : undefined, page, limit: 20 });
  return (
    <div data-testid="canteen-topup">
      <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("cash.collect.searchPlaceholder")} className="mb-4 w-full sm:max-w-md [&_input]:h-12 [&_input]:text-base" />
      <DataTable
        rows={Array.isArray(q.data) ? q.data : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => r.studentId}
        onRowClick={setTop}
        lead={(r) => <Avatar name={r.name} size={38} />}
        empty={term.length >= 2 ? <EmptyState illustration="search" title={t("school.fees.collectNoMatch", { q: term })} description={t("cash.collect.noMatchHint")} /> : <EmptyState area="clay" icon={<Wallet className="h-7 w-7" aria-hidden />} title={t("cash.other.noWallets")} description={t("cash.other.noWalletsHint")} />}
        columns={[
          {
            key: "name",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{r.name}</p>
                <p className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                  <bdi className="ltr-nums">{shortClassLabel(r.className ?? "", r.sectionName || undefined)}</bdi> · <bdi className="ltr-nums">{r.uniqueId}</bdi>
                </p>
              </div>
            ),
          },
          { key: "balance", header: t("cash.other.inWallet"), trailing: true, align: "end", cell: (r) => <span className="num-block font-semibold">{f.money(r.balance)}</span> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <Button size="sm" onClick={() => setTop(r)} data-testid="topup-open">
                <HandCoins /> {t("cash.other.topUp")}
              </Button>
            ),
          },
        ]}
      />
      {top && <TopUpModal wallet={top} drawerOpen={drawerOpen} onClose={() => setTop(null)} />}
    </div>
  );
}

function TopUpModal({ wallet: w, drawerOpen, onClose }: { wallet: WalletRow; drawerOpen: boolean; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [amountText, setAmountText] = useState("");
  const [method, setMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [touched, setTouched] = useState(false);
  const [opening, setOpening] = useState(false);
  const [done, setDone] = useState<{ amount: number; balance: number } | null>(null);
  const amount = parseAmount(amountText);
  const cash = method === "CASH";
  const needsDrawer = cash && !drawerOpen;
  const [checking, setChecking] = useState(false);
  const errors = { amount: amount <= 0 ? t("cash.entry.needAmount") : amount > TOPUP_MAX ? t("cash.other.tooMuch", { amount: f.money(TOPUP_MAX) }) : !Number.isInteger(amount) ? t("cash.other.wholeRupees") : undefined, reference: !cash && !reference.trim() ? t("cash.collect.needReference") : undefined };
  const m = useMutation(() => api.post<{ transactionId: string; balance: number }>(CASH.topup(w.studentId), { amount, method, ...(cash ? {} : { reference: reference.trim() }) }), {
    onSuccess: ({ data }) => {
      refreshCash();
      setDone({ amount, balance: data?.balance ?? w.balance + amount });
    },
    onError: (e) => {
      if (e.code === "CASH_DRAWER_CLOSED") refreshCash();
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (errors.amount || errors.reference || m.pending) return;
    if (needsDrawer) return setOpening(true);
    setChecking(true);
  };
  // The same question as for a fee: one look at the amount before it is saved.
  if (checking && !done)
    return (
      <Modal
        open
        onOpenChange={(o) => !o && !m.pending && setChecking(false)}
        title={t("cash.other.confirmTitle")}
        footer={
          <>
            <Button variant="outline" disabled={m.pending} onClick={() => setChecking(false)}>
              {t("common.back")}
            </Button>
            <Button autoFocus loading={m.pending} onClick={() => !m.pending && void m.run()} data-testid="topup-confirm">
              {t("cash.collect.take", { amount: f.money(amount) })}
            </Button>
          </>
        }
      >
        <FormError message={m.error?.message} />
        <p className="num-block font-display text-3xl font-semibold leading-tight">{f.money(amount)}</p>
        <p className="mt-2 text-[15px]">{t("cash.other.confirmLine", { amount: f.money(amount), name: w.name, method: tx(`enums.payment.${method}`) })}</p>
      </Modal>
    );
  if (done)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("cash.other.topUpDoneTitle")} footer={<Button autoFocus onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div role="status" className="flex flex-col items-center text-center" data-testid="topup-done">
          <DrawnTick size={64} />
          <p className="mt-3 font-display text-xl font-semibold leading-snug">{t("cash.other.topUpDone", { amount: f.money(done.amount), name: w.name })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("cash.other.newBalance", { amount: f.money(done.balance) })}</p>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.other.topUpTitle")}
      description={
        <>
          {w.name} · {t("cash.other.nowInWallet", { amount: f.money(w.balance) })}
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="topup-save">
            {needsDrawer ? t("cash.collect.openFirst") : amount > 0 ? t("cash.collect.take", { amount: f.money(amount) }) : t("cash.other.topUp")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="topup-form">
        <FormError message={m.error?.message} />
        <Field label={t("common.amount")} error={touched ? errors.amount : m.fieldErrors.amount}>
          <Input autoFocus inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} className="h-14 font-display text-2xl font-semibold ltr-nums" data-testid="topup-amount" />
        </Field>
        <div className="flex flex-wrap gap-2" aria-label={t("cash.other.quick")}>
          {QUICK.map((n) => (
            <Button key={n} type="button" variant="soft" size="sm" onClick={() => setAmountText(String(n))}>
              {f.money(n)}
            </Button>
          ))}
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("school.fees.howPaid")}</p>
          <ChipGroup single label={t("school.fees.method")} value={[method]} onChange={(v) => setMethod(v[0] ?? "CASH")} options={TOPUP_METHODS.map((x) => ({ value: x, label: tx(`enums.payment.${x}`) }))} />
        </div>
        {needsDrawer && <p className="rounded-2xl border border-warning/40 bg-warning/[.1] px-3.5 py-3 text-sm font-medium text-[hsl(var(--warning-ink))]">{t("cash.collect.cashNeedsDrawer")}</p>}
        {!cash && (
          <Field label={t("cash.collect.reference")} error={touched ? errors.reference : undefined}>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} className="ltr-nums" maxLength={100} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
      <OpenDrawerModal open={opening} onClose={() => setOpening(false)} />
    </Modal>
  );
}

function Fines({ drawerOpen }: { drawerOpen: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pay, setPay] = useState<FineRow | null>(null);
  const term = search.trim();
  const q = useApi<FineRow[]>(CASH.fines, { search: term.length >= 2 ? term : undefined, page, limit: 20 });
  return (
    <div data-testid="library-fines">
      <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("cash.other.searchFines")} className="mb-4 w-full sm:max-w-md [&_input]:h-12 [&_input]:text-base" />
      <DataTable
        rows={Array.isArray(q.data) ? q.data : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => r.loanId}
        onRowClick={setPay}
        empty={term.length >= 2 ? <EmptyState illustration="search" title={t("school.fees.collectNoMatch", { q: term })} /> : <EmptyState illustration="done" title={t("cash.other.noFines")} description={t("cash.other.noFinesHint")} />}
        columns={[
          {
            key: "name",
            header: t("cash.other.borrower"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{r.borrower?.name}</p>
                <p className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                  {tx(`enums.role.${r.borrower?.role}`, r.borrower?.role)} · <bdi className="ltr-nums">{r.borrower?.uniqueId}</bdi>
                </p>
              </div>
            ),
          },
          { key: "book", header: t("cash.other.book"), meta: true, cell: (r) => <bdi>{r.book}</bdi> },
          { key: "since", header: t("cash.other.since"), mobileHidden: true, nowrap: true, cell: (r) => f.date(r.since) },
          { key: "amount", header: t("cash.other.fine"), trailing: true, align: "end", cell: (r) => <span className="num-block font-semibold text-destructive">{f.money(r.fine)}</span> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <Button size="sm" onClick={() => setPay(r)} data-testid="fine-open">
                <HandCoins /> {t("cash.other.takeFine")}
              </Button>
            ),
          },
        ]}
      />
      {pay && <FineModal fine={pay} drawerOpen={drawerOpen} onClose={() => setPay(null)} />}
    </div>
  );
}

function FineModal({ fine: r, drawerOpen, onClose }: { fine: FineRow; drawerOpen: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [opening, setOpening] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const m = useMutation(() => api.post<{ loanId: string; amount: number }>(CASH.payFine(r.loanId), {}), {
    onSuccess: ({ data }) => {
      refreshCash();
      setDone(data?.amount ?? r.fine);
    },
    onError: (e) => {
      if (e.code === "CASH_DRAWER_CLOSED") refreshCash();
    },
  });
  const submit = () => {
    if (m.pending) return;
    if (!drawerOpen) return setOpening(true);
    void m.run();
  };
  if (done !== null)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("cash.other.fineDoneTitle")} footer={<Button autoFocus onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div role="status" className="flex flex-col items-center text-center" data-testid="fine-done">
          <DrawnTick size={64} />
          <p className="mt-3 font-display text-xl font-semibold leading-snug">{t("school.fees.receivedFrom", { amount: f.money(done), name: r.borrower?.name ?? "" })}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("cash.other.fineFor")} <bdi>{r.book}</bdi>
          </p>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.other.takeFine")}
      description={r.borrower?.name}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button autoFocus loading={m.pending} onClick={submit} data-testid="fine-save">
            {drawerOpen ? t("cash.collect.take", { amount: f.money(r.fine) }) : t("cash.collect.openFirst")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <p className="num-block font-display text-4xl font-semibold leading-tight">{f.money(r.fine)}</p>
        <p className="text-[15px]">
          {t("cash.other.fineFor")} <bdi className="font-medium">{r.book}</bdi>
        </p>
        <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{t("cash.other.fineCashOnly")}</p>
        {!drawerOpen && <p className="rounded-2xl border border-warning/40 bg-warning/[.1] px-3.5 py-3 text-sm font-medium text-[hsl(var(--warning-ink))]">{t("cash.collect.cashNeedsDrawer")}</p>}
      </div>
      <OpenDrawerModal open={opening} onClose={() => setOpening(false)} />
    </Modal>
  );
}

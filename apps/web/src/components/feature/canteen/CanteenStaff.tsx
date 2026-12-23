"use client";
/** Canteen counter for the principal, administration and canteen-manager staff. */
import { useState } from "react";
import { BarChart3, ChefHat, CheckCheck, Pencil, Plus, Receipt, Trash2, UtensilsCrossed, Wallet } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { DutyHolders } from "@/components/feature/library/LibraryStaff";
import { DishImage, OrderCard, pkDateKey, refreshCanteen, useDishName } from "./CanteenFamily";

const CATEGORIES = ["MEAL", "SNACK", "DRINK", "DESSERT", "FRUIT", "OTHER"] as const;
const DAYS = ["0", "1", "2", "3", "4", "5", "6"] as const;

// ═════════ Orders / kitchen ═════════

export function CanteenOrdersDesk() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const name = useDishName();
  const [date, setDate] = useState(pkDateKey());
  const [status, setStatus] = useState<"" | "PLACED" | "PREPARING" | "READY" | "COLLECTED" | "CANCELLED">("");
  const [page, setPage] = useState(1);
  const prep = useApi<Rec>(E.canteen.prep, { date });
  const orders = useApi<Rec[]>(E.canteen.orders, { date, status: status || undefined, page, limit: 50 });
  const move = useMutation((id: string, to: string) => api.patch(E.canteen.orderStatus(id), { status: to }), { onSuccess: refreshCanteen, onError: (e) => toast.error(e.message) });
  const bulk = useMutation((ids: string[], to: string) => api.post<Rec>(E.canteen.bulkStatus, { orderIds: ids, status: to }), {
    onSuccess: () => {
      toast.success(t("canteen.order.updated"));
      refreshCanteen();
    },
    onError: (e) => toast.error(e.message),
  });
  const cancel = useMutation((id: string) => api.post(E.canteen.orderCancel(id), {}), { onSuccess: refreshCanteen, onError: (e) => toast.error(e.message) });
  const { confirm, dialog } = useConfirm();
  const p = prep.data ?? {};
  const totals = (p.totals ?? {}) as Rec;
  const rows = asList<Rec>(orders.data);
  const openIds = (from: string[]) => rows.filter((o) => from.includes(String(o.status))).map((o) => String(o.id));
  const next: Record<string, { to: string; label: string }> = {
    PLACED: { to: "PREPARING", label: t("canteen.order.markPreparing") },
    PREPARING: { to: "READY", label: t("canteen.order.markReady") },
    READY: { to: "COLLECTED", label: t("canteen.order.markCollected") },
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("canteen.menu.date")} className="w-48">
          <Input type="date" value={date} onChange={(e) => { setDate(e.target.value || pkDateKey()); setPage(1); }} />
        </Field>
        <div className="flex flex-wrap gap-2 pb-0.5">
          <Button variant="outline" loading={bulk.pending} disabled={openIds(["PLACED", "PREPARING"]).length === 0} onClick={() => void bulk.run(openIds(["PLACED", "PREPARING"]), "READY")}>
            <ChefHat /> {t("canteen.order.allReady")}
          </Button>
          <Button variant="outline" loading={bulk.pending} disabled={openIds(["READY"]).length === 0} onClick={() => void bulk.run(openIds(["READY"]), "COLLECTED")}>
            <CheckCheck /> {t("canteen.order.allCollected")}
          </Button>
        </div>
      </div>
      <StatGrid cols={4}>
        <StatCard loading={prep.initialLoading} icon={<Receipt />} label={t("canteen.reports.orders")} value={f.number(num(totals.orders))} />
        <StatCard loading={prep.initialLoading} tone="amber" icon={<ChefHat />} label={tx("canteen.status.PREPARING")} value={f.number(num(totals.PREPARING) + num(totals.PLACED))} />
        <StatCard loading={prep.initialLoading} tone="blue" icon={<UtensilsCrossed />} label={tx("canteen.status.READY")} value={f.number(num(totals.READY))} />
        <StatCard loading={prep.initialLoading} tone="violet" icon={<Wallet />} label={t("canteen.reports.revenue")} value={f.money(num(totals.revenue))} />
      </StatGrid>
      {prep.error && !prep.data && <ErrorState error={prep.error} onRetry={() => void prep.reload()} className="surface" />}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={t("canteen.order.byItem")} bodyClassName="p-0">
          {asList<Rec>(p.byItem).length === 0 ? (
            <EmptyState compact title={t("canteen.order.none")} />
          ) : (
            <ul className="divide-y">
              {asList<Rec>(p.byItem).map((i) => (
                <li key={String(i.itemId)} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" dir="auto">
                      {name(i)}
                    </span>
                    <span className="text-lg font-bold ltr-nums">{f.number(num(i.quantity))}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {Object.entries((i.byClass ?? {}) as Record<string, number>)
                      .map(([c, n]) => `${c}: ${n}`)
                      .join(" · ")}
                    {num(i.pending) > 0 ? ` · ${t("canteen.order.pending", { n: f.number(num(i.pending)) })}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={t("canteen.order.byClass")} bodyClassName="p-0">
          {asList<Rec>(p.byClass).length === 0 ? (
            <EmptyState compact title={t("canteen.order.none")} />
          ) : (
            <ul className="divide-y">
              {asList<Rec>(p.byClass).map((c) => (
                <li key={String(c.className)} className="px-5 py-3 text-sm">
                  <p className="font-semibold">{String(c.className)}</p>
                  <p className="text-xs text-muted-foreground">
                    {asList<Rec>(c.orders)
                      .map((o) => `${o.student?.name ?? ""} (${tx(`canteen.status.${o.status}`)})`)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <Panel
        title={t("canteen.tabs.today")}
        bodyClassName="p-0"
        action={
          <Select
            aria-label={t("common.status")}
            value={status}
            onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }}
            placeholder={t("common.all")}
            options={["PLACED", "PREPARING", "READY", "COLLECTED", "CANCELLED"].map((s) => ({ value: s, label: tx(`canteen.status.${s}`) }))}
          />
        }
      >
        {orders.error && !orders.data ? (
          <ErrorState error={orders.error} onRetry={() => void orders.reload()} />
        ) : orders.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState compact title={t("canteen.order.none")} />
        ) : (
          <ul className="divide-y">
            {rows.map((o) => (
              <OrderCard
                key={String(o.id)}
                order={o}
                actions={
                  <div className="flex flex-wrap justify-end gap-2">
                    {next[String(o.status)] && (
                      <Button size="sm" onClick={() => void move.run(String(o.id), next[String(o.status)]!.to)}>
                        {next[String(o.status)]!.label}
                      </Button>
                    )}
                    {["PLACED", "PREPARING", "READY"].includes(String(o.status)) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          if (await confirm({ title: t("canteen.order.cancel"), body: t("canteen.order.cancelBody"), danger: true })) void cancel.run(String(o.id));
                        }}
                      >
                        {t("canteen.order.cancel")}
                      </Button>
                    )}
                  </div>
                }
              />
            ))}
          </ul>
        )}
        {orders.meta && orders.meta.totalPages > 1 && (
          <div className="border-t p-3">
            <Pagination page={page} totalPages={orders.meta.totalPages} total={orders.meta.total} onPage={setPage} />
          </div>
        )}
      </Panel>
      {dialog}
    </div>
  );
}

// ═════════ Menu ═════════

export function CanteenMenuManager() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const name = useDishName();
  const { confirm, dialog } = useConfirm();
  const items = useApi<Rec[]>(E.canteen.items, { includeHidden: "true" });
  const [editing, setEditing] = useState<Rec | "new" | null>(null);
  const [day, setDay] = useState(pkDateKey(1));
  const dayMenu = useApi<Rec>(E.canteen.menu, { date: day });
  const [picked, setPicked] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const list = asList<Rec>(items.data);
  const dayIds = picked ?? asList<Rec>(dayMenu.data?.items).map((i) => String(i.id));
  const remove = useMutation((id: string) => api.delete(E.canteen.item(id)), { onSuccess: () => { refreshCanteen(); }, onError: (e) => toast.error(e.message) });
  const saveDay = useMutation(() => api.put(E.canteen.menuDay(day), { itemIds: dayIds, note: (note ?? dayMenu.data?.note ?? "") || null }), {
    onSuccess: () => { toast.success(t("canteen.menu.saved")); setPicked(null); setNote(null); refreshCanteen(); },
  });
  const resetDay = useMutation(() => api.delete(E.canteen.menuDay(day)), { onSuccess: () => { setPicked(null); setNote(null); refreshCanteen(); }, onError: (e) => toast.error(e.message) });
  return (
    <div className="space-y-6">
      <Panel
        title={t("canteen.tabs.menu")}
        bodyClassName="p-0"
        action={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus /> {t("canteen.item.add")}
          </Button>
        }
      >
        {items.error && !items.data ? (
          <ErrorState error={items.error} onRetry={() => void items.reload()} />
        ) : items.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : list.length === 0 ? (
          <EmptyState icon={<UtensilsCrossed className="h-7 w-7" />} title={t("canteen.item.none")} />
        ) : (
          <ul className="divide-y">
            {list.map((i) => (
              <li key={String(i.id)} className="flex flex-wrap items-center gap-3 p-4">
                <DishImage url={i.imageUrl} className="h-12 w-12" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold" dir="auto">
                    {name(i)} {i.nameUr && <span className="text-sm font-normal text-muted-foreground">· {String(locale === "ur" ? i.nameEn : i.nameUr)}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tx(`canteen.category.${i.category}`)} · {asList<number>(i.availableDays).map((d) => tx(`canteen.days.${d}`)).join(", ") || "—"}
                    {i.dailyStock != null ? ` · ${t("canteen.item.stock")}: ${f.number(num(i.dailyStock))}` : ""}
                  </p>
                </div>
                <b className="ltr-nums">{f.money(num(i.price))}</b>
                {!i.isAvailable && <Badge tone="neutral">{t("common.inactive")}</Badge>}
                <Button size="icon-sm" variant="ghost" aria-label={t("canteen.item.edit")} onClick={() => setEditing(i)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("canteen.item.remove")} onClick={async () => { if (await confirm({ title: t("canteen.item.remove"), danger: true })) void remove.run(String(i.id)); }}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={t("canteen.menu.setCustom")} description={dayMenu.data?.customMenu ? t("canteen.menu.custom") : undefined}>
        <div className="space-y-4">
          <Field label={t("canteen.menu.date")} className="w-48">
            <Input type="date" value={day} onChange={(e) => { setDay(e.target.value || pkDateKey(1)); setPicked(null); setNote(null); }} />
          </Field>
          <ChipGroup label={t("canteen.tabs.menu")} options={list.filter((i) => i.isAvailable).map((i) => ({ value: String(i.id), label: name(i) }))} value={dayIds} onChange={(v) => setPicked(v)} />
          <Field label={t("canteen.menu.note")} optional>
            <Input value={note ?? String(dayMenu.data?.note ?? "")} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          <FormError message={saveDay.error?.message} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void saveDay.run()} loading={saveDay.pending}>
              {t("common.save")}
            </Button>
            {dayMenu.data?.customMenu && (
              <Button variant="outline" onClick={() => void resetDay.run()} loading={resetDay.pending}>
                {t("canteen.menu.resetCustom")}
              </Button>
            )}
          </div>
        </div>
      </Panel>
      {editing && <ItemForm item={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
      {dialog}
    </div>
  );
}

function ItemForm({ item, onClose }: { item?: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [v, setV] = useState({
    nameEn: String(item?.nameEn ?? ""),
    nameUr: String(item?.nameUr ?? ""),
    price: item ? String(num(item.price)) : "",
    category: String(item?.category ?? "MEAL"),
    imageUrl: String(item?.imageUrl ?? ""),
    dailyStock: item?.dailyStock == null ? "" : String(item.dailyStock),
    dietaryTags: asList<string>(item?.dietaryTags).join(", "),
  });
  const [days, setDays] = useState<string[]>(item ? asList<number>(item.availableDays).map(String) : ["1", "2", "3", "4", "5", "6"]);
  const [visible, setVisible] = useState(item ? !!item.isAvailable : true);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));
  const body = () => ({
    nameEn: v.nameEn.trim(),
    nameUr: v.nameUr.trim() || null,
    price: Number(v.price),
    category: v.category,
    imageUrl: v.imageUrl.trim() || null,
    dailyStock: v.dailyStock === "" ? null : Number(v.dailyStock),
    dietaryTags: v.dietaryTags.split(",").map((s) => s.trim()).filter(Boolean),
    availableDays: days.map(Number),
    isAvailable: visible,
  });
  const m = useMutation(() => (item ? api.put(E.canteen.item(String(item.id)), body()) : api.post(E.canteen.items, body())), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      refreshCanteen();
      onClose();
    },
  });
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={item ? t("canteen.item.edit") : t("canteen.item.add")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!v.nameEn.trim() || v.price === ""}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label={t("canteen.item.nameEn")} error={fe.nameEn}>
            <Input value={v.nameEn} onChange={set("nameEn")} maxLength={120} />
          </Field>
          <Field label={t("canteen.item.nameUr")} optional error={fe.nameUr}>
            <Input value={v.nameUr} onChange={set("nameUr")} dir="rtl" lang="ur" maxLength={120} />
          </Field>
          <Field label={t("canteen.item.price")} error={fe.price}>
            <Input type="number" min={0} inputMode="numeric" value={v.price} onChange={set("price")} />
          </Field>
          <Field label={t("canteen.item.category")}>
            <Select value={v.category} onChange={set("category")} options={CATEGORIES.map((c) => ({ value: c, label: tx(`canteen.category.${c}`) }))} />
          </Field>
          <Field label={t("canteen.item.stock")} hint={t("canteen.item.stockHint")} optional error={fe.dailyStock}>
            <Input type="number" min={0} value={v.dailyStock} onChange={set("dailyStock")} />
          </Field>
          <Field label={t("canteen.item.image")} optional error={fe.imageUrl}>
            <Input type="url" dir="ltr" placeholder="https://" value={v.imageUrl} onChange={set("imageUrl")} />
          </Field>
        </FormGrid>
        <Field label={t("canteen.item.tags")} optional>
          <Input value={v.dietaryTags} onChange={set("dietaryTags")} placeholder="halal, vegetarian" />
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t("canteen.item.days")}</p>
          <ChipGroup label={t("canteen.item.days")} options={DAYS.map((d) => ({ value: d, label: tx(`canteen.days.${d}`) }))} value={days} onChange={setDays} />
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={visible} onCheckedChange={setVisible} aria-label={t("canteen.item.visible")} />
          {t("canteen.item.visible")}
        </label>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

// ═════════ Wallets ═════════

const CASH = ["CASH", "BANK_TRANSFER", "CHEQUE", "JAZZCASH", "EASYPAYSA", "CARD"] as const;

export function CanteenWallets() {
  const { t } = useI18n();
  const f = useFormat();
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [topping, setTopping] = useState<Rec | null>(null);
  const list = useApi<Rec[]>(E.canteen.wallets, { q: q || undefined, lowOnly: lowOnly ? "true" : undefined, page, limit: 30 });
  const rows = asList<Rec>(list.data);
  return (
    <Panel title={t("canteen.tabs.wallets")} bodyClassName="p-0">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("canteen.wallet.search")} className="flex-1" />
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={lowOnly} onCheckedChange={(c) => { setLowOnly(c); setPage(1); }} aria-label={t("canteen.wallet.lowOnly")} />
          {t("canteen.wallet.lowOnly")}
        </label>
      </div>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.reload()} />
      ) : list.initialLoading ? (
        <div className="p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState compact title={t("common.noResults")} />
      ) : (
        <ul className="divide-y">
          {rows.map((w) => (
            <li key={String(w.studentId)} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{String(w.name)}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="ltr-nums">{String(w.uniqueId)}</span> · {String(w.className)}
                </p>
              </div>
              {w.lowBalance && <Badge tone="danger">{t("canteen.wallet.low")}</Badge>}
              <b className="ltr-nums">{f.money(num(w.balance))}</b>
              <Button size="sm" variant="outline" onClick={() => setTopping(w)}>
                <Wallet /> {t("canteen.wallet.topUp")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.meta && list.meta.totalPages > 1 && (
        <div className="border-t p-3">
          <Pagination page={page} totalPages={list.meta.totalPages} total={list.meta.total} onPage={setPage} />
        </div>
      )}
      {topping && <CashTopUp wallet={topping} onClose={() => setTopping(null)} />}
    </Panel>
  );
}

function CashTopUp({ wallet, onClose }: { wallet: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<(typeof CASH)[number]>("CASH");
  const [reference, setReference] = useState("");
  const m = useMutation(() => api.post(E.canteen.topUp(String(wallet.studentId)), { amount: Number(amount), method, reference: reference.trim() || undefined }), {
    onSuccess: () => {
      toast.success(t("canteen.wallet.toppedUp"));
      refreshCanteen();
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("canteen.wallet.topUpCash")}
      description={`${wallet.name} · ${wallet.uniqueId}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!(Number(amount) > 0)}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("canteen.wallet.amount")} error={m.fieldErrors.amount}>
          <Input type="number" min={1} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label={t("canteen.wallet.method")}>
          <Select value={method} onChange={(e) => setMethod(e.target.value as (typeof CASH)[number])} options={CASH.map((c) => ({ value: c, label: tx(`enums.payment.${c}`) }))} />
        </Field>
        <Field label={t("canteen.wallet.reference")} optional>
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
        </Field>
        <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

// ═════════ Reports ═════════

export function CanteenReports() {
  const { t } = useI18n();
  const f = useFormat();
  const name = useDishName();
  const [from, setFrom] = useState(pkDateKey(-29));
  const [to, setTo] = useState(pkDateKey());
  const sales = useApi<Rec>(E.canteen.reportSales, { from, to });
  const top = useApi<Rec[]>(E.canteen.reportTopItems, { from, to, limit: 10 });
  const wallets = useApi<Rec>(E.canteen.reportWallets);
  const s = (sales.data?.totals ?? {}) as Rec;
  const days = asList<Rec>(sales.data?.days);
  const max = Math.max(1, ...days.map((d) => num(d.revenue)));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("canteen.reports.from")} className="w-44">
          <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label={t("canteen.reports.to")} className="w-44">
          <Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </Field>
      </div>
      {sales.error && !sales.data && <ErrorState error={sales.error} onRetry={() => void sales.reload()} className="surface" />}
      <StatGrid cols={4}>
        <StatCard loading={sales.initialLoading} icon={<BarChart3 />} label={t("canteen.reports.revenue")} value={f.money(num(s.revenue))} hint={`${t("canteen.reports.orders")}: ${f.number(num(s.orders))}`} />
        <StatCard loading={sales.initialLoading} tone="rose" icon={<Receipt />} label={t("canteen.reports.cancelled")} value={f.number(num(s.cancelled))} />
        <StatCard loading={sales.initialLoading} tone="blue" icon={<Wallet />} label={t("canteen.reports.topUps")} value={f.money(num(s.topUps))} />
        <StatCard loading={wallets.initialLoading} tone="amber" icon={<Wallet />} label={t("canteen.reports.totalBalance")} value={f.money(num(wallets.data?.totalBalance))} hint={`${t("canteen.reports.lowCount")}: ${f.number(num(wallets.data?.lowBalance))}`} />
      </StatGrid>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Panel title={t("canteen.reports.sales")}>
          {days.length === 0 ? (
            <EmptyState compact />
          ) : (
            <div className="flex h-48 items-end gap-1" role="img" aria-label={t("canteen.reports.sales")}>
              {days.map((d) => (
                <div key={String(d.date)} className="flex flex-1 flex-col items-center justify-end" title={`${f.date(d.date)} · ${f.money(num(d.revenue))} · ${f.number(num(d.orders))}`}>
                  <div className="w-full rounded-t bg-primary/80" style={{ height: `${Math.max(2, (num(d.revenue) / max) * 100)}%` }} />
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title={t("canteen.reports.topItems")} bodyClassName="p-0">
          {asList<Rec>(top.data).length === 0 ? (
            <EmptyState compact />
          ) : (
            <ol className="divide-y">
              {asList<Rec>(top.data).map((r) => (
                <li key={String(r.item?.id ?? r.rank)} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <span className="w-5 text-muted-foreground ltr-nums">{f.number(num(r.rank))}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{name(r.item ?? {})}</span>
                  <span className="text-xs text-muted-foreground">{t("canteen.reports.sold", { n: f.number(num(r.quantity)) })}</span>
                  <b className="ltr-nums">{f.money(num(r.revenue))}</b>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}

// ═════════ Rules + managers ═════════

export function CanteenSettingsPanel() {
  const { t, tx } = useI18n();
  const toast = useToast();
  const q = useApi<Rec>(E.canteen.settings);
  const [draft, setDraft] = useState<Rec | null>(null);
  const v: Rec = draft ?? {
    isOpen: q.data?.isOpen ?? true,
    orderCutoff: q.data?.orderCutoff ?? "09:30",
    maxAdvanceDays: String(q.data?.maxAdvanceDays ?? 7),
    allowStudentOrders: q.data?.allowStudentOrders ?? true,
    lowBalanceThreshold: String(q.data?.lowBalanceThreshold ?? 200),
    openDays: asList<number>(q.data?.openDays).map(String),
  };
  const set = (k: string, val: unknown) => setDraft({ ...v, [k]: val });
  const save = useMutation(
    () =>
      api.put(E.canteen.settings, {
        isOpen: !!v.isOpen,
        orderCutoff: String(v.orderCutoff),
        maxAdvanceDays: Number(v.maxAdvanceDays),
        allowStudentOrders: !!v.allowStudentOrders,
        lowBalanceThreshold: Number(v.lowBalanceThreshold),
        openDays: (v.openDays as string[]).map(Number),
      }),
    { onSuccess: () => { toast.success(t("canteen.settings.saved")); setDraft(null); void q.reload(); } }
  );
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Panel title={t("canteen.tabs.settings")}>
        {q.initialLoading ? (
          <ListSkeleton rows={4} />
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={!!v.isOpen} onCheckedChange={(c) => set("isOpen", c)} aria-label={t("canteen.settings.isOpen")} />
              {t("canteen.settings.isOpen")}
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={!!v.allowStudentOrders} onCheckedChange={(c) => set("allowStudentOrders", c)} aria-label={t("canteen.settings.studentOrders")} />
              {t("canteen.settings.studentOrders")}
            </label>
            <FormGrid cols={3}>
              <Field label={t("canteen.settings.cutoff")} error={save.fieldErrors.orderCutoff}>
                <Input type="time" value={String(v.orderCutoff)} onChange={(e) => set("orderCutoff", e.target.value)} />
              </Field>
              <Field label={t("canteen.settings.advance")} error={save.fieldErrors.maxAdvanceDays}>
                <Input type="number" min={0} max={60} value={String(v.maxAdvanceDays)} onChange={(e) => set("maxAdvanceDays", e.target.value)} />
              </Field>
              <Field label={t("canteen.settings.lowBalance")} error={save.fieldErrors.lowBalanceThreshold}>
                <Input type="number" min={0} value={String(v.lowBalanceThreshold)} onChange={(e) => set("lowBalanceThreshold", e.target.value)} />
              </Field>
            </FormGrid>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t("canteen.settings.openDays")}</p>
              <ChipGroup label={t("canteen.settings.openDays")} options={DAYS.map((d) => ({ value: d, label: tx(`canteen.days.${d}`) }))} value={v.openDays as string[]} onChange={(d) => set("openDays", d)} />
            </div>
            <FormError message={save.error && !Object.keys(save.fieldErrors).length ? save.error.message : undefined} />
            <Button type="submit" loading={save.pending} disabled={!draft}>
              {t("common.saveChanges")}
            </Button>
          </form>
        )}
      </Panel>
      <DutyHolders path={E.canteen.managers} itemPath={E.canteen.manager} title={t("canteen.settings.managers")} hint={t("canteen.settings.managersHint")} empty={t("canteen.settings.noManagers")} addLabel={t("canteen.settings.addManager")} />
    </div>
  );
}

export function CanteenStaffTabs({ canAdminister }: { canAdminister: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"today" | "menu" | "wallets" | "reports" | "settings">("today");
  const items = [
    { value: "today" as const, label: t("canteen.tabs.today") },
    { value: "menu" as const, label: t("canteen.tabs.menu") },
    { value: "wallets" as const, label: t("canteen.tabs.wallets") },
    { value: "reports" as const, label: t("canteen.tabs.reports") },
    ...(canAdminister ? [{ value: "settings" as const, label: t("canteen.tabs.settings") }] : []),
  ];
  return (
    <div className="space-y-6">
      <Tabs label={t("canteen.title")} value={tab} onChange={setTab} items={items} />
      {tab === "today" && <CanteenOrdersDesk />}
      {tab === "menu" && <CanteenMenuManager />}
      {tab === "wallets" && <CanteenWallets />}
      {tab === "reports" && <CanteenReports />}
      {tab === "settings" && canAdminister && <CanteenSettingsPanel />}
    </div>
  );
}

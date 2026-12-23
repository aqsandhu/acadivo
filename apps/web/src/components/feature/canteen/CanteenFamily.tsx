"use client";
/** Canteen for a parent (per child) or a student (self): wallet, top-up, daily limit, lunch orders. */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CreditCard, Minus, Plus, ShoppingBag, UtensilsCrossed, Wallet, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { isGatewayOff } from "@/components/learner/FeesView";

export const orderTone = (s?: string): Tone => (s === "READY" ? "success" : s === "COLLECTED" ? "neutral" : s === "CANCELLED" ? "danger" : s === "PREPARING" ? "warning" : "info");
export const refreshCanteen = () => invalidate("/canteen");

/** YYYY-MM-DD of a date in Pakistan time (UTC+5, no DST). */
export function pkDateKey(offsetDays = 0, now: Date = new Date()): string {
  return new Date(now.getTime() + 5 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
}

/** A localized dish name: Urdu when the app is in Urdu and the dish has one. */
const ORDER_ERRORS = ["DAILY_LIMIT_EXCEEDED", "INSUFFICIENT_BALANCE", "OUT_OF_STOCK", "ORDERING_CLOSED", "ORDER_IN_PROGRESS"];
/** Order errors in the reader's language (the API's own text is English). */
export function orderErrorText(tx: (key: string) => string, e: { code?: string; message?: string } | undefined | null): string | undefined {
  if (!e) return undefined;
  return e.code && ORDER_ERRORS.includes(e.code) ? tx(`canteen.cart.errors.${e.code}`) : e.message;
}

export function useDishName() {
  const { locale } = useI18n();
  return (i: Rec) => (locale === "ur" && i.nameUr ? String(i.nameUr) : String(i.nameEn ?? ""));
}

export function DishImage({ url, className }: { url?: string | null; className?: string }) {
  const safe = typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
  return (
    <div className={cn("flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-chart-3/15 text-chart-3", className)}>
      {safe ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt="" loading="lazy" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        <UtensilsCrossed className="h-6 w-6" aria-hidden />
      )}
    </div>
  );
}

export function OrderCard({ order, actions }: { order: Rec; actions?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const name = useDishName();
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          <span className="ltr-nums">{String(order.orderNumber)}</span> · {f.date(order.forDate)}
        </p>
        <p className="text-xs text-muted-foreground">
          {order.student?.name}
          {order.className ? ` · ${order.className}` : ""}
        </p>
        <ul className="mt-1 text-sm">
          {asList<Rec>(order.items).map((i) => (
            <li key={String(i.itemId)}>
              <span className="ltr-nums">{f.number(num(i.quantity))}×</span> {name(i)}
            </li>
          ))}
        </ul>
        {order.notes && <p className="mt-1 text-xs italic text-muted-foreground">“{String(order.notes)}”</p>}
      </div>
      <div className="flex flex-col items-end gap-2">
        <Badge tone={orderTone(order.status)}>{tx(`canteen.status.${order.status}`)}</Badge>
        <b className="ltr-nums">{f.money(num(order.total))}</b>
        {actions}
      </div>
    </li>
  );
}

/** Everything a family sees for one student. */
export function CanteenFamily({ studentId, studentName, isStudent }: { studentId: string; studentName?: string; isStudent?: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"order" | "orders">("order");
  const settings = useApi<Rec>(E.canteen.settings);
  const studentOff = isStudent && settings.data && settings.data.allowStudentOrders === false;
  return (
    <div className="space-y-6">
      <WalletCard studentId={studentId} studentName={studentName} canSetLimit={!isStudent} onlineAvailable={settings.data?.onlineTopupAvailable !== false} />
      {studentOff ? (
        <p role="status" className="rounded-xl border border-info/40 bg-info/10 p-3 text-sm text-muted-foreground">
          {t("canteen.family.studentOff")}
        </p>
      ) : null}
      <Tabs
        label={t("canteen.title")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "order", label: t("canteen.tabs.order") },
          { value: "orders", label: t("canteen.tabs.myOrders") },
        ]}
      />
      {tab === "order" ? studentOff ? null : <OrderLunch studentId={studentId} isStudent={isStudent} onPlaced={() => setTab("orders")} /> : <FamilyOrders studentId={studentId} />}
    </div>
  );
}

function WalletCard({ studentId, studentName, canSetLimit, onlineAvailable }: { studentId: string; studentName?: string; canSetLimit?: boolean; onlineAvailable: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const w = useApi<Rec>(E.canteen.wallet(studentId));
  const [topUp, setTopUp] = useState(false);
  const [limitOpen, setLimitOpen] = useState(false);
  const d = w.data ?? {};
  if (w.error && !w.data) return <ErrorState error={w.error} onRetry={() => void w.reload()} className="surface" />;
  const loading = w.initialLoading;
  return (
    <>
      <StatGrid cols={3}>
        <StatCard loading={loading} tone={d.lowBalance ? "rose" : "primary"} icon={<Wallet />} label={t("canteen.wallet.balance")} value={f.money(num(d.balance))} hint={d.lowBalance ? t("canteen.wallet.low") : studentName} />
        <StatCard loading={loading} tone="amber" icon={<ShoppingBag />} label={t("canteen.wallet.todaySpent")} value={f.money(num(d.todaySpent))} />
        <StatCard loading={loading} tone="blue" icon={<CreditCard />} label={t("canteen.wallet.dailyLimit")} value={d.dailyLimit == null ? t("canteen.wallet.noLimit") : f.money(num(d.dailyLimit))} />
      </StatGrid>
      <div className="flex flex-wrap gap-2">
        {onlineAvailable && (
          <Button onClick={() => setTopUp(true)}>
            <CreditCard /> {t("canteen.wallet.topUpOnline")}
          </Button>
        )}
        {canSetLimit && (
          <Button variant="outline" onClick={() => setLimitOpen(true)}>
            {t("canteen.wallet.setLimit")}
          </Button>
        )}
      </div>
      {!onlineAvailable && (
        <p role="status" className="rounded-xl border border-info/40 bg-info/10 p-3 text-sm text-muted-foreground">
          {t("canteen.wallet.onlineOff")}
        </p>
      )}
      {asList<Rec>(d.recent).length > 0 && (
        <Panel title={t("canteen.wallet.history")} bodyClassName="p-0">
          <ul className="divide-y">
            {asList<Rec>(d.recent).map((x) => (
              <li key={String(x.id)} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span>
                  {tx(`canteen.txn.${x.type}`)}
                  {x.status !== "COMPLETED" ? ` · ${String(x.status).toLowerCase()}` : ""}
                  <span className="ms-2 text-xs text-muted-foreground">{f.dateTime(x.createdAt)}</span>
                </span>
                <b className={cn("ltr-nums", num(x.amount) < 0 ? "text-destructive" : "text-success")}>
                  {num(x.amount) > 0 ? "+" : "−"}
                  {f.money(Math.abs(num(x.amount)))}
                </b>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {topUp && <OnlineTopUp studentId={studentId} onClose={() => setTopUp(false)} />}
      {limitOpen && <LimitModal studentId={studentId} current={d.dailyLimit} onClose={() => setLimitOpen(false)} />}
    </>
  );
}

const ONLINE = ["JAZZCASH", "EASYPAYSA", "CARD"] as const;

function OnlineTopUp({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState("500");
  const [method, setMethod] = useState<(typeof ONLINE)[number]>("JAZZCASH");
  const [session, setSession] = useState<Rec | null>(null);
  const start = useMutation(() => api.post<Rec>(E.canteen.topUpOnline(studentId), { amount: Number(amount), method }), {
    onSuccess: (r) => {
      const s = (r.data ?? {}) as Rec;
      if (s.isTestMode) setSession(s);
      else if (/^https?:\/\//i.test(String(s.checkoutUrl ?? ""))) window.location.assign(String(s.checkoutUrl));
    },
  });
  const confirmPay = useMutation((success: boolean) => api.post<Rec>(E.canteen.confirmTopUp(String(session?.transactionId)), { success }), {
    onSuccess: (r) => {
      if (r.data?.transaction?.status === "COMPLETED") toast.success(t("canteen.wallet.toppedUp"));
      refreshCanteen();
      onClose();
    },
  });
  const off = isGatewayOff(start.error);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("canteen.wallet.topUpOnline")}
      footer={
        session ? (
          <>
            <Button variant="outline" onClick={() => void confirmPay.run(false)} loading={confirmPay.pending}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void confirmPay.run(true)} loading={confirmPay.pending}>
              {t("canteen.wallet.confirmPay")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void start.run()} loading={start.pending} disabled={!(Number(amount) >= 50) || off}>
              {t("common.continue")}
            </Button>
          </>
        )
      }
    >
      {session ? (
        <p className="rounded-lg border border-info/40 bg-info/10 p-3 text-sm">{t("canteen.wallet.testMode")}</p>
      ) : (
        <div className="space-y-4">
          <ChipGroup label={t("canteen.wallet.method")} single options={ONLINE.map((v) => ({ value: v, label: tx(`enums.payment.${v}`) }))} value={[method]} onChange={(v) => v[0] && setMethod(v[0])} />
          <Field label={t("canteen.wallet.amount")} error={start.fieldErrors.amount}>
            <Input type="number" inputMode="numeric" min={50} max={50000} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {[300, 500, 1000, 2000].map((a) => (
              <Button key={a} size="sm" variant="outline" type="button" onClick={() => setAmount(String(a))}>
                <span className="ltr-nums">{a}</span>
              </Button>
            ))}
          </div>
          <FormError message={off ? t("canteen.wallet.onlineOff") : start.error && !Object.keys(start.fieldErrors).length ? start.error.message : undefined} />
        </div>
      )}
      <FormError message={confirmPay.error?.message} />
    </Modal>
  );
}

function LimitModal({ studentId, current, onClose }: { studentId: string; current: unknown; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState(current == null ? "" : String(current));
  const m = useMutation(() => api.put(E.canteen.walletLimit(studentId), { dailyLimit: v === "" ? null : Number(v) }), {
    onSuccess: () => {
      toast.success(t("canteen.wallet.limitSaved"));
      refreshCanteen();
      onClose();
    },
  });
  return (
    <Modal
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={t("canteen.wallet.dailyLimit")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("canteen.wallet.amount")} hint={t("canteen.wallet.limitHint")} error={m.fieldErrors.dailyLimit ?? m.error?.message}>
        <Input type="number" min={0} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />
      </Field>
    </Modal>
  );
}

function OrderLunch({ studentId, isStudent, onPlaced }: { studentId: string; isStudent?: boolean; onPlaced: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const name = useDishName();
  const [date, setDate] = useState(pkDateKey());
  const menu = useApi<Rec>(E.canteen.menu, { date });
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  useEffect(() => setCart({}), [date]);
  const items = asList<Rec>(menu.data?.items);
  const byId = useMemo(() => new Map(items.map((i) => [String(i.id), i])), [items]);
  const total = Object.entries(cart).reduce((a, [id, q]) => a + num(byId.get(id)?.price) * q, 0);
  const place = useMutation(
    () =>
      api.post<Rec>(E.canteen.orders, {
        ...(isStudent ? {} : { studentId }),
        forDate: date,
        items: Object.entries(cart).filter(([, q]) => q > 0).map(([itemId, quantity]) => ({ itemId, quantity })),
        notes: notes.trim() || undefined,
      }),
    {
      onSuccess: () => {
        toast.success(t("canteen.cart.placed"));
        setCart({});
        setNotes("");
        refreshCanteen();
        onPlaced();
      },
    }
  );
  const days = Array.from({ length: 7 }, (_, i) => pkDateKey(i));
  // The API sends a stable code for why ordering is closed; translate it (the English reason is only a fallback).
  const closedWhy = (m: Rec) => {
    const code = m.closedCode ? String(m.closedCode) : "";
    if (!code) return m.closedReason ? String(m.closedReason) : "";
    return tx(`canteen.menu.closedWhy.${code}`, String(m.closedReason ?? ""))
      .replace("{time}", String(m.cutoff ?? ""))
      .replace("{n}", String(m.maxAdvanceDays ?? ""));
  };
  const dietLabel = (tag: string) => tx(`canteen.item.diet.${tag.trim().toLowerCase()}`, tag);
  const bump = (id: string, d: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(10, (c[id] ?? 0) + d)) }));
  const open = !!menu.data?.orderingOpen;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-4">
        <div role="radiogroup" aria-label={t("canteen.menu.date")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === date}
              onClick={() => setDate(d)}
              className={cn("flex min-w-[76px] flex-col items-center rounded-xl border px-3 py-2 text-sm transition-colors", d === date ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
            >
              <span className="text-xs opacity-80">{tx(`canteen.days.${new Date(`${d}T00:00:00Z`).getUTCDay()}`)}</span>
              <span className="font-semibold">{f.dayMonth(`${d}T12:00:00Z`)}</span>
            </button>
          ))}
        </div>
        {menu.data && (
          <p className={cn("flex items-center gap-2 text-sm", open ? "text-success" : "text-muted-foreground")}>
            <CalendarDays className="h-4 w-4" aria-hidden />
            {open ? t("canteen.menu.open", { time: String(menu.data.cutoff) }) : `${t("canteen.menu.closed")}${closedWhy(menu.data) ? ` — ${closedWhy(menu.data)}` : ""}`}
          </p>
        )}
        {menu.data?.note && <p className="rounded-lg bg-muted p-3 text-sm">{String(menu.data.note)}</p>}
        {menu.error && !menu.data ? (
          <ErrorState error={menu.error} onRetry={() => void menu.reload()} className="surface" />
        ) : menu.initialLoading ? (
          <div className="surface p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : items.length === 0 ? (
          <div className="surface">
            <EmptyState icon={<UtensilsCrossed className="h-7 w-7" />} title={t("canteen.menu.nothing")} />
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {items.map((i) => {
              const id = String(i.id);
              const qty = cart[id] ?? 0;
              const soldOut = i.remaining === 0;
              return (
                <li key={id} className="surface flex gap-3 p-3">
                  <DishImage url={i.imageUrl} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-tight" dir="auto">
                      {name(i)}
                    </p>
                    <p className="text-sm font-medium text-primary ltr-nums">{f.money(num(i.price))}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone="outline">{tx(`canteen.category.${i.category}`)}</Badge>
                      {asList<string>(i.dietaryTags).map((tag) => (
                        <Badge key={tag} tone="neutral">
                          {dietLabel(tag)}
                        </Badge>
                      ))}
                      {i.remaining != null && <Badge tone={soldOut ? "danger" : "warning"}>{soldOut ? t("canteen.item.soldOut") : t("canteen.item.left", { n: f.number(num(i.remaining)) })}</Badge>}
                    </div>
                  </div>
                  <div className="flex flex-col items-center justify-center gap-1">
                    <Button size="icon-sm" variant="outline" aria-label={t("canteen.cart.add")} disabled={!open || soldOut || (i.remaining != null && qty >= num(i.remaining))} onClick={() => bump(id, 1)}>
                      <Plus />
                    </Button>
                    <span className="min-w-[1.5rem] text-center font-semibold ltr-nums" aria-live="polite">
                      {qty}
                    </span>
                    <Button size="icon-sm" variant="ghost" aria-label={t("canteen.cart.remove")} disabled={qty === 0} onClick={() => bump(id, -1)}>
                      <Minus />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <Panel title={t("canteen.cart.title")} className="h-fit lg:sticky lg:top-20">
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">{t("canteen.cart.empty")}</p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-1 text-sm">
              {Object.entries(cart)
                .filter(([, q]) => q > 0)
                .map(([id, q]) => (
                  <li key={id} className="flex justify-between gap-2">
                    <span>
                      <span className="ltr-nums">{q}×</span> {byId.get(id) ? name(byId.get(id)!) : ""}
                    </span>
                    <span className="ltr-nums">{f.money(num(byId.get(id)?.price) * q)}</span>
                  </li>
                ))}
            </ul>
            <div className="flex justify-between border-t pt-2 font-semibold">
              <span>{t("canteen.cart.total")}</span>
              <span className="ltr-nums">{f.money(total)}</span>
            </div>
            <Field label={t("canteen.cart.notes")} optional>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={300} />
            </Field>
            <FormError message={orderErrorText(tx, place.error)} />
            <Button className="w-full" onClick={() => void place.run()} loading={place.pending} disabled={!open}>
              <ShoppingBag /> {t("canteen.cart.place")}
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
}

function FamilyOrders({ studentId }: { studentId: string }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<Rec[]>(E.canteen.orders, { studentId, limit: 50 });
  const cancel = useMutation((id: string) => api.post(E.canteen.orderCancel(id), {}), {
    onSuccess: () => {
      toast.success(t("canteen.order.cancelled"));
      refreshCanteen();
    },
    onError: (e) => {
      toast.error(orderErrorText(tx, e) ?? e.message);
      // 409 CONFLICT: the kitchen started this order a moment ago — show its new status.
      if (e.status === 409) {
        refreshCanteen();
        void q.reload();
      }
    },
  });
  const rows = asList<Rec>(q.data);
  return (
    <Panel title={t("canteen.tabs.myOrders")} bodyClassName="p-0">
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : q.initialLoading ? (
        <div className="p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState compact icon={<ShoppingBag className="h-7 w-7" />} title={t("canteen.order.none")} />
      ) : (
        <ul className="divide-y">
          {rows.map((o) => (
            <OrderCard
              key={String(o.id)}
              order={o}
              actions={
                o.status === "PLACED" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      if (await confirm({ title: t("canteen.order.cancel"), body: t("canteen.order.cancelBody"), danger: true, confirmLabel: t("canteen.order.cancel"), cancelLabel: t("canteen.order.keep") })) void cancel.run(String(o.id));
                    }}
                  >
                    <XCircle /> {t("canteen.order.cancel")}
                  </Button>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
      {dialog}
    </Panel>
  );
}

"use client";
/** Canteen for a parent (per child) or a student (self): wallet, top-up, daily limit, lunch orders. */
import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Apple, CalendarDays, Check, ChevronUp, CreditCard, CupSoda, IceCreamCone, Info, Minus, Plus, Sandwich, ShoppingBag, Soup, UtensilsCrossed, Wallet, XCircle, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AREA, type Area } from "@/lib/areas";
import { AreaIcon } from "@/components/ui/area-icon";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { isGatewayOff } from "@/components/learner/FeesView";
import { shown } from "@/lib/i18n/names";
import { ScrollRow } from "@/components/ui/scroll-row";

export const orderTone = (s?: string): Tone => (s === "READY" ? "success" : s === "COLLECTED" ? "neutral" : s === "CANCELLED" ? "danger" : s === "PREPARING" ? "warning" : "info");
export const refreshCanteen = () => invalidate("/canteen");

/** YYYY-MM-DD of a date in Pakistan time (UTC+5, no DST). */
export function pkDateKey(offsetDays = 0, now: Date = new Date()): string {
  return new Date(now.getTime() + 5 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
}

/** One day of the week strip: can it be ordered for, and is there anything on its menu? */
export interface DayInfo {
  open: boolean;
  items: number;
}
/** The day the order page should open on: the first one that takes orders and has a menu (else the first that takes orders). */
export function firstOpenDay(days: string[], info: Record<string, DayInfo | undefined>): string | undefined {
  return days.find((d) => info[d]?.open && info[d]!.items > 0) ?? days.find((d) => info[d]?.open);
}
/** Money already ordered for one day (cancelled orders do not count): what the daily limit is checked against. */
export function orderedFor(orders: Rec[], date: string): number {
  return orders.filter((o) => String(o.forDate ?? "").slice(0, 10) === date && o.status !== "CANCELLED").reduce((a, o) => a + num(o.total), 0);
}

export interface PlacedOrder {
  date: string;
  lines: { name: string; qty: number; amount: number }[];
  total: number;
  /** Wallet money left after this order; null when the wallet was not loaded. */
  walletLeft: number | null;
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

/** Each kind of food has one simple drawing and one colour, so a child finds "drink" without reading. */
const FOOD: Record<string, { icon: LucideIcon; area: Area }> = {
  MEAL: { icon: Soup, area: "coral" },
  SNACK: { icon: Sandwich, area: "marigold" },
  DRINK: { icon: CupSoda, area: "sky" },
  DESSERT: { icon: IceCreamCone, area: "rose" },
  FRUIT: { icon: Apple, area: "leaf" },
  OTHER: { icon: UtensilsCrossed, area: "clay" },
};

export function DishImage({ url, className, category }: { url?: string | null; className?: string; category?: unknown }) {
  const safe = typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
  const kind = FOOD[String(category ?? "OTHER")] ?? FOOD.OTHER!;
  const Icon = kind.icon;
  return (
    <div className={cn("relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl", AREA[kind.area].soft, AREA[kind.area].text, className)}>
      {safe ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt="" loading="lazy" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        <>
          {/* a plate under the drawing */}
          <span aria-hidden className="absolute bottom-[14%] h-[10%] w-[58%] rounded-[50%] bg-current opacity-[.14]" />
          <Icon className="relative h-[46%] w-[46%]" strokeWidth={1.7} aria-hidden />
        </>
      )}
    </div>
  );
}

const STEPS = ["PLACED", "PREPARING", "READY", "COLLECTED"] as const;

/** Where an order is, as four steps: received, being cooked, ready, handed over. */
export function OrderSteps({ status }: { status: string }) {
  const { tx } = useI18n();
  const at = STEPS.indexOf(status as (typeof STEPS)[number]);
  if (at < 0) return null;
  return (
    <ol className="mt-3 grid grid-cols-4" aria-label={tx(`canteen.status.${status}`)}>
      {STEPS.map((st, i) => {
        const done = i <= at;
        return (
          <li key={st} aria-current={i === at ? "step" : undefined} className="relative flex flex-col items-center gap-1 text-center">
            {i > 0 && <span aria-hidden className={cn("absolute end-1/2 top-[9px] h-0.5 w-full", done ? "bg-success" : "bg-border")} />}
            <span aria-hidden className={cn("relative z-[1] flex h-5 w-5 items-center justify-center rounded-full border-2", done ? "border-success bg-success text-success-foreground" : "border-border bg-card", i === at && "ring-4 ring-success/20")}>
              {done && <Check className="h-3 w-3" strokeWidth={3.5} />}
            </span>
            <span className={cn("text-[12px] leading-tight", i === at ? "font-semibold text-foreground" : "text-muted-foreground")}>{tx(`canteen.status.${st}`)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function OrderCard({ order, actions, steps }: { order: Rec; actions?: React.ReactNode; steps?: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const name = useDishName();
  void t;
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 font-display font-semibold">
            <span>{f.longDay(`${String(order.forDate).slice(0, 10)}T12:00:00Z`)}</span>
            <span className="ltr-nums text-xs font-normal text-muted-foreground">{String(order.orderNumber)}</span>
          </p>
          {(order.student?.name || order.className) && (
            <p className="text-sm text-muted-foreground">
              <bdi>{order.student?.name}</bdi>
              {order.className ? (
                <>
                  {" · "}
                  <bdi>{shown.cls(order.className)}</bdi>
                </>
              ) : null}
            </p>
          )}
          <ul className="mt-1.5 space-y-0.5 text-[15px]">
            {asList<Rec>(order.items).map((i) => (
              <li key={String(i.itemId)} className="flex items-baseline gap-2">
                <span className="ltr-nums min-w-6 font-semibold text-area-clay">{f.number(num(i.quantity))}×</span> <bdi>{name(i)}</bdi>
              </li>
            ))}
          </ul>
          {order.notes && <p dir="auto" className="mt-1.5 rounded-xl bg-muted/60 px-3 py-1.5 text-sm text-muted-foreground">“{String(order.notes)}”</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          <b className="font-display text-base ltr-nums">{f.money(num(order.total))}</b>
          {(!steps || order.status === "CANCELLED") && <Badge tone={orderTone(order.status)}>{tx(`canteen.status.${order.status}`)}</Badge>}
          {actions}
        </div>
      </div>
      {steps && <OrderSteps status={String(order.status)} />}
    </li>
  );
}

/** Everything a family sees for one student. */
export function CanteenFamily({ studentId, studentName, isStudent }: { studentId: string; studentName?: string; isStudent?: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useUrlTab<"order" | "orders">("order", ["order", "orders"]);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const settings = useApi<Rec>(E.canteen.settings);
  const studentOff = isStudent && settings.data && settings.data.allowStudentOrders === false;
  // Same request as the order tab's first one. A school with no dish at all has not opened its canteen here:
  // say so once, instead of a "low balance" wallet and seven empty days.
  const todayMenu = useApi<Rec>(E.canteen.menu, { date: pkDateKey() });
  if (todayMenu.data?.hasItems === false) {
    return (
      <div className="surface" data-testid="canteen-not-set-up">
        <EmptyState area="clay" title={t("canteen.family.notSetUp")} description={t(isStudent ? "canteen.family.notSetUpSubStudent" : "canteen.family.notSetUpSub")} />
      </div>
    );
  }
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
      {tab === "order" ? studentOff ? null : <OrderLunch studentId={studentId} isStudent={isStudent} onPlaced={setPlaced} /> : <FamilyOrders studentId={studentId} onOrder={studentOff ? undefined : () => setTab("order")} />}
      {placed && (
        <PlacedSheet
          order={placed}
          onClose={(seeOrders) => {
            setPlaced(null);
            if (seeOrders) setTab("orders");
          }}
        />
      )}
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
      <section className="surface relative overflow-hidden" aria-label={t("canteen.wallet.balance")}>
        <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-4 p-5", d.lowBalance ? "bg-destructive/[.05]" : "bg-area-clay/[.06]")}>
          <AreaIcon area="clay" solid size={52}>
            <Wallet />
          </AreaIcon>
          <div className="min-w-0 flex-1 basis-40">
            <p className="text-sm text-muted-foreground">
              {t("canteen.wallet.balance")}
              {studentName ? (
                <>
                  {" · "}
                  <bdi>{studentName}</bdi>
                </>
              ) : null}
            </p>
            {loading ? (
              <Skeleton className="mt-1 h-9 w-32" />
            ) : (
              <p className="num-block font-display text-[32px] font-semibold leading-tight">{f.money(num(d.balance))}</p>
            )}
            {d.lowBalance && !loading && (
              <p className="mt-0.5 inline-flex items-center gap-1.5 text-sm font-semibold text-[hsl(var(--destructive-ink))]">
                <AlertTriangle className="h-4 w-4" aria-hidden /> {t("canteen.wallet.low")}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full [&>*]:max-sm:flex-1">
            {onlineAvailable && (
              <Button onClick={() => setTopUp(true)} className="max-sm:h-12">
                <CreditCard /> {t("canteen.wallet.topUpOnline")}
              </Button>
            )}
            {canSetLimit && (
              <Button variant="outline" onClick={() => setLimitOpen(true)} className="max-sm:h-12">
                {t("canteen.wallet.setLimit")}
              </Button>
            )}
          </div>
        </div>
        {!loading && (
          <div className="border-t px-5 py-3.5">
            <p className="text-[15px]">
              {d.dailyLimit == null
                ? t("canteen.wallet.spentWordsNoLimit", { spent: f.money(num(d.todaySpent)) })
                : t("canteen.wallet.spentWords", { spent: f.money(num(d.todaySpent)), limit: f.money(num(d.dailyLimit)) })}
            </p>
            {d.dailyLimit != null && num(d.dailyLimit) > 0 && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={num(d.dailyLimit)} aria-valuenow={Math.min(num(d.todaySpent), num(d.dailyLimit))} aria-label={t("canteen.wallet.todaySpent")}>
                <div className={cn("h-full rounded-full", num(d.todaySpent) >= num(d.dailyLimit) ? "bg-warning" : "bg-area-clay")} style={{ width: `${Math.min(100, (num(d.todaySpent) / num(d.dailyLimit)) * 100)}%` }} />
              </div>
            )}
            <dl className="sr-only">
              <dt>{t("canteen.wallet.todaySpent")}</dt>
              <dd>{f.money(num(d.todaySpent))}</dd>
              <dt>{t("canteen.wallet.dailyLimit")}</dt>
              <dd>{d.dailyLimit == null ? t("canteen.wallet.noLimit") : f.money(num(d.dailyLimit))}</dd>
            </dl>
          </div>
        )}
      </section>
      {!onlineAvailable && (
        <p role="status" className="flex items-start gap-2.5 rounded-2xl border border-info/40 bg-info/10 p-3.5 text-sm text-foreground/80">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--info-ink))]" aria-hidden />
          {t("canteen.wallet.onlineOff")}
        </p>
      )}
      {asList<Rec>(d.recent).length > 0 && (
        <details className="surface group overflow-hidden">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-5 text-sm font-semibold hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
            {t("canteen.wallet.history")}
            <ChevronUp className="h-4 w-4 rotate-180 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden />
          </summary>
          <ul className="divide-y border-t">
            {asList<Rec>(d.recent).map((x) => (
              <li key={String(x.id)} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span className="flex flex-col">
                  <span className="font-medium">
                    {tx(`canteen.txn.${x.type}`)}
                    {x.status !== "COMPLETED" ? ` · ${String(x.status).toLowerCase()}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">{f.dateTime(x.createdAt)}</span>
                </span>
                <b className={cn("ltr-nums", num(x.amount) < 0 ? "text-[hsl(var(--destructive-ink))]" : "text-[hsl(var(--success-ink))]")}>
                  {num(x.amount) > 0 ? "+" : "−"}
                  {f.money(Math.abs(num(x.amount)))}
                </b>
              </li>
            ))}
          </ul>
        </details>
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

/** After ordering: what was ordered, for which day, what it cost and what is left in the wallet. */
function PlacedSheet({ order, onClose }: { order: PlacedOrder; onClose: (seeOrders: boolean) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <Modal open onOpenChange={(o) => !o && onClose(false)} size="sm" title={t("canteen.cart.placed")} description={t("canteen.cart.placedFor", { day: f.longDay(`${order.date}T12:00:00Z`) })}>
      <div className="flex flex-col items-center gap-4 pb-1" data-testid="canteen-placed">
        <DrawnTick size={68} />
        <ul className="w-full space-y-1.5 rounded-2xl bg-muted/60 px-4 py-3 text-[15px]">
          {order.lines.map((l) => (
            <li key={l.name} className="flex justify-between gap-3">
              <span className="min-w-0">
                <span className="ltr-nums font-semibold text-area-clay">{f.number(l.qty)}×</span> <bdi>{l.name}</bdi>
              </span>
              <span className="ltr-nums shrink-0">{f.money(l.amount)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 border-t pt-2 font-semibold">
            <span>{t("canteen.cart.total")}</span>
            <span className="ltr-nums">{f.money(order.total)}</span>
          </li>
        </ul>
        {order.walletLeft != null && <p className="text-center text-sm text-muted-foreground">{t("canteen.cart.walletLeft", { amount: f.money(order.walletLeft) })}</p>}
        <div className="grid w-full gap-2">
          <Button size="lg" onClick={() => onClose(true)}>
            {t("canteen.cart.seeOrders")}
          </Button>
          <Button size="lg" variant="ghost" onClick={() => onClose(false)}>
            {t("canteen.cart.orderMore")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function OrderLunch({ studentId, isStudent, onPlaced }: { studentId: string; isStudent?: boolean; onPlaced: (o: PlacedOrder) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const name = useDishName();
  const [date, setDate] = useState(pkDateKey());
  const menu = useApi<Rec>(E.canteen.menu, { date });
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  useEffect(() => setCart({}), [date]);
  // Open on the first day that can really be ordered for (not on a Sunday or a day whose orders have closed),
  // and mark the closed days in the strip. Seven small reads, once.
  const [picked, setPicked] = useState(false);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => pkDateKey(i)), []);
  const [week, setWeek] = useState<Record<string, DayInfo | undefined> | null>(null);
  useEffect(() => {
    let stale = false;
    void Promise.all(
      days.map((d) =>
        api
          .get<Rec>(E.canteen.menu, { date: d })
          .then((r) => [d, { open: r.data?.orderingOpen === true, items: asList<Rec>(r.data?.items).length }] as const)
          .catch(() => [d, undefined] as const)
      )
    ).then((list) => {
      if (!stale) setWeek(Object.fromEntries(list));
    });
    return () => {
      stale = true;
    };
  }, [days]);
  useEffect(() => {
    if (picked || !week) return;
    const first = firstOpenDay(days, week);
    if (first) setDate(first);
  }, [week, picked, days]);
  // What is already ordered for the chosen day counts towards the daily limit: say so before the order, not after.
  const wallet = useApi<Rec>(E.canteen.wallet(studentId));
  const mine = useApi<Rec[]>(E.canteen.orders, { studentId, limit: 50 });
  const already = orderedFor(asList<Rec>(mine.data), date);
  const limit = wallet.data?.dailyLimit == null ? null : num(wallet.data.dailyLimit);
  const limitLeft = limit == null ? null : Math.max(0, limit - already);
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
        onPlaced({
          date,
          lines: Object.entries(cart)
            .filter(([, q]) => q > 0)
            .map(([id, q]) => ({ name: byId.get(id) ? name(byId.get(id)!) : "", qty: q, amount: num(byId.get(id)?.price) * q })),
          total,
          walletLeft: wallet.data?.balance == null ? null : Math.max(0, num(wallet.data.balance) - total),
        });
        setCart({});
        setNotes("");
        refreshCanteen();
      },
    }
  );
  const dayName = f.longDay(`${date}T12:00:00Z`);
  const overLimit = limit != null && total > 0 && already + total > limit + 0.001;
  const limitText = limit == null ? "" : t("canteen.cart.limitDetail", { limit: f.money(limit), day: dayName, ordered: f.money(already), left: f.money(limitLeft ?? 0), total: f.money(total) });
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
  const count = Object.values(cart).reduce((a, q) => a + q, 0);
  const [details, setDetails] = useState(false);
  const cats = Array.from(new Set(items.map((i) => String(i.category ?? "OTHER"))));
  const [cat, setCat] = useState("");
  const shown = cat && cats.includes(cat) ? items.filter((i) => String(i.category ?? "OTHER") === cat) : items;
  const todayKey = pkDateKey();
  return (
    <div className={cn("grid gap-6 lg:grid-cols-[1fr_340px]", count > 0 && "max-lg:pb-28")}>
      <div className="min-w-0 space-y-4">
        <ScrollRow role="radiogroup" aria-label={t("canteen.menu.date")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {days.map((d, n) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === date}
              onClick={() => {
                setPicked(true);
                setDate(d);
              }}
              className={cn(
                "flex min-h-[58px] min-w-[76px] flex-col items-center justify-center rounded-2xl border px-3 py-1.5 text-sm transition active:scale-[0.97]",
                d === date ? "border-transparent bg-area-clay text-area-on shadow-tile" : "bg-card hover:bg-muted",
                week?.[d] && !week[d]!.open && (d === date ? "opacity-80" : "border-dashed bg-muted/50 text-muted-foreground")
              )}
              data-closed={week?.[d] && !week[d]!.open ? "" : undefined}
            >
              <span className="text-xs opacity-85">{d === todayKey ? t("common.today") : n === 1 ? t("canteen.menu.tomorrow") : tx(`canteen.days.${new Date(`${d}T00:00:00Z`).getUTCDay()}`)}</span>
              <span className="font-display font-semibold">{f.dayMonth(`${d}T12:00:00Z`)}</span>
              {week?.[d] && !week[d]!.open && <span className="text-[11px] leading-tight">{t("canteen.menu.closedShort")}</span>}
            </button>
          ))}
        </ScrollRow>
        {menu.data && (
          <p className={cn("flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm font-medium", open ? "bg-success/10 text-[hsl(var(--success-ink))]" : "bg-muted text-muted-foreground")}>
            <CalendarDays className="h-4 w-4 shrink-0" aria-hidden />
            {open ? t("canteen.menu.open", { time: String(menu.data.cutoff) }) : `${t("canteen.menu.closed")}${closedWhy(menu.data) ? ` — ${closedWhy(menu.data)}` : ""}`}
          </p>
        )}
        {already > 0 && (
          <p className="flex items-start gap-2 rounded-2xl border border-area-clay/30 bg-area-clay/[.06] px-3.5 py-2.5 text-sm" data-testid="canteen-already">
            <ShoppingBag className="mt-0.5 h-4 w-4 shrink-0 text-area-clay" aria-hidden />
            <span>
              {t("canteen.menu.already", { day: dayName, amount: f.money(already) })}
              {limitLeft != null && <> · {t("canteen.menu.limitLeft", { left: f.money(limitLeft) })}</>}
            </span>
          </p>
        )}
        {menu.data?.note && <p dir="auto" className="rounded-2xl bg-muted p-3 text-sm">{String(menu.data.note)}</p>}
        {cats.length > 1 && (
          <ScrollRow role="group" aria-label={t("canteen.item.category")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
            {["", ...cats].map((c) => {
              const on = cat === c;
              const kind = c ? (FOOD[c] ?? FOOD.OTHER!) : null;
              const Icon = kind?.icon;
              return (
                <button key={c || "all"} type="button" aria-pressed={on} onClick={() => setCat(c)} className={cn("inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition active:scale-[0.97]", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
                  {Icon && kind && <Icon className={cn("h-4 w-4", !on && AREA[kind.area].text)} aria-hidden />}
                  {c ? tx(`canteen.category.${c}`) : t("common.all")}
                </button>
              );
            })}
          </ScrollRow>
        )}
        {menu.error && !menu.data ? (
          <ErrorState error={menu.error} onRetry={() => void menu.reload()} className="surface" />
        ) : menu.initialLoading || (!week && !picked) ? (
          <div className="surface p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : items.length === 0 ? (
          <div className="surface">
            <EmptyState
              area="clay"
              title={t("canteen.menu.nothing")}
              action={
                date === days[0] ? (
                  <Button variant="outline" onClick={() => { setPicked(true); setDate(days[1]!); }}>
                    {t("canteen.menu.seeTomorrow")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            {shown.map((i) => {
              const id = String(i.id);
              const qty = cart[id] ?? 0;
              const soldOut = i.remaining === 0;
              return (
                <li key={id} className={cn("surface flex flex-col p-3 transition-colors", qty > 0 && "border-area-clay/50 bg-area-clay/[.05]", soldOut && "opacity-70")}>
                  <DishImage url={i.imageUrl} category={i.category} className="h-[84px] w-full" />
                  <p className="mt-2.5 font-display text-[15px] font-semibold leading-snug" dir="auto">
                    {name(i)}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span>{tx(`canteen.category.${i.category}`)}</span>
                    {asList<string>(i.dietaryTags).map((tag) => (
                      <span key={tag}>· {dietLabel(tag)}</span>
                    ))}
                  </p>
                  {i.remaining != null && (
                    <p className={cn("mt-1 text-xs font-semibold", soldOut ? "text-[hsl(var(--destructive-ink))]" : "text-[hsl(var(--warning-ink))]")}>{soldOut ? t("canteen.item.soldOut") : t("canteen.item.left", { n: f.number(num(i.remaining)) })}</p>
                  )}
                  <div className="mt-auto flex items-center justify-between gap-1 pt-2.5">
                    <p className="num-block font-display text-base font-semibold ltr-nums">{f.money(num(i.price))}</p>
                    <div className="flex items-center gap-0.5">
                      {qty > 0 && (
                        <>
                          <Button size="icon" variant="outline" className="rounded-full" aria-label={t("canteen.cart.remove")} onClick={() => bump(id, -1)}>
                            <Minus />
                          </Button>
                          <span className="min-w-[1.6rem] text-center font-display font-semibold ltr-nums" aria-live="polite">
                            {qty}
                          </span>
                        </>
                      )}
                      <Button size="icon" className="rounded-full" aria-label={t("canteen.cart.add")} disabled={!open || soldOut || (i.remaining != null && qty >= num(i.remaining))} onClick={() => bump(id, 1)}>
                        <Plus />
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {/* The basket: a side card on wide screens; on a phone a bar that stays above the tab bar. */}
      <aside
        data-toast-avoid={count > 0 ? "" : undefined}
        aria-label={t("canteen.cart.title")}
        className={cn(
          "h-fit lg:surface lg:sticky lg:top-20 lg:p-5",
          count > 0
            ? "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[calc(65px+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:rounded-t-3xl max-lg:border-t max-lg:bg-card max-lg:px-4 max-lg:pb-3 max-lg:pt-3 max-lg:shadow-lift"
            : "max-lg:hidden"
        )}
      >
        <h2 className="mb-3 font-display text-[17px] font-semibold max-lg:hidden">{t("canteen.cart.title")}</h2>
        {count === 0 ? (
          <p className="text-sm text-muted-foreground">{t("canteen.cart.empty")}</p>
        ) : (
          <div className="space-y-3">
            <div className={cn("space-y-3", !details && "max-lg:hidden")}>
              <ul className="max-h-[32vh] space-y-1.5 overflow-y-auto text-[15px]">
                {Object.entries(cart)
                  .filter(([, q]) => q > 0)
                  .map(([id, q]) => (
                    <li key={id} className="flex justify-between gap-2">
                      <span>
                        <span className="ltr-nums font-semibold text-area-clay">{q}×</span> <bdi>{byId.get(id) ? name(byId.get(id)!) : ""}</bdi>
                      </span>
                      <span className="ltr-nums">{f.money(num(byId.get(id)?.price) * q)}</span>
                    </li>
                  ))}
              </ul>
              <Field label={t("canteen.cart.notes")} optional>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={300} />
              </Field>
            </div>
            {overLimit && !place.error && (
              <p role="status" className="rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm font-medium text-[hsl(var(--warning-ink))]" data-testid="canteen-over-limit">
                {limitText}
              </p>
            )}
            <FormError message={place.error?.code === "DAILY_LIMIT_EXCEEDED" && limit != null ? limitText : orderErrorText(tx, place.error)} />
            <div className="flex items-center gap-3 lg:flex-col lg:items-stretch">
              <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details} className="flex min-w-0 flex-1 flex-col text-start lg:pointer-events-none lg:flex-row lg:items-baseline lg:justify-between lg:border-t lg:pt-3">
                <span className="flex items-center gap-1 text-[13px] text-muted-foreground lg:text-base lg:font-semibold lg:text-foreground">
                  <span className="lg:hidden">{t("canteen.cart.items", { n: f.number(count) })}</span>
                  <span className="max-lg:hidden">{t("canteen.cart.total")}</span>
                  <ChevronUp className={cn("h-4 w-4 transition-transform lg:hidden", details && "rotate-180")} aria-hidden />
                </span>
                <span className="font-display text-xl font-semibold ltr-nums lg:text-lg">{f.money(total)}</span>
              </button>
              <Button size="lg" className="shrink-0 max-lg:px-5" onClick={() => void place.run()} loading={place.pending} disabled={!open}>
                <ShoppingBag /> {t("canteen.cart.place")}
              </Button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function FamilyOrders({ studentId, onOrder }: { studentId: string; onOrder?: () => void }) {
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
        <EmptyState
          compact
          area="clay"
          title={t("canteen.order.none")}
          description={t("canteen.order.noneBody")}
          action={
            onOrder ? (
              <Button onClick={onOrder}>
                <UtensilsCrossed /> {t("canteen.order.seeMenu")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y">
          {rows.map((o) => (
            <OrderCard
              key={String(o.id)}
              order={o}
              steps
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

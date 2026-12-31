"use client";
/**
 * A van driver's home on the web: their vehicle, route, stops and riders (first names only), and
 * the trip console — start a pickup / drop, mark each student boarded / dropped / absent, report a
 * delay, end the trip. While a trip runs the browser shares the van's position when it can; when
 * it can't (no GPS on a PC, permission refused, http), the page says so plainly and the trip still
 * works. The mobile app does the same with background GPS.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Bus, Check, Clock, Loader2, LocateFixed, LogIn, LogOut, MapPin, Navigation, RotateCcw, Route as RouteIcon, School, Smartphone, StopCircle, Sunrise, User, UserX } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AREA } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Hero } from "@/components/feature/Hero";
import { AsyncBlock, EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { LiveMap } from "./LiveMap";
import { riderTone } from "./TransportFamily";
import { useVanPositions, type TripState } from "./live";
import { useBrowserGps, type GpsState } from "./useBrowserGps";

interface DriverStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sequence: number;
  pickupTime: string | null;
  dropTime: string | null;
}
type RiderStatus = "WAITING" | "BOARDED" | "DROPPED" | "ABSENT";
interface Rider {
  studentId: string;
  name: string;
  stopId: string | null;
  status?: RiderStatus;
}
interface ActiveTrip extends TripState {
  id: string;
  vehicle: { id: string; plateNumber: string; name: string | null };
  route: { id: string; name: string };
  stops: DriverStop[];
  riders: Rider[];
}
interface DriverData {
  vehicles: Array<{
    id: string;
    plateNumber: string;
    name: string | null;
    capacity: number;
    routes: Array<{ id: string; name: string; stops: DriverStop[]; students: Rider[] }>;
  }>;
  activeTrip: ActiveTrip | null;
  locationIntervalSeconds?: number;
}

const DELAY_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90];

/** Riders grouped under their stops, in stop order; riders without a stop come last. */
export function ridersByStop(stops: DriverStop[], riders: Rider[], tripType?: string) {
  // The afternoon drop follows the drop times the school typed (when every stop has one); the stop
  // numbers stay the morning ones. Without drop times the morning order is kept.
  const byDropTime = tripType === "DROP" && stops.length > 1 && stops.every((s) => !!s.dropTime);
  const groups = [...stops].sort((a, b) => (byDropTime ? String(a.dropTime).localeCompare(String(b.dropTime)) || a.sequence - b.sequence : a.sequence - b.sequence)).map((s) => ({ stop: s as DriverStop | null, riders: riders.filter((r) => r.stopId === s.id) }));
  const known = new Set(stops.map((s) => s.id));
  const loose = riders.filter((r) => !r.stopId || !known.has(r.stopId));
  if (loose.length) groups.push({ stop: null, riders: loose });
  return groups;
}

/** Which trip fits the clock: the morning pickup until 11:00, the afternoon drop after it. */
export function tripForHour(hour: number): "PICKUP" | "DROP" {
  return hour < 11 ? "PICKUP" : "DROP";
}

interface TripSummary {
  type: "PICKUP" | "DROP";
  done: number;
  absent: number;
  unmarked: number;
}

export function DriverHome() {
  const { t } = useI18n();
  const home = useApi<DriverData>(E.transport.driverHome);
  const vehicleIds = useMemo(() => (home.data?.vehicles ?? []).map((v) => v.id), [home.data]);
  // Trip started / ended / delayed elsewhere (the app, the office) → reload.
  useVanPositions(vehicleIds, () => void home.reload());
  /** What the trip just ended came to: shown once on top of the start screen. */
  const [summary, setSummary] = useState<TripSummary | null>(null);

  return (
    <div className="page-container">
      {/* On the road the trip itself is the first thing on the screen; before it, the day's greeting with the van. */}
      {home.data?.activeTrip ? (
        <PageHeader icon={<Bus />} area="marigold" title={t("transport.driverHome.title")} description={t("transport.driverHome.sub")} />
      ) : (
        <Hero
          subtitle={t("transport.driverHome.sub")}
          context={
            <>
              <Bus className="h-3.5 w-3.5" aria-hidden />
              <span>{t("transport.driverHome.title")}</span>
            </>
          }
        />
      )}
      <AsyncBlock
        state={home}
        isEmpty={(d) => d.vehicles.length === 0 && !d.activeTrip}
        empty={<EmptyState area="marigold" icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.driverHome.noVehicle")} description={t("transport.driverHome.noVehicleHint")} />}
      >
        {(d) =>
          d.activeTrip ? (
            <TripConsole trip={d.activeTrip} intervalSeconds={d.locationIntervalSeconds ?? 12} reload={home.reload} onEnded={setSummary} />
          ) : (
            <div className="space-y-6">
              {summary && <SummaryCard summary={summary} />}
              {d.vehicles.map((v) => (
                <section key={v.id} className="space-y-5" aria-label={v.name || v.plateNumber}>
                  <div className="flex items-center gap-3">
                    <AreaIcon area="marigold" size={48}>
                      <Bus />
                    </AreaIcon>
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-lg font-semibold leading-tight">
                        <bdi>{v.name || v.plateNumber}</bdi>
                      </h2>
                      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                        <bdi className="ltr-nums font-medium text-foreground/80">{v.plateNumber}</bdi>
                        <span aria-hidden>·</span>
                        <span>{t("transport.driverHome.seats", { n: v.capacity })}</span>
                      </p>
                    </div>
                  </div>
                  {v.routes.length === 0 && (
                    <div data-testid="van-no-route" className="rounded-2xl border border-dashed border-border bg-card p-4">
                      <EmptyState compact area="marigold" icon={<RouteIcon className="h-6 w-6" aria-hidden />} title={t("transport.driverHome.noRoute")} description={t("transport.driverHome.noRouteHint")} />
                    </div>
                  )}
                  {v.routes.map((r) => (
                    <RouteCard key={r.id} vehicleId={v.id} route={r} reload={home.reload} onStarted={() => setSummary(null)} />
                  ))}
                </section>
              ))}
              <AppTip />
            </div>
          )
        }
      </AsyncBlock>
    </div>
  );
}

function SummaryCard({ summary }: { summary: TripSummary }) {
  const { t } = useI18n();
  return (
    <div role="status" data-testid="driver-trip-summary" className="surface flex items-center gap-4 border-success/30 bg-success/[.06] p-4 sm:p-5">
      <DrawnTick size={52} />
      <div className="min-w-0">
        <p className="font-display text-lg font-semibold leading-tight">{t(`transport.driverHome.summaryTitle.${summary.type}`)}</p>
        <p className="mt-1 text-[15px] text-foreground/80">
          {t(`transport.driverHome.summary.${summary.type}`, { done: summary.done, absent: summary.absent })}
          {summary.unmarked > 0 ? ` · ${t("transport.driverHome.summaryUnmarked", { n: summary.unmarked })}` : ""}
        </p>
      </div>
    </div>
  );
}

function AppTip() {
  const { t } = useI18n();
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {t("transport.driverHome.appTip")}
    </p>
  );
}

function RouteCard({ vehicleId, route, reload, onStarted }: { vehicleId: string; route: DriverData["vehicles"][number]["routes"][number]; reload: () => Promise<void>; onStarted: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<"PICKUP" | "DROP" | null>(null);
  // The trip that fits the time of day is the one giant button; the other one stays, smaller.
  const main = tripForHour(new Date().getHours());
  const other = main === "PICKUP" ? "DROP" : "PICKUP";
  const startLabel = (type: "PICKUP" | "DROP") => (type === "PICKUP" ? t("transport.driverHome.startPickup") : t("transport.driverHome.startDrop"));
  const stops = useMemo(() => [...route.stops].sort((a, b) => a.sequence - b.sequence), [route.stops]);

  const start = async (type: "PICKUP" | "DROP") => {
    const ok = await confirm({
      title: startLabel(type),
      body: t("transport.driverHome.startConfirm", { type: t(`transport.trip.${type}`), route: route.name }),
      confirmLabel: startLabel(type),
    });
    if (!ok) return;
    setBusy(type);
    try {
      await api.post(E.transport.driverTrips, { type, routeId: route.id, vehicleId });
      onStarted();
      toast.success(t("transport.driverHome.started"));
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {dialog}
      <div className="min-w-0 space-y-5">
        <div className="surface p-4 sm:p-5">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden />
            <bdi className="min-w-0 truncate">{route.name}</bdi>
          </p>
          <p className="mt-1 font-display text-xl font-semibold leading-snug">{t(`transport.driverHome.timeFor.${main}`)}</p>
          <button
            type="button"
            data-testid={`driver-start-${main}`}
            onClick={() => start(main)}
            disabled={!!busy}
            aria-busy={busy === main || undefined}
            className="mt-4 flex min-h-[92px] w-full select-none items-center gap-4 rounded-[20px] bg-primary px-5 py-4 text-start text-primary-foreground shadow-tile transition duration-150 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] disabled:opacity-60"
          >
            <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/20">
              {busy === main ? <Loader2 className="h-7 w-7 animate-spin" /> : main === "PICKUP" ? <Sunrise className="h-7 w-7" /> : <School className="h-7 w-7" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-xl font-semibold leading-snug">{startLabel(main)}</span>
              <span className="mt-0.5 block text-sm opacity-90">{t("transport.driverHome.startSub", { n: route.students.length, stops: stops.length })}</span>
            </span>
            <Navigation className="h-6 w-6 shrink-0 rtl:-scale-x-100" aria-hidden />
          </button>
          <p className="mt-3 text-sm text-muted-foreground">{t("transport.driverHome.startHint")}</p>
          <div className="mt-4 border-t pt-4">
            <Button variant="outline" data-testid={`driver-start-${other}`} className="h-12 w-full justify-start gap-3 px-4 sm:w-auto" onClick={() => start(other)} loading={busy === other} disabled={!!busy}>
              {busy !== other && (other === "PICKUP" ? <Sunrise aria-hidden /> : <School aria-hidden />)} {startLabel(other)}
            </Button>
          </div>
        </div>

        <div>
          <h3 className="mb-3 font-display text-base font-semibold">{t("transport.driverHome.students")}</h3>
          <ol className="surface divide-y">
            {stops.map((s) => {
              const riders = route.students.filter((x) => x.stopId === s.id);
              return (
                <li key={s.id} className="flex items-start gap-3 p-4">
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ltr-nums", AREA.marigold.soft, AREA.marigold.text)}>{s.sequence}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <bdi className="min-w-0 font-semibold">{s.name}</bdi>
                      {s.pickupTime ? <bdi className="shrink-0 text-sm font-medium text-muted-foreground ltr-nums">{s.pickupTime}</bdi> : null}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {riders.length
                        ? riders.map((x, i) => (
                            <span key={x.studentId}>
                              {i > 0 ? (locale === "ur" ? "، " : ", ") : ""}
                              <bdi>{x.name}</bdi>
                            </span>
                          ))
                        : "—"}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <LiveMap className="h-72 lg:h-auto lg:min-h-[18rem]" label={t("transport.live.mapLabel")} stops={route.stops} />
    </div>
  );
}

function TripConsole({ trip, intervalSeconds, reload, onEnded }: { trip: ActiveTrip; intervalSeconds: number; reload: () => Promise<void>; onEnded: (s: TripSummary) => void }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const toast = useToast();
  const gps = useBrowserGps(E.transport.driverTripLocation(trip.id), intervalSeconds);
  const [pending, setPending] = useState<string | null>(null);
  const [delayOpen, setDelayOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const pickup = trip.type === "PICKUP";

  const counts = useMemo(() => {
    const c = { WAITING: 0, BOARDED: 0, DROPPED: 0, ABSENT: 0 } as Record<RiderStatus, number>;
    for (const r of trip.riders) c[(r.status ?? "WAITING") as RiderStatus] += 1;
    return c;
  }, [trip.riders]);
  const done = counts.DROPPED + counts.ABSENT;
  const total = trip.riders.length;
  // Still needs the driver: on a pickup the students not yet seen; on a drop everyone not yet off the van.
  const needsMark = (s: RiderStatus) => (pickup ? s === "WAITING" : s === "WAITING" || s === "BOARDED");
  const left = pickup ? counts.WAITING : counts.WAITING + counts.BOARDED;
  const groups = useMemo(() => ridersByStop(trip.stops, trip.riders, trip.type), [trip.stops, trip.riders, trip.type]);
  const nextKey = groups.find((g) => g.riders.some((r) => needsMark((r.status ?? "WAITING") as RiderStatus)))?.stop?.id;

  const mark = async (r: Rider, status: RiderStatus) => {
    setPending(r.studentId);
    try {
      await api.post(E.transport.driverTripRider(trip.id, r.studentId), { status });
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  const end = async () => {
    setEnding(true);
    try {
      await api.post(E.transport.driverTripEnd(trip.id), {});
      // A finished pickup counts everyone still on board as arrived at school.
      onEnded({ type: trip.type, done: counts.DROPPED + (pickup ? counts.BOARDED : 0), absent: counts.ABSENT, unmarked: counts.WAITING + (pickup ? 0 : counts.BOARDED) });
      setEndOpen(false);
      toast.success(t("transport.driverHome.ended"));
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnding(false);
    }
  };

  const vanLabel = trip.vehicle.name || trip.vehicle.plateNumber;
  const van = gps.last ? [{ id: trip.vehicleId, label: vanLabel, lat: gps.last.lat, lng: gps.last.lng }] : trip.last ? [{ id: trip.vehicleId, label: vanLabel, lat: trip.last.lat, lng: trip.last.lng }] : [];
  const endLabel = pickup ? t("transport.driverHome.endPickup") : t("transport.driverHome.endDrop");
  const marked = total - left;

  return (
    <div className="space-y-5 max-lg:pb-24">
      {/* What is running, in the strongest contrast on the page. */}
      <div className="rounded-[20px] bg-primary p-4 text-primary-foreground shadow-tile sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
              <span className="relative flex h-2.5 w-2.5" aria-hidden>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-current" />
              </span>
              <span>{t("transport.driverHome.tripRunning")}</span>
              <span className="opacity-80">· {t("transport.driverHome.startedAt", { time: fmt.time(trip.startedAt) })}</span>
            </p>
            <p className="mt-1 font-display text-2xl font-semibold leading-snug">{tx(`transport.trip.${trip.type}`, trip.type)}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm opacity-90">
              <bdi>{vanLabel}</bdi>
              <span aria-hidden>·</span>
              <bdi>{trip.route.name}</bdi>
            </p>
          </div>
          {/* Phone: these two sit under the thumb, above the tab bar. Desktop: beside the title. */}
          <div
            data-toast-avoid
            className="flex gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[calc(65px+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:border-t max-lg:bg-card max-lg:px-4 max-lg:py-3 max-lg:text-foreground max-lg:shadow-lift"
          >
            <Button variant="outline" data-testid="driver-delay" className="min-h-[52px] flex-1 text-base text-foreground lg:flex-none" onClick={() => setDelayOpen(true)}>
              <Clock aria-hidden /> {t("transport.driverHome.delay")}
            </Button>
            <Button
              variant={left === 0 ? "default" : "outline"}
              data-testid="driver-end"
              className={cn("min-h-[52px] flex-1 text-base lg:flex-none", left === 0 ? "lg:bg-card lg:text-foreground" : "text-[hsl(var(--destructive-ink))]")}
              onClick={() => setEndOpen(true)}
            >
              <StopCircle aria-hidden /> {t("transport.live.endTrip")}
            </Button>
          </div>
        </div>
        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-3 text-sm font-medium">
            <span>{left > 0 ? t("transport.driverHome.left", { n: left }) : t("transport.driverHome.allMarked")}</span>
            <span className="opacity-90">{t("transport.driverHome.progress", { done: marked, total })}</span>
          </div>
          <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/25" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={marked} aria-label={t("transport.driverHome.progress", { done: marked, total })}>
            <div className="h-full rounded-full bg-current transition-[width] duration-300" style={{ width: `${total ? Math.round((marked / total) * 100) : 0}%` }} />
          </div>
          {trip.delayMinutes > 0 && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-sm font-medium">
              <Clock className="h-4 w-4" aria-hidden /> {t("transport.trip.delay", { n: trip.delayMinutes })}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <section className="min-w-0 lg:col-span-3" aria-label={t("transport.driverHome.ridersTitle")}>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className="font-display text-lg font-semibold">{t("transport.driverHome.ridersTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("transport.live.riders", { boarded: counts.BOARDED, waiting: counts.WAITING, dropped: counts.DROPPED, absent: counts.ABSENT })}</p>
          </div>
          {total === 0 ? (
            <div className="surface">
              <EmptyState compact area="marigold" icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.driverHome.noRiders")} />
            </div>
          ) : (
            <ol className="space-y-4">
              {groups.map(({ stop, riders }) => {
                const isNext = !!stop && stop.id === nextKey;
                const time = stop ? (pickup ? stop.pickupTime : stop.dropTime) : null;
                const stopDone = riders.length > 0 && riders.every((r) => !needsMark((r.status ?? "WAITING") as RiderStatus));
                return (
                  <li key={stop?.id ?? "none"} className={cn("surface overflow-hidden", isNext && "border-2 border-area-marigold/60")}>
                    <div className={cn("flex items-center gap-3 px-4 py-3", isNext ? AREA.marigold.wash : "bg-muted/40")}>
                      {stop ? (
                        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ltr-nums", isNext ? "bg-area-marigold text-area-on" : stopDone ? "bg-success/15 text-[hsl(var(--success-ink))]" : "bg-card text-foreground")}>{stopDone ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : stop.sequence}</span>
                      ) : (
                        <MapPin className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                      )}
                      <div className="min-w-0 flex-1">
                        {isNext && <p className={cn("text-xs font-semibold", AREA.marigold.text)}>{t("transport.driverHome.nextStop")}</p>}
                        <p className="font-semibold leading-snug">
                          <bdi>{stop ? stop.name : t("transport.driverHome.noStop")}</bdi>
                        </p>
                      </div>
                      {time ? <bdi className="shrink-0 text-sm font-semibold text-muted-foreground ltr-nums">{time}</bdi> : null}
                    </div>
                    {riders.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-muted-foreground">—</p>
                    ) : (
                      <ul className="divide-y">
                        {riders.map((r) => (
                          <RiderRow key={r.studentId} rider={r} tripType={trip.type} busy={pending === r.studentId} disabled={!!pending} onMark={(s) => mark(r, s)} />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        {/* The students are the job: the location note and the map come after them on a phone. */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <GpsBox state={gps.state} lastSentAt={gps.lastSentAt} sendFailed={gps.sendFailed} onRetry={gps.retry} />
          <LiveMap className="h-80 lg:h-auto lg:min-h-[24rem] lg:flex-1" label={t("transport.live.mapLabel")} stops={trip.stops} vehicles={van} />
        </div>
      </div>

      <DelayDialog open={delayOpen} onOpenChange={setDelayOpen} tripId={trip.id} current={trip.delayMinutes} onDone={reload} />
      <EndDialog open={endOpen} onOpenChange={setEndOpen} pickup={pickup} waiting={counts.WAITING} boarded={counts.BOARDED} busy={ending} endLabel={endLabel} onEnd={end} />
    </div>
  );
}

/**
 * Ending a trip, in the words of that trip. While students are still unmarked the safe choice
 * ("go back and mark them") is the main button; ending anyway stays possible, last.
 */
function EndDialog({ open, onOpenChange, pickup, waiting, boarded, busy, endLabel, onEnd }: { open: boolean; onOpenChange: (o: boolean) => void; pickup: boolean; waiting: number; boarded: number; busy: boolean; endLabel: string; onEnd: () => void }) {
  const { t } = useI18n();
  const unmarked = pickup ? waiting : waiting + boarded;
  const safe = unmarked === 0;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={
        <span className="flex items-center gap-3">
          <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]", safe ? "bg-success/[.14] text-[hsl(var(--success-ink))]" : "bg-warning/20 text-[hsl(var(--warning-ink))]")}>
            {safe ? <Check className="h-5 w-5" strokeWidth={2.5} /> : <AlertTriangle className="h-5 w-5" />}
          </span>
          <span className="min-w-0">{safe ? t(`transport.driverHome.endTitle.${pickup ? "PICKUP" : "DROP"}`) : t("transport.driverHome.endUnmarkedTitle", { n: unmarked })}</span>
        </span>
      }
      footer={
        safe ? (
          <>
            <Button variant="outline" className="order-2 min-h-[52px] sm:order-none" onClick={() => onOpenChange(false)}>
              {t("transport.driverHome.keepRunning")}
            </Button>
            <Button data-testid="driver-end-confirm" className="order-1 min-h-[52px] text-base sm:order-none" loading={busy} onClick={onEnd}>
              {endLabel}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" data-testid="driver-end-confirm" className="order-2 min-h-[52px] text-[hsl(var(--destructive-ink))] sm:order-none" loading={busy} onClick={onEnd}>
              {t("transport.driverHome.endAnyway")}
            </Button>
            <Button autoFocus className="order-1 min-h-[52px] text-base sm:order-none" onClick={() => onOpenChange(false)}>
              {t("transport.driverHome.goBackMark")}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-2 text-[15px] leading-relaxed">
        {!safe && <p className="rounded-2xl bg-warning/10 px-4 py-3">{pickup ? t("transport.driverHome.endPickupWaiting", { n: waiting }) : t("transport.driverHome.endDropUnmarked", { n: unmarked })}</p>}
        {pickup && boarded > 0 && <p className="rounded-2xl bg-muted/60 px-4 py-3">{t("transport.driverHome.endPickupBoarded", { n: boarded })}</p>}
        <p className="px-1 text-sm text-muted-foreground">{t("transport.driverHome.endStopsSeeing")}</p>
      </div>
    </Modal>
  );
}

function RiderRow({ rider, tripType, busy, disabled, onMark }: { rider: Rider; tripType: "PICKUP" | "DROP"; busy: boolean; disabled: boolean; onMark: (s: RiderStatus) => void }) {
  const { t, tx } = useI18n();
  const status = rider.status ?? "WAITING";
  const pickup = tripType === "PICKUP";
  const big = "min-h-[56px] text-base [&_svg]:size-5";
  return (
    <li data-status={status} className={cn("flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-center", status === "DROPPED" && "bg-success/[.06]", status === "ABSENT" && "bg-destructive/[.05]")}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
            status === "WAITING" && "bg-muted text-muted-foreground",
            status === "BOARDED" && "bg-info/15 text-[hsl(var(--info-ink))]",
            status === "DROPPED" && "bg-success/15 text-[hsl(var(--success-ink))]",
            status === "ABSENT" && "bg-destructive/10 text-[hsl(var(--destructive-ink))]"
          )}
        >
          {status === "WAITING" ? <User className="h-5 w-5" /> : status === "BOARDED" ? <Bus className="h-5 w-5" /> : status === "DROPPED" ? <Check className="h-5 w-5" strokeWidth={3} /> : <UserX className="h-5 w-5" />}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold leading-snug">
            <bdi>{rider.name}</bdi>
          </p>
          <Badge tone={riderTone(status)}>{status === "DROPPED" && pickup ? t("transport.driverHome.reachedSchool") : tx(`transport.rider.${status}`, status)}</Badge>
        </div>
        {(status === "DROPPED" || status === "ABSENT") && (
          <Button variant="ghost" className="ms-auto min-h-[44px] shrink-0" onClick={() => onMark(status === "DROPPED" ? "BOARDED" : "WAITING")} loading={busy} disabled={disabled}>
            {!busy && <RotateCcw aria-hidden />} {t("transport.driverHome.undo")}
          </Button>
        )}
      </div>
      {status === "WAITING" && (
        <div className="grid grid-cols-[2fr_1fr] gap-2 sm:flex sm:shrink-0">
          <Button className={big} onClick={() => onMark("BOARDED")} loading={busy} disabled={disabled}>
            {!busy && <LogIn className="rtl:-scale-x-100" aria-hidden />} {t("transport.driverHome.boarded")}
          </Button>
          <Button variant="outline" className={big} onClick={() => onMark("ABSENT")} disabled={disabled}>
            <UserX aria-hidden /> {t("transport.driverHome.absent")}
          </Button>
        </div>
      )}
      {status === "BOARDED" && (
        <div className="grid grid-cols-[2fr_1fr] gap-2 sm:flex sm:shrink-0">
          <Button variant={pickup ? "outline" : "default"} className={big} onClick={() => onMark("DROPPED")} loading={busy} disabled={disabled}>
            {!busy && <LogOut className="rtl:-scale-x-100" aria-hidden />} {pickup ? t("transport.driverHome.reachedSchool") : t("transport.driverHome.dropped")}
          </Button>
          <Button variant="ghost" className={big} onClick={() => onMark("WAITING")} disabled={disabled}>
            <RotateCcw aria-hidden /> {t("transport.driverHome.undo")}
          </Button>
        </div>
      )}
    </li>
  );
}

export function GpsBox({ state, lastSentAt, sendFailed, onRetry }: { state: GpsState; lastSentAt: number | null; sendFailed: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const ok = state === "sharing" || state === "starting" || state === "idle";
  const title =
    state === "sharing"
      ? t("transport.driverHome.gps.sharing")
      : state === "unsupported"
        ? t("transport.driverHome.gps.unsupported")
        : state === "insecure"
          ? t("transport.driverHome.gps.insecure")
          : state === "denied"
            ? t("transport.driverHome.gps.denied")
            : state === "unavailable"
              ? t("transport.driverHome.gps.unavailable")
              : t("transport.driverHome.gps.starting");
  const hint = state === "denied" ? t("transport.driverHome.gps.deniedHint") : state === "unavailable" ? t("transport.driverHome.gps.unavailableHint") : null;
  return (
    <div role="status" aria-live="polite" data-testid="driver-gps" data-state={state} className={cn("flex items-start gap-3 rounded-xl border p-4", ok ? "border-success/30 bg-success/5" : "border-warning/40 bg-warning/10")}>
      {ok ? <LocateFixed className={cn("mt-0.5 h-5 w-5 shrink-0 text-success", state !== "sharing" && "animate-pulse motion-reduce:animate-none")} aria-hidden /> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />}
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{title}</p>
        {state === "sharing" && (
          <>
            {/* The time is a number of milliseconds: give the formatter a real date, and say nothing when there is none. */}
            {(sendFailed || lastSentAt) && (
              <p className="mt-0.5 text-muted-foreground" data-testid="driver-gps-last">
                {sendFailed ? t("transport.driverHome.gps.failed") : t("transport.driverHome.gps.lastSent", { when: fmt.relative(new Date(lastSentAt!)) })}
              </p>
            )}
            <p className="mt-0.5 text-muted-foreground">{t("transport.driverHome.gps.keepOpen")}</p>
          </>
        )}
        {!ok && (
          <>
            {hint && <p className="mt-0.5">{hint}</p>}
            <p className="mt-0.5 text-muted-foreground">{t("transport.driverHome.gps.stillWorks")}</p>
          </>
        )}
        {(state === "denied" || state === "unavailable") && (
          <Button size="sm" variant="outline" className="mt-3" onClick={onRetry}>
            <RotateCcw aria-hidden /> {t("transport.driverHome.gps.retry")}
          </Button>
        )}
      </div>
    </div>
  );
}

function DelayDialog({ open, onOpenChange, tripId, current, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; tripId: string; current: number; onDone: () => Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const [minutes, setMinutes] = useState(String(current > 0 ? current : 10));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ notified?: number }>(E.transport.driverTripDelay(tripId), { minutes: Number(minutes), note: note.trim() || undefined });
      const told = res.data?.notified ?? 0;
      toast.success(told > 0 ? t("transport.driverHome.delaySent", { n: told }) : t("transport.driverHome.delayNobody"));
      onOpenChange(false);
      setNote("");
      await onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t("transport.driverHome.delay")}
      description={t("transport.driverHome.delayHint")}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={send} loading={busy} className="min-h-[52px] text-base">
            {t("transport.driverHome.delaySend")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("transport.driverHome.delayMinutes")}>
          <ChipGroup single label={t("transport.driverHome.delayMinutes")} value={[minutes]} onChange={(v) => setMinutes(v[0] ?? minutes)} options={DELAY_OPTIONS.map((n) => ({ value: String(n), label: t("transport.driverHome.delayShort", { n }) }))} />
        </Field>
        <Field label={t("transport.driverHome.delayNote")} optional>
          <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t("transport.driverHome.delayNotePh")} />
        </Field>
      </div>
    </Modal>
  );
}

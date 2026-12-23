"use client";
/**
 * A van driver's home on the web: their vehicle, route, stops and riders (first names only), and
 * the trip console — start a pickup / drop, mark each student boarded / dropped / absent, report a
 * delay, end the trip. While a trip runs the browser shares the van's position when it can; when
 * it can't (no GPS on a PC, permission refused, http), the page says so plainly and the trip still
 * works. The mobile app does the same with background GPS.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Bus, Clock, LocateFixed, LogIn, LogOut, MapPin, Navigation, RotateCcw, Smartphone, StopCircle, UserX } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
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
export function ridersByStop(stops: DriverStop[], riders: Rider[]) {
  const groups = [...stops].sort((a, b) => a.sequence - b.sequence).map((s) => ({ stop: s as DriverStop | null, riders: riders.filter((r) => r.stopId === s.id) }));
  const known = new Set(stops.map((s) => s.id));
  const loose = riders.filter((r) => !r.stopId || !known.has(r.stopId));
  if (loose.length) groups.push({ stop: null, riders: loose });
  return groups;
}

export function DriverHome() {
  const { t } = useI18n();
  const home = useApi<DriverData>(E.transport.driverHome);
  const vehicleIds = useMemo(() => (home.data?.vehicles ?? []).map((v) => v.id), [home.data]);
  // Trip started / ended / delayed elsewhere (the app, the office) → reload.
  useVanPositions(vehicleIds, () => void home.reload());

  return (
    <div className="page-container">
      <PageHeader icon={<Bus />} title={t("transport.driverHome.title")} description={t("transport.driverHome.sub")} />
      <AsyncBlock
        state={home}
        isEmpty={(d) => d.vehicles.length === 0 && !d.activeTrip}
        empty={<EmptyState icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.driverHome.noVehicle")} description={t("transport.driverHome.noVehicleHint")} />}
      >
        {(d) =>
          d.activeTrip ? (
            <TripConsole trip={d.activeTrip} intervalSeconds={d.locationIntervalSeconds ?? 12} reload={home.reload} />
          ) : (
            <div className="space-y-6">
              {d.vehicles.map((v) => (
                <Panel key={v.id} title={v.name || v.plateNumber} description={`${v.plateNumber} · ${t("transport.vehicle.capacity")}: ${v.capacity}`}>
                  <div className="space-y-8">
                    {v.routes.map((r) => (
                      <RouteCard key={r.id} vehicleId={v.id} route={r} reload={home.reload} />
                    ))}
                  </div>
                </Panel>
              ))}
              <AppTip />
            </div>
          )
        }
      </AsyncBlock>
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

function RouteCard({ vehicleId, route, reload }: { vehicleId: string; route: DriverData["vehicles"][number]["routes"][number]; reload: () => Promise<void> }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<"PICKUP" | "DROP" | null>(null);

  const start = async (type: "PICKUP" | "DROP") => {
    const ok = await confirm({
      title: type === "PICKUP" ? t("transport.driverHome.startPickup") : t("transport.driverHome.startDrop"),
      body: t("transport.driverHome.startConfirm", { type: t(`transport.trip.${type}`), route: route.name }),
      confirmLabel: type === "PICKUP" ? t("transport.driverHome.startPickup") : t("transport.driverHome.startDrop"),
    });
    if (!ok) return;
    setBusy(type);
    try {
      await api.post(E.transport.driverTrips, { type, routeId: route.id, vehicleId });
      toast.success(t("transport.driverHome.started"));
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {dialog}
      <div className="min-w-0">
        <h3 className="mb-1 text-sm font-semibold">{route.name}</h3>
        <div className="mb-4 rounded-xl border bg-muted/40 p-4">
          <p className="font-semibold">{t("transport.driverHome.startTitle")}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("transport.driverHome.startHint")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => start("PICKUP")} loading={busy === "PICKUP"} disabled={!!busy}>
              {busy !== "PICKUP" && <Navigation aria-hidden />} {t("transport.driverHome.startPickup")}
            </Button>
            <Button variant="outline" onClick={() => start("DROP")} loading={busy === "DROP"} disabled={!!busy}>
              {busy !== "DROP" && <Navigation className="rotate-180" aria-hidden />} {t("transport.driverHome.startDrop")}
            </Button>
          </div>
        </div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("transport.driverHome.students")}</h4>
        <ol className="space-y-2">
          {route.stops.map((s) => {
            const riders = route.students.filter((x) => x.stopId === s.id);
            return (
              <li key={s.id} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold ltr-nums">{s.sequence}</span>
                <div className="min-w-0">
                  <p className="font-medium">
                    <MapPin className="me-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                    {s.name}
                    {s.pickupTime ? <span className="ms-2 text-xs text-muted-foreground ltr-nums">{s.pickupTime}</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">{riders.map((x) => x.name).join(locale === "ur" ? "، " : ", ") || "—"}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <LiveMap className="h-72 lg:h-auto lg:min-h-[18rem]" label={t("transport.live.mapLabel")} stops={route.stops} />
    </div>
  );
}

function TripConsole({ trip, intervalSeconds, reload }: { trip: ActiveTrip; intervalSeconds: number; reload: () => Promise<void> }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const gps = useBrowserGps(E.transport.driverTripLocation(trip.id), intervalSeconds);
  const [pending, setPending] = useState<string | null>(null);
  const [delayOpen, setDelayOpen] = useState(false);
  const [ending, setEnding] = useState(false);

  const counts = useMemo(() => {
    const c = { WAITING: 0, BOARDED: 0, DROPPED: 0, ABSENT: 0 } as Record<RiderStatus, number>;
    for (const r of trip.riders) c[(r.status ?? "WAITING") as RiderStatus] += 1;
    return c;
  }, [trip.riders]);
  const done = counts.DROPPED + counts.ABSENT;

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
    const ok = await confirm({ title: t("transport.live.endTrip"), body: t("transport.driverHome.endConfirm"), danger: true, confirmLabel: t("transport.live.endTrip") });
    if (!ok) return;
    setEnding(true);
    try {
      await api.post(E.transport.driverTripEnd(trip.id), {});
      toast.success(t("transport.driverHome.ended"));
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnding(false);
    }
  };

  const van = gps.last ? [{ id: trip.vehicleId, label: trip.vehicle.name || trip.vehicle.plateNumber, lat: gps.last.lat, lng: gps.last.lng }] : trip.last ? [{ id: trip.vehicleId, label: trip.vehicle.name || trip.vehicle.plateNumber, lat: trip.last.lat, lng: trip.last.lng }] : [];

  return (
    <div className="space-y-5">
      {dialog}
      <div className="surface flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">
              <span className="relative me-0.5 flex h-2 w-2" aria-hidden>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
              </span>
              {t("transport.driverHome.tripRunning")}
            </Badge>
            <Badge tone="primary">{tx(`transport.trip.${trip.type}`, trip.type)}</Badge>
            {trip.delayMinutes > 0 && (
              <Badge tone="warning">
                <Clock className="h-3 w-3" aria-hidden /> {t("transport.trip.delay", { n: trip.delayMinutes })}
              </Badge>
            )}
          </div>
          <p className="mt-2 text-lg font-semibold">
            {trip.vehicle.name || trip.vehicle.plateNumber} · {trip.route.name}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("transport.driverHome.startedAt", { time: fmt.time(trip.startedAt) })} · {t("transport.driverHome.progress", { done, total: trip.riders.length })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setDelayOpen(true)}>
            <Clock aria-hidden /> {t("transport.driverHome.delay")}
          </Button>
          <Button variant="destructive" onClick={end} loading={ending}>
            {!ending && <StopCircle aria-hidden />} {t("transport.live.endTrip")}
          </Button>
        </div>
      </div>

      <GpsBox state={gps.state} lastSentAt={gps.lastSentAt} sendFailed={gps.sendFailed} onRetry={gps.retry} />

      <div className="grid gap-5 lg:grid-cols-5">
        <Panel className="lg:col-span-3" title={t("transport.driverHome.ridersTitle")} description={t("transport.live.riders", { boarded: counts.BOARDED, waiting: counts.WAITING, dropped: counts.DROPPED, absent: counts.ABSENT })} bodyClassName="p-0">
          {trip.riders.length === 0 ? (
            <EmptyState compact icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.driverHome.noRiders")} />
          ) : (
            <ol className="divide-y">
              {ridersByStop(trip.stops, trip.riders).map(({ stop, riders }) => (
                <li key={stop?.id ?? "none"} className="p-4">
                  <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    {stop ? <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-bold ltr-nums">{stop.sequence}</span> : <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden />}
                    <span className="min-w-0 truncate">{stop ? stop.name : t("transport.driverHome.noStop")}</span>
                    {stop && (trip.type === "PICKUP" ? stop.pickupTime : stop.dropTime) ? <span className="text-xs font-normal text-muted-foreground ltr-nums">{trip.type === "PICKUP" ? stop.pickupTime : stop.dropTime}</span> : null}
                  </p>
                  {riders.length === 0 ? (
                    <p className="ps-8 text-xs text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-2">
                      {riders.map((r) => (
                        <RiderRow key={r.studentId} rider={r} tripType={trip.type} busy={pending === r.studentId} disabled={!!pending} onMark={(s) => mark(r, s)} />
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <LiveMap className="h-80 lg:col-span-2 lg:h-auto lg:min-h-[24rem]" label={t("transport.live.mapLabel")} stops={trip.stops} vehicles={van} />
      </div>

      <DelayDialog open={delayOpen} onOpenChange={setDelayOpen} tripId={trip.id} current={trip.delayMinutes} onDone={reload} />
    </div>
  );
}

function RiderRow({ rider, tripType, busy, disabled, onMark }: { rider: Rider; tripType: "PICKUP" | "DROP"; busy: boolean; disabled: boolean; onMark: (s: RiderStatus) => void }) {
  const { t, tx } = useI18n();
  const status = rider.status ?? "WAITING";
  return (
    <li className={cn("flex flex-wrap items-center gap-2 rounded-lg border p-2.5 ps-3 transition-colors", status === "DROPPED" && "bg-success/5", status === "ABSENT" && "bg-destructive/5")}>
      <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
        <span className="min-w-0 truncate font-medium">{rider.name}</span>
        <Badge tone={riderTone(status)}>{status === "DROPPED" && tripType === "PICKUP" ? t("transport.driverHome.reachedSchool") : tx(`transport.rider.${status}`, status)}</Badge>
      </div>
      <div className="ms-auto flex gap-1.5">
        {status === "WAITING" && (
          <>
            <Button size="sm" onClick={() => onMark("BOARDED")} loading={busy} disabled={disabled}>
              {!busy && <LogIn className="rtl:rotate-180" aria-hidden />} {t("transport.driverHome.boarded")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onMark("ABSENT")} disabled={disabled}>
              <UserX aria-hidden /> {t("transport.driverHome.absent")}
            </Button>
          </>
        )}
        {status === "BOARDED" && (
          <>
            <Button size="sm" onClick={() => onMark("DROPPED")} loading={busy} disabled={disabled}>
              {!busy && <LogOut className="rtl:rotate-180" aria-hidden />} {tripType === "PICKUP" ? t("transport.driverHome.reachedSchool") : t("transport.driverHome.dropped")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onMark("WAITING")} disabled={disabled}>
              <RotateCcw aria-hidden /> {t("transport.driverHome.undo")}
            </Button>
          </>
        )}
        {(status === "DROPPED" || status === "ABSENT") && (
          <Button size="sm" variant="ghost" onClick={() => onMark(status === "DROPPED" ? "BOARDED" : "WAITING")} loading={busy} disabled={disabled}>
            {!busy && <RotateCcw aria-hidden />} {t("transport.driverHome.undo")}
          </Button>
        )}
      </div>
    </li>
  );
}

function GpsBox({ state, lastSentAt, sendFailed, onRetry }: { state: GpsState; lastSentAt: number | null; sendFailed: boolean; onRetry: () => void }) {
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
          <p className="mt-0.5 text-muted-foreground">
            {sendFailed ? t("transport.driverHome.gps.failed") : lastSentAt ? t("transport.driverHome.gps.lastSent", { when: fmt.relative(lastSentAt) }) : null} {t("transport.driverHome.gps.keepOpen")}
          </p>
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
      toast.success(t("transport.driverHome.delaySent", { n: res.data?.notified ?? 0 }));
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
          <Button onClick={send} loading={busy}>
            {t("transport.driverHome.delaySend")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("transport.driverHome.delayMinutes")}>
          <Select value={minutes} onChange={(e) => setMinutes(e.target.value)} options={DELAY_OPTIONS.map((n) => ({ value: String(n), label: t("transport.driverHome.delayOption", { n }) }))} />
        </Field>
        <Field label={t("transport.driverHome.delayNote")} optional>
          <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t("transport.driverHome.delayNotePh")} />
        </Field>
      </div>
    </Modal>
  );
}

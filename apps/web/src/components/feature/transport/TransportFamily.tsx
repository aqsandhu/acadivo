"use client";
/**
 * The school van for a parent or a student: route and stop, the live map with an ETA while a
 * trip is running, and the last 30 days of trips. Outside trips there is no location to show.
 */
import { useEffect, useMemo, useRef } from "react";
import { Bus, Clock, MapPin, Moon, Phone, Radio, UserRound } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useFormat } from "@/lib/i18n/format";
import { useI18n, type TFn } from "@/lib/i18n/I18nProvider";
import { useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { AREA } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, type Tone } from "@/components/ui/badge";
import { Panel } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { AsyncBlock, EmptyState } from "@/components/ui/states";
import { LiveMap, type MapStop } from "./LiveMap";
import { etaMinutes, kmLabel, TRANSPORT_EVENTS, useVanPositions, type TripState, type VanPosition } from "./live";

export interface FamilyTransport {
  studentId: string;
  studentName: string;
  route: { id: string; name: string; stops: Array<{ id: string; name: string; lat: number; lng: number; sequence: number }> };
  stop: { id: string; name: string; lat: number; lng: number; pickupTime: string | null; dropTime: string | null };
  vehicle: { id: string; plateNumber: string; name: string | null; helperName: string | null; helperPhone: string | null } | null;
  driver: { name: string; phone: string | null } | null;
  activeTrip: (TripState & { riderStatus: string | null; eta: { distanceMeters: number; etaSeconds: number; etaAt: string } | null }) | null;
}

export const riderTone = (s?: string | null): Tone => (s === "BOARDED" ? "info" : s === "DROPPED" ? "success" : s === "ABSENT" ? "danger" : "neutral");

export function TransportFamily() {
  const { t } = useI18n();
  const { user } = useAuth();
  const search = useSearchParams();
  const wantedChild = search?.get("child") ?? "";
  const mine = useApi<FamilyTransport[]>(E.transport.my);
  const rows = useMemo(() => {
    const list = mine.data ?? [];
    return wantedChild ? [...list].sort((a, b) => Number(b.studentId === wantedChild) - Number(a.studentId === wantedChild)) : list;
  }, [mine.data, wantedChild]);
  const vehicleIds = useMemo(() => [...new Set(rows.map((r) => r.vehicle?.id).filter((v): v is string => !!v))], [rows]);
  const reload = mine.reload;
  const positions = useVanPositions(vehicleIds, () => void reload());
  // Boarded / dropped changes arrive for this family only.
  useSocketEvent(TRANSPORT_EVENTS.RIDER, () => void reload());
  // The ETA comes from the API: refresh it gently while a trip is running (also covers a dropped socket).
  const anyActive = rows.some((r) => r.activeTrip);
  useEffect(() => {
    if (!anyActive) return;
    const h = setInterval(() => void reload(), 20000);
    return () => clearInterval(h);
  }, [anyActive, reload]);
  // New GPS points: refresh the ETA with them (at most every 10 s) so the minutes shrink as the van
  // moves, and the first point of a trip shows an ETA right away instead of after up to 20 s.
  const lastEtaFetch = useRef(0);
  useEffect(() => {
    const moving = rows.some((r) => r.activeTrip && r.vehicle && positions[r.vehicle.id]);
    if (!moving || Date.now() - lastEtaFetch.current < 10000) return;
    lastEtaFetch.current = Date.now();
    void reload();
  }, [positions, rows, reload]);

  return (
    <div className="page-container">
      <PageHeader icon={<Bus />} area="marigold" title={t("transport.navFamily")} description={t("transport.subFamily")} />
      <AsyncBlock
        state={mine}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState area="marigold" icon={<Bus className="h-7 w-7" aria-hidden />} title={t(user?.role === "PARENT" ? "transport.family.notAssignedChild" : "transport.family.notAssigned")} description={t(user?.role === "PARENT" ? "transport.family.notAssignedHint" : "transport.family.notAssignedHintStudent")} />}
      >
        {() => (
          <div className="space-y-6">
            {rows.map((r) => (
              <ChildVan key={r.studentId} row={r} live={r.vehicle ? positions[r.vehicle.id] : undefined} showName={user?.role === "PARENT"} />
            ))}
            <History refreshKey={rows.map((r) => `${r.activeTrip?.tripId ?? "-"}:${r.activeTrip?.riderStatus ?? "-"}`).join("|")} />
          </div>
        )}
      </AsyncBlock>
    </div>
  );
}

function ChildVan({ row, live, showName }: { row: FamilyTransport; live?: VanPosition; showName: boolean }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const trip = row.activeTrip;
  const pos = trip ? (live && live.tripId === trip.tripId ? live : trip.last) : null;
  const stops: MapStop[] = row.route.stops.map((s) => ({ ...s, highlight: s.id === row.stop.id }));
  const ordered = [...row.route.stops].sort((a, b) => a.sequence - b.sequence);
  const minutes = etaMinutes(trip?.eta?.etaSeconds);
  const vanLabel = row.vehicle ? row.vehicle.name || row.vehicle.plateNumber : "";
  const off = trip?.riderStatus === "DROPPED" || trip?.riderStatus === "ABSENT";

  return (
    <section className="surface overflow-hidden" aria-label={showName ? row.studentName : row.route.name}>
      <header className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
        <AreaIcon area="marigold" size={44}>
          <Bus />
        </AreaIcon>
        <div className="min-w-[9rem] flex-1">
          <h2 className="truncate font-display text-lg font-semibold leading-tight">
            <bdi>{showName ? row.studentName : row.route.name}</bdi>
          </h2>
          <p className="truncate text-sm text-muted-foreground">
            <bdi>{showName ? row.route.name : vanLabel}</bdi>
          </p>
        </div>
        {trip && (
          <Badge tone="success">
            <Radio className="h-3 w-3" aria-hidden /> {t("transport.family.liveNow")} · {tx(`transport.trip.${trip.type}`, trip.type)}
          </Badge>
        )}
      </header>

      {trip ? (
        <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
          {/* The one answer a parent came for, in big words. */}
          <div className={cn("rounded-2xl p-4", AREA.marigold.wash)} aria-live="polite">
            <div className="flex flex-wrap items-center gap-2">
              {trip.riderStatus && <Badge tone={riderTone(trip.riderStatus)}>{tx(`transport.rider.${trip.riderStatus}`, trip.riderStatus)}</Badge>}
              {trip.delayMinutes > 0 && (
                <Badge tone="warning">
                  <Clock className="h-3 w-3" aria-hidden />
                  {t("transport.trip.delay", { n: trip.delayMinutes })}
                  {trip.delayNote ? ` — ${trip.delayNote}` : ""}
                </Badge>
              )}
            </div>
            {minutes !== null && !off ? (
              <p className="mt-2 font-display text-2xl font-semibold leading-snug sm:text-[28px]">{t("transport.family.eta", { n: minutes })}</p>
            ) : (
              <p className="mt-2 font-display text-xl font-semibold leading-snug">{off ? tx(`transport.family.done.${trip.riderStatus}`, "") : t("transport.family.onTheWay")}</p>
            )}
            {trip.eta && !off && (
              <p className="mt-1 text-[15px] text-foreground/75">
                {t("transport.family.distance", { km: kmLabel(trip.eta.distanceMeters) })} · {t("transport.family.etaAt", { time: fmt.time(trip.eta.etaAt) })}
              </p>
            )}
          </div>
          <LiveMap className="h-72 sm:h-80" label={t("transport.live.mapLabel")} stops={stops} vehicles={pos ? [{ id: trip.vehicleId, label: vanLabel, lat: pos.lat, lng: pos.lng }] : []} />
          <p className="text-xs text-muted-foreground">{pos ? t("transport.live.updated", { when: fmt.relative(pos.recordedAt) }) : t("transport.live.waitingGps")}</p>
        </div>
      ) : (
        <div className="mx-4 mb-4 flex items-start gap-3 rounded-2xl bg-muted/50 p-4 sm:mx-5 sm:mb-5">
          <span aria-hidden className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-muted-foreground">
            <Moon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold">{t("transport.family.notOnTrip")}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{t("transport.family.notOnTripHint")}</p>
          </div>
        </div>
      )}

      <div className="grid gap-x-8 gap-y-5 border-t p-4 sm:p-5 lg:grid-cols-2">
        {/* The stops in order, yours marked. */}
        <div className="min-w-0">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">{t("transport.route.stops")}</h3>
          <ol>
            {ordered.map((s, i) => {
              const mine = s.id === row.stop.id;
              return (
                <li key={s.id} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < ordered.length - 1 && <span aria-hidden className="absolute bottom-0 start-[13px] top-7 w-0.5 rounded-full bg-border" />}
                  <span aria-hidden className={cn("relative z-[1] mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ltr-nums", mine ? "bg-area-marigold text-area-on" : "bg-muted text-muted-foreground")}>
                    {mine ? <MapPin className="h-3.5 w-3.5" /> : s.sequence}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("leading-snug", mine ? "font-semibold" : "text-foreground/80")}>
                      <bdi>{s.name}</bdi>
                    </p>
                    {mine && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", AREA.marigold.soft, AREA.marigold.text)}>{t("transport.family.yourStop")}</span>
                        {row.stop.pickupTime && (
                          <span className="text-muted-foreground">
                            {t("transport.route.pickup")}: <bdi className="font-medium text-foreground ltr-nums">{row.stop.pickupTime}</bdi>
                          </span>
                        )}
                        {row.stop.dropTime && (
                          <span className="text-muted-foreground">
                            {t("transport.route.drop")}: <bdi className="font-medium text-foreground ltr-nums">{row.stop.dropTime}</bdi>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {/* The van and the people on it; a phone number that is shown can be called with one tap. */}
        <dl className="min-w-0 space-y-3">
          {row.vehicle && (
            <Fact icon={<Bus />} label={t("transport.family.van")}>
              <bdi className="font-medium">{vanLabel}</bdi>
              <span className="num-block block text-xs text-muted-foreground ltr-nums">{row.vehicle.plateNumber}</span>
            </Fact>
          )}
          {row.driver && (
            <Fact icon={<UserRound />} label={t("transport.family.driver")} call={row.driver.phone ? { phone: row.driver.phone, label: t("transport.family.callDriver") } : undefined}>
              <bdi className="font-medium">{row.driver.name}</bdi>
              {row.driver.phone && <span className="num-block block text-xs text-muted-foreground ltr-nums">{row.driver.phone}</span>}
            </Fact>
          )}
          {row.vehicle?.helperName && (
            <Fact icon={<UserRound />} label={t("transport.family.helper")} call={row.vehicle.helperPhone ? { phone: row.vehicle.helperPhone, label: t("transport.family.callHelper") } : undefined}>
              <bdi className="font-medium">{row.vehicle.helperName}</bdi>
              {row.vehicle.helperPhone && <span className="num-block block text-xs text-muted-foreground ltr-nums">{row.vehicle.helperPhone}</span>}
            </Fact>
          )}
        </dl>
      </div>
    </section>
  );
}

function Fact({ icon, label, call, children }: { icon: React.ReactNode; label: string; call?: { phone: string; label: string }; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <AreaIcon area="marigold" size={40}>
        {icon}
      </AreaIcon>
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="min-w-0">{children}</dd>
      </div>
      {call && (
        <a
          href={`tel:${call.phone}`}
          aria-label={call.label}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-tile transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
        >
          <Phone className="h-4 w-4" aria-hidden /> {t("transport.family.call")}
        </a>
      )}
    </div>
  );
}

/** On a morning pickup "DROPPED" means the child got off at school: say so, as the driver's screen does. */
export function historyStatus(r: Rec, t: TFn, tx: (k: string, fallback?: string) => string): string {
  if (r.status === "DROPPED" && r.type === "PICKUP") return t("transport.driverHome.reachedSchool");
  // The trip is over but nobody marked the drop (the office ended it): never "On board" for ever (V14).
  if (r.status === "BOARDED" && r.tripStatus && r.tripStatus !== "ACTIVE") return t("transport.rider.endedOnBoard");
  return tx(`transport.rider.${r.status}`, String(r.status));
}

function History({ refreshKey }: { refreshKey: string }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const history = useApi<Rec[]>(E.transport.myHistory, { days: 30 });
  // A trip that starts, ends or marks the child changes this list: fetch it again instead of showing the old status.
  const reloadHistory = history.reload;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void reloadHistory();
  }, [refreshKey, reloadHistory]);
  return (
    <Panel title={t("transport.family.history")} bodyClassName="p-0">
      <DataTable
        className="rounded-none border-0 shadow-none"
        rows={history.data}
        loading={history.loading}
        error={history.error}
        onRetry={() => void history.reload()}
        rowKey={(r) => `${r.tripId}-${r.studentId}`}
        empty={<EmptyState compact title={t("transport.family.noHistory")} />}
        columns={[
          { key: "date", header: t("common.date"), primary: true, cell: (r) => fmt.dateTime(r.date) },
          { key: "type", header: t("common.type"), cell: (r) => tx(`transport.trip.${r.type}`, String(r.type)) },
          { key: "stop", header: t("transport.assign.stop"), mobileHidden: true, cell: (r) => String(r.stop ?? "—") },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={riderTone(String(r.status))}>{historyStatus(r, t, tx)}</Badge> },
          { key: "boarded", header: t("transport.rider.BOARDED"), mobileHidden: true, cell: (r) => fmt.time(r.boardedAt) },
          { key: "dropped", header: t("transport.rider.DROPPED"), mobileHidden: true, cell: (r) => fmt.time(r.droppedAt) },
        ]}
      />
    </Panel>
  );
}

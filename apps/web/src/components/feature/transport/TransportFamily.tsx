"use client";
/**
 * The school van for a parent or a student: route and stop, the live map with an ETA while a
 * trip is running, and the last 30 days of trips. Outside trips there is no location to show.
 */
import { useEffect, useMemo, useRef } from "react";
import { Bus, Clock, MapPin, Phone, Radio } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useSocketEvent } from "@/lib/realtime/RealtimeProvider";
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
      <PageHeader icon={<Bus />} title={t("transport.navFamily")} description={t("transport.subFamily")} />
      <AsyncBlock
        state={mine}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.family.notAssigned")} description={t("transport.family.notAssignedHint")} />}
      >
        {() => (
          <div className="space-y-6">
            {rows.map((r) => (
              <ChildVan key={r.studentId} row={r} live={r.vehicle ? positions[r.vehicle.id] : undefined} showName={user?.role === "PARENT"} />
            ))}
            <History />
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
  const minutes = etaMinutes(trip?.eta?.etaSeconds);
  const vanLabel = row.vehicle ? row.vehicle.name || row.vehicle.plateNumber : "";

  return (
    <Panel
      title={showName ? row.studentName : row.route.name}
      description={showName ? row.route.name : undefined}
      action={
        trip ? (
          <Badge tone="success">
            <Radio className="h-3 w-3" aria-hidden /> {t("transport.family.liveNow")} · {tx(`transport.trip.${trip.type}`, trip.type)}
          </Badge>
        ) : undefined
      }
    >
      <div className="grid gap-5 lg:grid-cols-5">
        <dl className="grid grid-cols-2 gap-4 text-sm lg:col-span-2 lg:grid-cols-1">
          <Fact icon={<MapPin />} label={t("transport.family.yourStop")}>
            <span className="font-medium">{row.stop.name}</span>
            <span className="block text-xs text-muted-foreground ltr-nums">
              {row.stop.pickupTime ? `${t("transport.route.pickup")}: ${row.stop.pickupTime}` : ""}
              {row.stop.pickupTime && row.stop.dropTime ? " · " : ""}
              {row.stop.dropTime ? `${t("transport.route.drop")}: ${row.stop.dropTime}` : ""}
            </span>
          </Fact>
          {row.vehicle && (
            <Fact icon={<Bus />} label={t("transport.family.van")}>
              <span className="font-medium">{vanLabel}</span>
              <span className="block text-xs text-muted-foreground ltr-nums">{row.vehicle.plateNumber}</span>
            </Fact>
          )}
          {row.driver && (
            <Fact icon={<Phone />} label={t("transport.family.driver")}>
              <span className="font-medium">{row.driver.name}</span>
              {row.driver.phone && (
                <a href={`tel:${row.driver.phone}`} className="block text-xs font-medium text-primary underline-offset-2 hover:underline ltr-nums" aria-label={t("transport.family.callDriver")}>
                  {row.driver.phone}
                </a>
              )}
            </Fact>
          )}
          {row.vehicle?.helperName && (
            <Fact icon={<Phone />} label={t("transport.family.helper")}>
              <span className="font-medium">{row.vehicle.helperName}</span>
              {row.vehicle.helperPhone && <span className="block text-xs text-muted-foreground ltr-nums">{row.vehicle.helperPhone}</span>}
            </Fact>
          )}
        </dl>
        <div className="space-y-3 lg:col-span-3">
          {trip ? (
            <>
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                {trip.riderStatus && <Badge tone={riderTone(trip.riderStatus)}>{tx(`transport.rider.${trip.riderStatus}`, trip.riderStatus)}</Badge>}
                {minutes !== null && (
                  <Badge tone="primary">
                    <Clock className="h-3 w-3" aria-hidden /> {t("transport.family.eta", { n: minutes })}
                  </Badge>
                )}
                {trip.eta && <span className="text-xs text-muted-foreground">{t("transport.family.distance", { km: kmLabel(trip.eta.distanceMeters) })} · {t("transport.family.etaAt", { time: fmt.time(trip.eta.etaAt) })}</span>}
                {trip.delayMinutes > 0 && <Badge tone="warning">{t("transport.trip.delay", { n: trip.delayMinutes })}{trip.delayNote ? ` — ${trip.delayNote}` : ""}</Badge>}
              </div>
              <LiveMap className="h-72 sm:h-80" label={t("transport.live.mapLabel")} stops={stops} vehicles={pos ? [{ id: trip.vehicleId, label: vanLabel, lat: pos.lat, lng: pos.lng }] : []} />
              <p className="text-xs text-muted-foreground">{pos ? t("transport.live.updated", { when: fmt.relative(pos.recordedAt) }) : t("transport.live.waitingGps")}</p>
            </>
          ) : (
            <EmptyState compact icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.family.notOnTrip")} description={t("transport.family.notOnTripHint")} />
          )}
        </div>
      </div>
    </Panel>
  );
}

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:h-4 [&_svg]:w-4" aria-hidden>
        {icon}
      </div>
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd>{children}</dd>
      </div>
    </div>
  );
}

function History() {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const history = useApi<Rec[]>(E.transport.myHistory, { days: 30 });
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
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={riderTone(String(r.status))}>{tx(`transport.rider.${r.status}`, String(r.status))}</Badge> },
          { key: "boarded", header: t("transport.rider.BOARDED"), mobileHidden: true, cell: (r) => fmt.time(r.boardedAt) },
          { key: "dropped", header: t("transport.rider.DROPPED"), mobileHidden: true, cell: (r) => fmt.time(r.droppedAt) },
        ]}
      />
    </Panel>
  );
}

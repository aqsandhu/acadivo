"use client";
/**
 * A van driver's home on the web: their vehicle, route, stops and riders (first names only).
 * Trips themselves — GPS sharing, boarding — run in the mobile app, which has the phone's GPS.
 */
import { Bus, MapPin, Smartphone } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { AsyncBlock, EmptyState } from "@/components/ui/states";
import { LiveMap } from "./LiveMap";
import type { TripState } from "./live";

interface DriverStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sequence: number;
  pickupTime: string | null;
  dropTime: string | null;
}
interface DriverData {
  vehicles: Array<{
    id: string;
    plateNumber: string;
    name: string | null;
    capacity: number;
    routes: Array<{ id: string; name: string; stops: DriverStop[]; students: Array<{ studentId: string; name: string; stopId: string | null }> }>;
  }>;
  activeTrip: (TripState & { id: string }) | null;
}

export function DriverHome() {
  const { t, tx } = useI18n();
  const home = useApi<DriverData>(E.transport.driverHome);
  return (
    <div className="page-container">
      <PageHeader icon={<Bus />} title={t("transport.driverHome.title")} description={t("transport.driverHome.sub")} />
      <div className="mb-5 flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
        <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div>
          <p className="font-semibold">{t("transport.driverHome.useApp")}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("transport.driverHome.useAppHint")}</p>
        </div>
      </div>
      <AsyncBlock
        state={home}
        isEmpty={(d) => d.vehicles.length === 0}
        empty={<EmptyState icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.driverHome.noVehicle")} description={t("transport.driverHome.noVehicleHint")} />}
      >
        {(d) => (
          <div className="space-y-6">
            {d.activeTrip && (
              <Badge tone="success">
                {t("transport.driverHome.tripRunning")} · {tx(`transport.trip.${d.activeTrip.type}`, d.activeTrip.type)}
              </Badge>
            )}
            {d.vehicles.map((v) => (
              <Panel key={v.id} title={v.name || v.plateNumber} description={`${v.plateNumber} · ${t("transport.vehicle.capacity")}: ${v.capacity}`}>
                <div className="space-y-6">
                  {v.routes.map((r) => (
                    <div key={r.id} className="grid gap-4 lg:grid-cols-2">
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">{r.name}</h3>
                        <ol className="space-y-2">
                          {r.stops.map((s) => {
                            const riders = r.students.filter((x) => x.stopId === s.id);
                            return (
                              <li key={s.id} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold ltr-nums">{s.sequence}</span>
                                <div className="min-w-0">
                                  <p className="font-medium">
                                    <MapPin className="me-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                                    {s.name}
                                    {s.pickupTime ? <span className="ms-2 text-xs text-muted-foreground ltr-nums">{s.pickupTime}</span> : null}
                                  </p>
                                  <p className="text-xs text-muted-foreground">{riders.map((x) => x.name).join(", ") || "—"}</p>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                      <LiveMap className="h-72" label={t("transport.live.mapLabel")} stops={r.stops} />
                    </div>
                  ))}
                </div>
              </Panel>
            ))}
          </div>
        )}
      </AsyncBlock>
    </div>
  );
}

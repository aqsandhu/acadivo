"use client";
/**
 * Transport for the principal and the administration: live fleet map, vehicles, drivers,
 * routes with ordered stops, student ↔ stop assignment, trip history and van attendance.
 */
import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Bus, Check, ChevronRight, IdCard, MapPin, Pencil, Plus, Power, Radio, Route as RouteIcon, StopCircle, Trash2, UserPlus, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, uniqueIdOf, userIdOf } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AREA } from "@/lib/areas";
import { cn, compact, todayISODate } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, NoMatchState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { useSmsAvailable } from "@/lib/hooks/sms";
import { LiveMap, type MapStop } from "./LiveMap";
import { useVanPositions, type TripState, type VanPosition } from "./live";
import { riderTone } from "./TransportFamily";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

type Tab = "live" | "vehicles" | "drivers" | "routes" | "students" | "trips" | "report";
const TRANSPORT_TABS: readonly Tab[] = ["live", "drivers", "vehicles", "routes", "students", "trips", "report"];
const tripTone = (s: string): Tone => (s === "ACTIVE" ? "success" : s === "COMPLETED" ? "neutral" : "warning");

/** The API's fixed reason when the office ended a trip with children on board (V14). */
export const ENDED_BY_OFFICE_ON_BOARD = "Trip ended by the office with children still on board";
const OFFICE_REASONS: Record<string, string> = {
  [ENDED_BY_OFFICE_ON_BOARD]: "transport.trip.endedByOfficeOnBoard",
  "Ended by the school office": "transport.trip.endedByOffice",
  "Closed automatically: no GPS update": "transport.trip.closedNoGps",
};
/** Names of the children the API says are still on board (error CHILDREN_ON_BOARD), else null. */
export function childrenOnBoard(e: unknown): string[] | null {
  const err = e as { code?: string; details?: { students?: Array<{ name?: string }> } } | null;
  if (err?.code !== "CHILDREN_ON_BOARD") return null;
  return (err.details?.students ?? []).map((x) => String(x.name ?? "").trim() || "—");
}
/** What the status column says: an office-ended trip with children on board is not "Completed" or "Closed early". */
export function tripStatusKey(trip: { status: string; endedReason?: string | null }): string {
  return trip.endedReason === ENDED_BY_OFFICE_ON_BOARD ? "transport.trip.endedByOfficeShort" : `transport.trip.${trip.status}`;
}
/** A stored end reason in the reader's language (unknown ones stay as written). */
export function endedReasonKey(reason?: string | null): string | null {
  return reason ? (OFFICE_REASONS[reason] ?? null) : null;
}
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** True when the "licence valid until" date has passed (the school should not send this driver out). */
export function licenceExpired(value: unknown, now: Date = new Date()): boolean {
  const day = typeof value === "string" ? value.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return day < `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function TransportStaff() {
  const { t } = useI18n();
  const [tab, setTab] = useUrlTab<Tab>("live", TRANSPORT_TABS);
  return (
    <div className="page-container">
      <PageHeader icon={<Bus />} area="marigold" title={t("transport.title")} description={t("transport.subStaff")} />
      <Tabs
        className="mb-5"
        label={t("transport.title")}
        value={tab}
        onChange={setTab}
        items={(["live", "drivers", "vehicles", "routes", "students", "trips", "report"] as Tab[]).map((v) => ({ value: v, label: t(`transport.tabs.${v}`) }))}
      />
      {tab === "live" && <LiveTab go={setTab} />}
      {tab === "vehicles" && <VehiclesTab />}
      {tab === "drivers" && <DriversTab />}
      {tab === "routes" && <RoutesTab />}
      {tab === "students" && <StudentsTab />}
      {tab === "trips" && <TripsTab />}
      {tab === "report" && <ReportTab />}
    </div>
  );
}

// ── Live fleet ───────────────────────────────────

interface StaffTrip extends TripState {
  id: string;
  vehicle: { id: string; plateNumber: string; name: string | null; capacity: number };
  route: { id: string; name: string };
  driver: { id: string; name: string; phone: string | null } | null;
  counts: { total: number; waiting: number; boarded: number; dropped: number; absent: number };
  endedReason?: string | null;
}

/**
 * The four things a school sets up once, in order. Each tile opens its tab; the first one still
 * empty says "start here", finished ones carry a tick and their number.
 */
function SetupSteps({ go, vehiclesTotal }: { go: (tab: Tab) => void; vehiclesTotal: number | undefined }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const drivers = useApi<Rec[]>(E.transport.drivers, { limit: 200 });
  const routes = useApi<Rec[]>(E.transport.routes, { limit: 200 });
  const loading = drivers.initialLoading || routes.initialLoading || vehiclesTotal === undefined;
  const steps: Array<{ tab: Tab; icon: React.ReactNode; n: number }> = [
    { tab: "drivers", icon: <IdCard />, n: (drivers.data ?? []).length },
    { tab: "vehicles", icon: <Bus />, n: vehiclesTotal ?? 0 },
    { tab: "routes", icon: <RouteIcon />, n: (routes.data ?? []).length },
    { tab: "students", icon: <Users />, n: (routes.data ?? []).reduce((sum, r) => sum + Number(r.students ?? 0), 0) },
  ];
  const next = loading ? -1 : steps.findIndex((x) => x.n === 0);
  return (
    <section aria-label={t("transport.setup.title")}>
      {next >= 0 && (
        <div className="mb-3">
          <h2 className="font-display text-lg font-semibold">{t("transport.setup.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("transport.setup.hint")}</p>
        </div>
      )}
      <ol className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        {steps.map((x, i) => {
          const done = x.n > 0;
          const isNext = i === next;
          return (
            <li key={x.tab}>
              <button
                type="button"
                data-testid={`transport-step-${x.tab}`}
                onClick={() => go(x.tab)}
                className={cn(
                  "surface group flex h-full w-full items-center gap-3 p-3.5 text-start transition duration-200 hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 active:scale-[0.98] sm:p-4",
                  isNext && "border-2 border-area-marigold/60"
                )}
              >
                <span className="relative shrink-0">
                  <AreaIcon area="marigold" solid={isNext} size={44}>
                    {x.icon}
                  </AreaIcon>
                  {done && (
                    <span aria-hidden className="absolute -end-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-card bg-success text-success-foreground">
                      <Check className="h-3 w-3" strokeWidth={3.5} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-muted-foreground">{isNext ? t("transport.setup.startHere") : t("transport.setup.step", { n: i + 1 })}</span>
                  <span className="font-display block truncate text-[15px] font-semibold leading-snug">{t(`transport.tabs.${x.tab}`)}</span>
                </span>
                <span className={cn("font-display shrink-0 text-xl font-semibold ltr-nums", !done && "text-muted-foreground/60")}>{loading ? "–" : fmt.number(x.n)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LiveTab({ go }: { go: (tab: Tab) => void }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const fleet = useApi<{ vehiclesTotal: number; onTrip: number; trips: StaffTrip[] }>(E.transport.fleetLive);
  const trips = useMemo(() => fleet.data?.trips ?? [], [fleet.data]);
  const reload = fleet.reload;
  const positions = useVanPositions(
    trips.map((x) => x.vehicleId),
    () => void reload()
  );
  useEffect(() => {
    const h = setInterval(() => void reload(), 30000);
    return () => clearInterval(h);
  }, [reload]);
  const posOf = (trip: StaffTrip): VanPosition | null => {
    const live = positions[trip.vehicleId];
    return live && live.tripId === trip.tripId ? live : trip.last;
  };
  const vans = trips.flatMap((trip) => {
    const p = posOf(trip);
    return p ? [{ id: trip.vehicleId, label: trip.vehicle.name || trip.vehicle.plateNumber, lat: p.lat, lng: p.lng }] : [];
  });
  const end = async (trip: StaffTrip) => {
    if (!(await confirm({ title: t("transport.live.endTrip"), body: t("transport.live.endTripConfirm"), danger: true, confirmLabel: t("transport.live.endTrip") }))) return;
    const done = () => {
      toast.success(t("common.savedOk"));
      invalidate(E.transport.fleetLive, E.transport.trips);
    };
    try {
      await api.post(E.transport.tripEnd(trip.id), {});
      done();
    } catch (e) {
      // Children are still marked "on board": the office sees their names and must say yes once more (V14).
      const names = childrenOnBoard(e);
      if (!names) return toast.error((e as Error).message);
      const yes = await confirm({
        title: t("transport.live.onBoardTitle", { n: names.length }),
        body: (
          <div className="space-y-2" data-testid="end-trip-on-board">
            <ul className="list-disc space-y-0.5 ps-5 font-medium text-foreground">
              {names.map((n, i) => (
                <li key={i}>
                  <bdi>{n}</bdi>
                </li>
              ))}
            </ul>
            <p>{t("transport.live.onBoardBody")}</p>
          </div>
        ),
        danger: true,
        confirmLabel: t("transport.live.onBoardConfirm"),
      });
      if (!yes) return;
      try {
        await api.post(E.transport.tripEnd(trip.id), { confirmOnBoard: true });
        done();
      } catch (e2) {
        toast.error((e2 as Error).message);
      }
    }
  };

  return (
    <div className="space-y-5">
      <SetupSteps go={go} vehiclesTotal={fleet.data?.vehiclesTotal} />
      <div className="grid gap-5 lg:grid-cols-5">
        <Panel
          className="lg:order-2 lg:col-span-2"
          title={t("transport.live.onTrip")}
          description={t("transport.live.safety")}
          action={
            <Badge tone={trips.length ? "success" : "neutral"} data-testid="transport-on-trip">
              {trips.length > 0 && <Radio className="h-3 w-3" aria-hidden />} {t("transport.live.onTripOf", { n: fmt.number(fleet.data?.onTrip ?? 0), total: fmt.number(fleet.data?.vehiclesTotal ?? 0) })}
            </Badge>
          }
          bodyClassName="p-0"
        >
          {trips.length === 0 ? (
            <EmptyState compact area="marigold" icon={<Bus className="h-7 w-7" aria-hidden />} title={t("transport.live.noTrips")} description={t("transport.live.noTripsHint")} />
          ) : (
            <ul className="divide-y">
              {trips.map((trip) => {
                const p = posOf(trip);
                return (
                  <li key={trip.id} className="space-y-2.5 p-4">
                    <div className="flex items-center gap-3">
                      <AreaIcon area="marigold" size={40}>
                        <Bus />
                      </AreaIcon>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">
                          <bdi>{trip.vehicle.name || trip.vehicle.plateNumber}</bdi>
                        </p>
                        <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
                          <span>{tx(`transport.trip.${trip.type}`, trip.type)}</span>
                          <span aria-hidden>·</span>
                          <bdi>{trip.route.name}</bdi>
                          {trip.driver && (
                            <>
                              <span aria-hidden>·</span>
                              <bdi>{trip.driver.name}</bdi>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    {trip.counts.total > 0 && (
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <div className={cn("h-full rounded-full", AREA.marigold.bar)} style={{ width: `${Math.round(((trip.counts.total - trip.counts.waiting) / trip.counts.total) * 100)}%` }} />
                      </div>
                    )}
                    <p className="text-sm text-foreground/80">{t("transport.live.riders", { boarded: trip.counts.boarded, waiting: trip.counts.waiting, dropped: trip.counts.dropped, absent: trip.counts.absent })}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="flex flex-wrap items-center gap-2">
                        {trip.delayMinutes > 0 && <Badge tone="warning">{t("transport.trip.delay", { n: trip.delayMinutes })}</Badge>}
                        <span className="text-muted-foreground">{p ? t("transport.live.updated", { when: fmt.relative(p.recordedAt) }) : t("transport.live.waitingGps")}</span>
                      </span>
                      <Button size="sm" variant="outline" onClick={() => void end(trip)}>
                        <StopCircle /> {t("transport.live.endTrip")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <LiveMap className="h-[320px] sm:h-[420px] lg:order-1 lg:col-span-3" label={t("transport.live.mapLabel")} vehicles={vans} />
      </div>
      {dialog}
    </div>
  );
}

// ── Vehicles ─────────────────────────────────────

function useRemove() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const remove = async (path: string, body: string, ...refresh: string[]) => {
    if (!(await confirm({ title: t("common.confirmDelete"), body, danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(path);
      toast.success(t("common.deletedOk"));
      invalidate(...refresh);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return { remove, dialog };
}

function VehiclesTab() {
  const { t } = useI18n();
  const vehicles = useApi<Rec[]>(E.transport.vehicles, { limit: 200 });
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const { remove, dialog } = useRemove();
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("transport.vehicle.add")}
        </Button>
      </div>
      <DataTable
        rows={vehicles.data}
        loading={vehicles.loading}
        error={vehicles.error}
        onRetry={() => void vehicles.reload()}
        rowKey={(r) => str(r.id)}
        onRowClick={(r) => setEdit(r)}
        empty={
          <EmptyState
            area="marigold"
            icon={<Bus className="h-7 w-7" aria-hidden />}
            title={t("transport.vehicle.none")}
            description={t("transport.vehicle.noneHint")}
            action={
              <Button onClick={() => setEdit(null)}>
                <Plus /> {t("transport.vehicle.add")}
              </Button>
            }
          />
        }
        columns={[
          {
            key: "plate",
            header: t("transport.vehicle.plate"),
            primary: true,
            cell: (r) => (
              <div>
                <span className="font-medium ltr-nums">{str(r.plateNumber)}</span>
                {r.name ? <span className="block text-xs text-muted-foreground">{str(r.name)}</span> : null}
              </div>
            ),
          },
          { key: "driver", header: t("transport.vehicle.driver"), cell: (r) => str((r.driver as Rec | null)?.name) || <span className="text-muted-foreground">{t("transport.vehicle.noDriver")}</span> },
          { key: "seats", header: t("transport.vehicle.capacity"), cell: (r) => t("transport.vehicle.seatsUsed", { used: Number(r.studentsAssigned ?? 0), total: Number(r.capacity ?? 0) }) },
          { key: "routes", header: t("transport.tabs.routes"), mobileHidden: true, cell: (r) => asList<Rec>(r.routes).map((x) => str(x.name)).join(", ") || "—" },
          { key: "status", header: t("common.status"), mobileHidden: true, cell: (r) => <Badge tone={r.isActive ? "quiet" : "neutral"}>{r.isActive ? t("common.active") : t("common.inactive")}</Badge> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end">
                <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.transport.vehicle(str(r.id)), t("transport.vehicle.removeConfirm"), E.transport.vehicles, E.transport.routes)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]}
      />
      {edit !== undefined && <VehicleForm vehicle={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </>
  );
}

function useDriverOptions() {
  const drivers = useApi<Rec[]>(E.transport.drivers, { limit: 200 });
  return (drivers.data ?? []).filter((d) => d.isActive).map((d) => ({ value: str(d.id), label: `${str(d.name)} (${str(d.uniqueId)})` }));
}

function VehicleForm({ vehicle, onClose }: { vehicle: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const driverOptions = useDriverOptions();
  const [form, setForm] = useState({
    plateNumber: str(vehicle?.plateNumber),
    name: str(vehicle?.name),
    capacity: str(vehicle?.capacity ?? "12"),
    driverId: str(vehicle?.driverId),
    helperName: str(vehicle?.helperName),
    helperPhone: str(vehicle?.helperPhone),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = { plateNumber: form.plateNumber, name: form.name || null, capacity: Number(form.capacity), driverId: form.driverId || null, helperName: form.helperName || null, helperPhone: form.helperPhone || null };
      return vehicle ? api.put(E.transport.vehicle(str(vehicle.id)), body) : api.post(E.transport.vehicles, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.transport.vehicles, E.transport.drivers);
        onClose();
      },
    }
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={vehicle ? t("transport.vehicle.edit") : t("transport.vehicle.add")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="vehicle-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="vehicle-form" onSubmit={submit} className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("transport.vehicle.plate")} error={m.fieldErrors.plateNumber}>
            <Input required value={form.plateNumber} onChange={set("plateNumber")} maxLength={20} dir="ltr" placeholder="LEA 1234" />
          </Field>
          <Field label={t("transport.vehicle.name")} optional hint={t("transport.vehicle.nameHint")} error={m.fieldErrors.name}>
            <Input value={form.name} onChange={set("name")} maxLength={80} />
          </Field>
          <Field label={t("transport.vehicle.capacity")} error={m.fieldErrors.capacity}>
            <Input required type="number" min={1} max={200} inputMode="numeric" value={form.capacity} onChange={set("capacity")} />
          </Field>
          <Field label={t("transport.vehicle.driver")} optional error={m.fieldErrors.driverId}>
            <Select value={form.driverId} onChange={set("driverId")} options={driverOptions} placeholder={t("transport.vehicle.noDriver")} />
          </Field>
          <Field label={t("transport.vehicle.helper")} optional error={m.fieldErrors.helperName}>
            <Input value={form.helperName} onChange={set("helperName")} maxLength={80} />
          </Field>
          <Field label={t("transport.vehicle.helperPhone")} optional error={m.fieldErrors.helperPhone}>
            <Input type="tel" dir="ltr" value={form.helperPhone} onChange={set("helperPhone")} maxLength={20} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

// ── Drivers ──────────────────────────────────────

function DriversTab() {
  const { t } = useI18n();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const drivers = useApi<Rec[]>(E.transport.drivers, { limit: 200, search: search || undefined });
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const { remove, dialog } = useRemove();
  const toggle = async (r: Rec) => {
    try {
      await api.put(E.transport.driver(str(r.id)), { isActive: !r.isActive });
      toast.success(t("common.savedOk"));
      invalidate(E.transport.drivers, E.transport.vehicles, E.transport.fleetLive);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={search} onChange={setSearch} className="w-full sm:w-72" />
        <Button onClick={() => setEdit(null)}>
          <UserPlus /> {t("transport.driver.add")}
        </Button>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{t("transport.driver.limited")}</p>
      <DataTable
        rows={drivers.data}
        loading={drivers.loading}
        error={drivers.error}
        onRetry={() => void drivers.reload()}
        rowKey={(r) => str(r.id)}
        onRowClick={(r) => setEdit(r)}
        empty={
          search.trim() ? (
            <NoMatchState area="marigold" onClear={() => setSearch("")} />
          ) : (
          <EmptyState
            area="marigold"
            icon={<IdCard className="h-7 w-7" aria-hidden />}
            title={t("transport.driver.none")}
            description={t("transport.driver.noneHint")}
            action={
              <Button onClick={() => setEdit(null)}>
                <UserPlus /> {t("transport.driver.add")}
              </Button>
            }
          />
          )
        }
        columns={[
          {
            key: "name",
            header: t("common.name"),
            primary: true,
            cell: (r) => (
              <div>
                <span className="font-medium">{str(r.name)}</span>
                <span className="block text-xs text-muted-foreground ltr-nums">{str(r.uniqueId)}</span>
              </div>
            ),
          },
          { key: "phone", header: t("common.phone"), cell: (r) => <span className="ltr-nums">{str(r.phone)}</span> },
          { key: "license", header: t("transport.driver.license"), mobileHidden: true, cell: (r) => (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {str(r.licenseNumber) || "—"}
                {licenceExpired(r.licenseExpiry) && <Badge tone="danger">{t("transport.driver.licenseExpired")}</Badge>}
              </span>
            ),
          },
          { key: "vehicles", header: t("transport.driver.vehicles"), mobileHidden: true, cell: (r) => asList<Rec>(r.vehicles).map((v) => str(v.plateNumber)).join(", ") || "—" },
          {
            key: "status",
            header: t("common.status"),
            cell: (r) => (
              <div className="flex flex-wrap gap-1">
                <Badge tone={r.isActive ? "quiet" : "neutral"}>{r.isActive ? t("common.active") : t("common.inactive")}</Badge>
                {r.passwordSetupRequired ? <Badge tone="warning">{t("transport.driver.notSetUp")}</Badge> : null}
              </div>
            ),
          },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end">
                <Button size="icon-sm" variant="ghost" aria-label={r.isActive ? t("transport.driver.deactivate") : t("transport.driver.activate")} onClick={() => void toggle(r)}>
                  <Power />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.transport.driver(str(r.id)), t("transport.driver.removeConfirm"), E.transport.drivers, E.transport.vehicles)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]}
      />
      {edit !== undefined && <DriverForm driver={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </>
  );
}

function DriverForm({ driver, onClose }: { driver: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const sms = useSmsAvailable();
  const [made, setMade] = useState<Rec | null>(null);
  const toast = useToast();
  const [form, setForm] = useState({
    firstName: str(driver?.firstName),
    lastName: str(driver?.lastName),
    phone: str(driver?.phone),
    cnic: "",
    licenseNumber: str(driver?.licenseNumber),
    licenseExpiry: str(driver?.licenseExpiry).slice(0, 10),
    notes: str(driver?.notes),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = compact({ firstName: form.firstName, lastName: form.lastName, phone: form.phone, cnic: form.cnic || undefined, licenseNumber: form.licenseNumber || undefined, licenseExpiry: form.licenseExpiry || undefined, notes: form.notes || undefined });
      return driver ? api.put<Rec>(E.transport.driver(str(driver.id)), body) : api.post<Rec>(E.transport.drivers, body);
    },
    {
      onSuccess: (res) => {
        const created = (res as { data?: Rec } | undefined)?.data ?? (res as Rec | undefined);
        invalidate(E.transport.drivers);
        // A site without SMS: the driver needs the temporary password from this sheet to get in.
        if (!driver && created?.temporaryPassword) return setMade(created);
        toast.success(driver ? t("common.savedOk") : t("transport.driver.created", { id: str(created?.uniqueId) }));
        onClose();
      },
    }
  );
  if (made)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("common.generatedIds")} footer={<Button onClick={onClose}>{t("data.people.done")}</Button>}>
        <CredentialsCard hideTitle phone={str(made.phone)} items={[{ label: `${tx("enums.role.DRIVER")} — ${fullName(made)}`, uniqueId: str(made.uniqueId), password: str(made.temporaryPassword) }]} />
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={driver ? t("transport.driver.edit") : t("transport.driver.add")}
      description={driver ? undefined : sms ? t("transport.driver.idHint") : t("transport.driver.idHintNoSms")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="driver-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="driver-form"
        onSubmit={(e) => {
          e.preventDefault();
          void m.run();
        }}
        className="space-y-4"
      >
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.firstName")} error={m.fieldErrors.firstName}>
            <Input required value={form.firstName} onChange={set("firstName")} maxLength={60} />
          </Field>
          <Field label={t("common.lastName")} optional error={m.fieldErrors.lastName}>
            <Input value={form.lastName} onChange={set("lastName")} maxLength={60} />
          </Field>
          <Field label={t("common.phone")} error={m.fieldErrors.phone}>
            <Input required type="tel" dir="ltr" value={form.phone} onChange={set("phone")} placeholder="03001234567" maxLength={20} />
          </Field>
          <Field label={t("common.cnic")} optional hint={driver?.cnicMasked ? t("common.cnicKeepHint", { masked: str(driver.cnicMasked) }) : undefined} error={m.fieldErrors.cnic}>
            <Input dir="ltr" value={form.cnic} onChange={set("cnic")} placeholder="35202-1234567-1" maxLength={20} />
          </Field>
          <Field label={t("transport.driver.license")} optional error={m.fieldErrors.licenseNumber}>
            <Input dir="ltr" value={form.licenseNumber} onChange={set("licenseNumber")} maxLength={40} />
          </Field>
          <Field label={t("transport.driver.licenseExpiry")} optional error={m.fieldErrors.licenseExpiry} hint={licenceExpired(form.licenseExpiry) ? t("transport.driver.licenseExpiredHint") : undefined}>
            <DateField value={form.licenseExpiry} onChange={set("licenseExpiry")} />
          </Field>
        </FormGrid>
        <Field label={t("transport.driver.notes")} optional error={m.fieldErrors.notes}>
          <Input value={form.notes} onChange={set("notes")} maxLength={500} />
        </Field>
      </form>
    </Modal>
  );
}

// ── Routes + stops ───────────────────────────────

function RoutesTab() {
  const { t } = useI18n();
  const routes = useApi<Rec[]>(E.transport.routes, { limit: 200 });
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const { remove, dialog } = useRemove();
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("transport.route.add")}
        </Button>
      </div>
      <DataTable
        rows={routes.data}
        loading={routes.loading}
        error={routes.error}
        onRetry={() => void routes.reload()}
        rowKey={(r) => str(r.id)}
        onRowClick={(r) => setEdit(r)}
        empty={
          <EmptyState
            area="marigold"
            icon={<RouteIcon className="h-7 w-7" aria-hidden />}
            title={t("transport.route.none")}
            description={t("transport.route.noneHint")}
            action={
              <Button onClick={() => setEdit(null)}>
                <Plus /> {t("transport.route.add")}
              </Button>
            }
          />
        }
        columns={[
          { key: "name", header: t("transport.route.name"), primary: true, cell: (r) => <span className="font-medium">{str(r.name)}</span> },
          { key: "vehicle", header: t("transport.route.vehicle"), cell: (r) => str((r.vehicle as Rec | null)?.plateNumber) || <span className="text-muted-foreground">{t("transport.route.noVehicle")}</span> },
          { key: "stops", header: t("transport.route.stops"), cell: (r) => t("transport.route.stopCount", { n: asList(r.stops).length }) },
          { key: "students", header: t("transport.tabs.students"), cell: (r) => t("transport.route.students", { n: Number(r.students ?? 0) }) },
          { key: "fee", header: t("transport.route.fee"), mobileHidden: true, cell: (r) => str((r.fee as Rec | null)?.name) || "—" },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end">
                <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.transport.route(str(r.id)), t("transport.route.removeConfirm"), E.transport.routes, E.transport.assignments, E.transport.vehicles)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]}
      />
      {edit !== undefined && <RouteForm route={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </>
  );
}

interface StopDraft {
  key: string;
  id?: string;
  name: string;
  lat: string;
  lng: string;
  pickupTime: string;
  dropTime: string;
}

let stopSeq = 0;
const newStop = (): StopDraft => ({ key: `new-${++stopSeq}`, name: "", lat: "", lng: "", pickupTime: "", dropTime: "" });

/** Validate + shape the stop list for the API; null when a stop has no name or no place. */
export function stopsPayload(stops: StopDraft[]): Array<Record<string, unknown>> | null {
  const out: Array<Record<string, unknown>> = [];
  for (const s of stops) {
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!s.name.trim() || s.lat === "" || s.lng === "" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    out.push({ ...(s.id ? { id: s.id } : {}), name: s.name.trim(), lat, lng, pickupTime: s.pickupTime || null, dropTime: s.dropTime || null });
  }
  return out;
}

function RouteForm({ route, onClose }: { route: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const vehicles = useApi<Rec[]>(E.transport.vehicles, { limit: 200 });
  const fees = useApi<unknown>(E.fee.structures, { limit: 100 });
  const feeOptions = asList<Rec>(fees.data, "structures").filter((f) => f.feeType === "TRANSPORT").map((f) => ({ value: str(f.id), label: str(f.name) }));
  const [form, setForm] = useState({ name: str(route?.name), description: str(route?.description), vehicleId: str(route?.vehicleId), feeStructureId: str(route?.feeStructureId) });
  const [stops, setStops] = useState<StopDraft[]>(() =>
    asList<Rec>(route?.stops).map((s) => ({ key: str(s.id), id: str(s.id), name: str(s.name), lat: str(s.lat), lng: str(s.lng), pickupTime: str(s.pickupTime), dropTime: str(s.dropTime) }))
  );
  const [placing, setPlacing] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const setStop = (key: string, patch: Partial<StopDraft>) => setStops((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) =>
    setStops((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const m = useMutation(
    (payload: Array<Record<string, unknown>>) => {
      const body = { name: form.name, description: form.description || null, vehicleId: form.vehicleId || null, feeStructureId: form.feeStructureId || null, stops: payload };
      return route ? api.put(E.transport.route(str(route.id)), body) : api.post(E.transport.routes, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.transport.routes, E.transport.vehicles);
        onClose();
      },
    }
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const payload = stopsPayload(stops);
    if (!payload) return setLocalError(t("transport.route.needStop"));
    setLocalError(null);
    void m.run(payload);
  };
  const mapStops: MapStop[] = stops.flatMap((s, i) => (s.lat !== "" && s.lng !== "" && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)) ? [{ id: s.key, name: s.name || `#${i + 1}`, lat: Number(s.lat), lng: Number(s.lng), sequence: i + 1, highlight: s.key === placing }] : []));
  const placingStop = stops.find((s) => s.key === placing);

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={route ? t("transport.route.edit") : t("transport.route.add")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="route-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="route-form" onSubmit={submit} className="space-y-4">
        <FormError message={localError ?? m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("transport.route.name")} error={m.fieldErrors.name}>
            <Input required value={form.name} onChange={set("name")} maxLength={120} />
          </Field>
          <Field label={t("transport.route.vehicle")} optional error={m.fieldErrors.vehicleId}>
            <Select value={form.vehicleId} onChange={set("vehicleId")} options={(vehicles.data ?? []).map((v) => ({ value: str(v.id), label: `${str(v.plateNumber)}${v.name ? ` — ${str(v.name)}` : ""}` }))} placeholder={t("transport.route.noVehicle")} />
          </Field>
          <Field label={t("transport.route.fee")} optional hint={t("transport.route.feeHint")} error={m.fieldErrors.feeStructureId}>
            <Select value={form.feeStructureId} onChange={set("feeStructureId")} options={feeOptions} placeholder={t("transport.route.noFee")} />
          </Field>
        </FormGrid>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{t("transport.route.stops")}</h3>
                <p className="text-xs text-muted-foreground">{t("transport.route.stopsHint")}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const s = newStop();
                  setStops((list) => [...list, s]);
                  setPlacing(s.key);
                }}
              >
                <Plus /> {t("transport.route.addStop")}
              </Button>
            </div>
            <ol className="space-y-3">
              {stops.map((s, i) => (
                <li key={s.key} className={`space-y-2 rounded-xl border p-3 ${placing === s.key ? "border-primary ring-1 ring-primary" : ""}`}>
                  <div className="flex items-center gap-2">
                    <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ltr-nums", AREA.marigold.soft, AREA.marigold.text)}>{i + 1}</span>
                    <Input aria-label={t("transport.route.stopName")} placeholder={t("transport.route.stopName")} value={s.name} onChange={(e) => setStop(s.key, { name: e.target.value })} maxLength={120} />
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("transport.route.moveUp")} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("transport.route.moveDown")} disabled={i === stops.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("transport.route.removeStop")} onClick={() => setStops((list) => list.filter((x) => x.key !== s.key))}>
                      <Trash2 />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs font-medium text-muted-foreground">
                      {t("transport.route.pickup")}
                      <Input className="mt-1" aria-label={t("transport.route.pickup")} type="time" value={s.pickupTime} onChange={(e) => setStop(s.key, { pickupTime: e.target.value })} />
                    </label>
                    <label className="block text-xs font-medium text-muted-foreground">
                      {t("transport.route.drop")}
                      <Input className="mt-1" aria-label={t("transport.route.drop")} type="time" value={s.dropTime} onChange={(e) => setStop(s.key, { dropTime: e.target.value })} />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant={placing === s.key ? "default" : "soft"} onClick={() => setPlacing(placing === s.key ? null : s.key)}>
                      <MapPin /> {t("transport.route.placeOnMap")}
                    </Button>
                    {s.lat !== "" && s.lng !== "" ? (
                      <Badge tone="success">
                        <Check className="h-3 w-3" aria-hidden /> {t("transport.route.placed")}
                      </Badge>
                    ) : (
                      <Badge tone="warning">{t("transport.route.notPlaced")}</Badge>
                    )}
                  </div>
                  {/* Typing coordinates is for the few who have them; tapping the map is the normal way. */}
                  <details className="group">
                    <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90 rtl:-scale-x-100 rtl:group-open:rotate-90" aria-hidden /> {t("transport.route.coords")}
                    </summary>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Input aria-label={t("transport.route.lat")} placeholder={t("transport.route.lat")} dir="ltr" inputMode="decimal" value={s.lat} onChange={(e) => setStop(s.key, { lat: e.target.value })} />
                      <Input aria-label={t("transport.route.lng")} placeholder={t("transport.route.lng")} dir="ltr" inputMode="decimal" value={s.lng} onChange={(e) => setStop(s.key, { lng: e.target.value })} />
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          </div>
          <div className="space-y-2">
            <p className="min-h-5 text-xs font-medium text-primary" aria-live="polite">
              {placingStop ? t("transport.route.placing", { name: placingStop.name || `#${stops.indexOf(placingStop) + 1}` }) : ""}
            </p>
            <LiveMap
              className="h-[380px]"
              label={t("transport.live.mapLabel")}
              stops={mapStops}
              onPick={placing ? (pos) => setStop(placing, { lat: String(pos.lat), lng: String(pos.lng) }) : undefined}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ── Students ↔ stops ─────────────────────────────

function StudentsTab() {
  const { t } = useI18n();
  const routes = useApi<Rec[]>(E.transport.routes, { limit: 200 });
  const [routeId, setRouteId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const list = useApi<Rec[]>(E.transport.assignments, { routeId: routeId || undefined, search: search || undefined, page, limit: 25 });
  const [add, setAdd] = useState(false);
  const { remove, dialog } = useRemove();
  const routeOptions = (routes.data ?? []).map((r) => ({ value: str(r.id), label: str(r.name) }));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap gap-3">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            className="w-full sm:w-64"
          />
          <div className="w-full sm:w-56">
            <Select
              aria-label={t("transport.assign.route")}
              value={routeId}
              onChange={(e) => {
                setRouteId(e.target.value);
                setPage(1);
              }}
              options={routeOptions}
              placeholder={t("transport.assign.allRoutes")}
            />
          </div>
        </div>
        <Button onClick={() => setAdd(true)}>
          <UserPlus /> {t("transport.assign.add")}
        </Button>
      </div>
      <DataTable
        rows={list.data}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        meta={list.meta}
        onPage={setPage}
        rowKey={(r) => str(r.id)}
        empty={
          search.trim() || routeId ? (
            <NoMatchState
              area="marigold"
              filterOnly={!search.trim()}
              onClear={() => {
                setSearch("");
                setRouteId("");
                setPage(1);
              }}
            />
          ) : (
          <EmptyState
            area="marigold"
            icon={<Users className="h-7 w-7" aria-hidden />}
            title={t("transport.assign.none")}
            description={t("transport.assign.noneHint")}
            action={
              <Button onClick={() => setAdd(true)}>
                <UserPlus /> {t("transport.assign.add")}
              </Button>
            }
          />
          )
        }
        columns={[
          {
            key: "student",
            header: t("common.student"),
            primary: true,
            cell: (r) => {
              const s = r.student as Rec;
              return (
                <div>
                  <span className="font-medium">{str(s?.name)}</span>
                  <span className="block text-xs text-muted-foreground ltr-nums">
                    {str(s?.uniqueId)} {s?.className ? `· ${shown.clsSec(str(s.className), s.sectionName ? str(s.sectionName) : "")}` : ""}
                  </span>
                </div>
              );
            },
          },
          { key: "route", header: t("transport.assign.route"), cell: (r) => str((r.route as Rec)?.name) },
          { key: "stop", header: t("transport.assign.stop"), cell: (r) => str((r.stop as Rec)?.name) },
          { key: "vehicle", header: t("transport.route.vehicle"), mobileHidden: true, cell: (r) => str((r.vehicle as Rec | null)?.plateNumber) || "—" },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.transport.assignment(str(r.id)), t("transport.assign.removeConfirm"), E.transport.assignments, E.transport.routes, E.transport.vehicles)}>
                <Trash2 />
              </Button>
            ),
          },
        ]}
      />
      {add && <AssignForm routes={routes.data ?? []} onClose={() => setAdd(false)} />}
      {dialog}
    </>
  );
}

function AssignForm({ routes, onClose }: { routes: Rec[]; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const students = useApi<unknown>(search.trim().length >= 2 ? E.schoolAdmin.students : null, { search: search.trim(), limit: 20, status: "active" });
  const [studentId, setStudentId] = useState("");
  const [routeId, setRouteId] = useState("");
  const [stopId, setStopId] = useState("");
  const stops = asList<Rec>(routes.find((r) => str(r.id) === routeId)?.stops);
  const m = useMutation(() => api.post(E.transport.assignments, { studentId, routeId, stopId }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.transport.assignments, E.transport.routes, E.transport.vehicles);
      onClose();
    },
  });
  const found = asList<Rec>(students.data, "students");
  const picked = found.find((x) => userIdOf(x) === studentId);
  const [pickedLabel, setPickedLabel] = useState("");
  const [missing, setMissing] = useState<"student" | "route" | "stop" | null>(null);
  const routeOptions = routes.map((r) => ({ value: str(r.id), label: str(r.name) }));
  const stopOptions = stops.map((x) => ({ value: str(x.id), label: `${str(x.sequence)}. ${str(x.name)}` }));
  const pickRoute = (id: string) => {
    setRouteId(id);
    setStopId("");
    setMissing(null);
  };
  const stepNo = (n: number, ok: boolean) => (
    <span aria-hidden className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ltr-nums", ok ? "bg-success/15 text-[hsl(var(--success-ink))]" : cn(AREA.marigold.soft, AREA.marigold.text))}>
      {ok ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : n}
    </span>
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("transport.assign.title")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="assign-form" loading={m.pending}>
            {t("transport.assign.save")}
          </Button>
        </>
      }
    >
      <form
        id="assign-form"
        onSubmit={(e) => {
          e.preventDefault();
          // The button stays enabled: say what is still missing instead of a dead grey button.
          const gap = !studentId ? "student" : !routeId ? "route" : !stopId ? "stop" : null;
          setMissing(gap);
          if (!gap) void m.run();
        }}
        className="space-y-5"
      >
        <FormError message={missing ? t(`transport.assign.need.${missing}`) : m.error?.message} />
        <div className="flex gap-3">
          {stepNo(1, !!studentId)}
          <div className="min-w-0 flex-1 space-y-2">
            <Field label={t("common.student")} hint={studentId ? undefined : t("transport.assign.findStudent")} error={m.fieldErrors.studentId}>
              <SearchInput value={search} onChange={setSearch} />
            </Field>
            {studentId && (picked || pickedLabel) && (
              <p className="flex items-center gap-2 rounded-xl bg-success/[.08] px-3 py-2 text-sm font-medium">
                <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />
                <bdi className="min-w-0 truncate">{picked ? `${fullName(picked)} (${uniqueIdOf(picked)})` : pickedLabel}</bdi>
              </p>
            )}
            {found.length > 0 && (
              <ul role="listbox" aria-label={t("common.selectStudent")} className="max-h-56 divide-y overflow-y-auto rounded-xl border">
                {found.map((x) => {
                  const id = userIdOf(x);
                  const on = id === studentId;
                  return (
                    <li key={id} role="option" aria-selected={on}>
                      <button
                        type="button"
                        onClick={() => {
                          setStudentId(id);
                          setPickedLabel(`${fullName(x)} (${uniqueIdOf(x)})`);
                          setMissing(null);
                        }}
                        className={cn("flex min-h-[48px] w-full items-center gap-3 px-3 py-2 text-start text-sm transition-colors hover:bg-muted", on && "bg-primary/[.07] font-semibold")}
                      >
                        <span className="min-w-0 flex-1">
                          <bdi className="block truncate">{fullName(x)}</bdi>
                          <bdi className="block text-xs font-normal text-muted-foreground ltr-nums">{uniqueIdOf(x)}</bdi>
                        </span>
                        {on && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
        <div className="flex gap-3">
          {stepNo(2, !!routeId)}
          <div className="min-w-0 flex-1">
            <Field label={t("transport.assign.route")} error={m.fieldErrors.routeId}>
              {routeOptions.length > 0 && routeOptions.length <= 8 ? (
                <ChipGroup single label={t("transport.assign.route")} value={routeId ? [routeId] : []} onChange={(v) => pickRoute(v[0] ?? "")} options={routeOptions} />
              ) : (
                <Select value={routeId} onChange={(e) => pickRoute(e.target.value)} options={routeOptions} placeholder={t("transport.assign.selectRoute")} />
              )}
            </Field>
          </div>
        </div>
        <div className="flex gap-3">
          {stepNo(3, !!stopId)}
          <div className="min-w-0 flex-1">
            <Field label={t("transport.assign.stop")} hint={routeId ? undefined : t("transport.assign.stopAfterRoute")} error={m.fieldErrors.stopId}>
              {routeId && stopOptions.length > 0 && stopOptions.length <= 8 ? (
                <ChipGroup
                  single
                  label={t("transport.assign.stop")}
                  value={stopId ? [stopId] : []}
                  onChange={(v) => {
                    setStopId(v[0] ?? "");
                    setMissing(null);
                  }}
                  options={stopOptions}
                />
              ) : (
                <Select value={stopId} onChange={(e) => setStopId(e.target.value)} options={stopOptions} placeholder={t("transport.assign.selectStop")} disabled={!routeId} />
              )}
            </Field>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ── Trips ────────────────────────────────────────

function TripsTab() {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const trips = useApi<StaffTrip[]>(E.transport.trips, { page, limit: 20, status: status || undefined });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="mb-4 w-full sm:w-56">
        <Select
          aria-label={t("common.status")}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          options={["ACTIVE", "COMPLETED", "CANCELLED"].map((s) => ({ value: s, label: tx(`transport.trip.${s}`, s) }))}
          placeholder={t("common.all")}
        />
      </div>
      <DataTable
        rows={trips.data}
        loading={trips.loading}
        error={trips.error}
        onRetry={() => void trips.reload()}
        meta={trips.meta}
        onPage={setPage}
        rowKey={(r) => r.id}
        onRowClick={(r) => setOpen(r.id)}
        empty={
          status ? (
            <NoMatchState
              area="marigold"
              filterOnly
              onClear={() => {
                setStatus("");
                setPage(1);
              }}
            />
          ) : (
            <EmptyState area="marigold" icon={<RouteIcon className="h-7 w-7" aria-hidden />} title={t("transport.trip.none")} description={t("transport.live.noTripsHint")} />
          )
        }
        columns={[
          { key: "date", header: t("transport.trip.started"), primary: true, cell: (r) => fmt.dateTime(r.startedAt) },
          { key: "type", header: t("common.type"), cell: (r) => tx(`transport.trip.${r.type}`, r.type) },
          { key: "vehicle", header: t("transport.route.vehicle"), cell: (r) => r.vehicle.plateNumber },
          { key: "route", header: t("transport.assign.route"), mobileHidden: true, cell: (r) => r.route.name },
          { key: "driver", header: t("transport.vehicle.driver"), mobileHidden: true, cell: (r) => r.driver?.name ?? "—" },
          { key: "riders", header: t("transport.tabs.students"), mobileHidden: true, cell: (r) => `${r.counts.boarded + r.counts.dropped}/${r.counts.total}` },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={r.endedReason === ENDED_BY_OFFICE_ON_BOARD ? "danger" : tripTone(r.status)}>{tx(tripStatusKey(r), r.status)}</Badge> },
        ]}
      />
      {open && <TripDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function TripDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const trip = useApi<StaffTrip & { riders: Rec[]; stops: MapStop[]; track: Array<{ lat: number; lng: number }> }>(E.transport.trip(id));
  const d = trip.data;
  return (
    <Modal open size="xl" onOpenChange={(o) => !o && onClose()} title={t("transport.trip.detail")} description={d ? `${d.vehicle.plateNumber} · ${d.route.name} · ${tx(`transport.trip.${d.type}`, d.type)}` : undefined}>
      {!d ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{trip.error ? trip.error.message : t("common.loading")}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {t("transport.trip.started")}: {fmt.dateTime(d.startedAt)}
              {d.endedAt ? ` · ${t("transport.trip.ended")}: ${fmt.dateTime(d.endedAt)}` : ""}
              {d.endedReason ? ` · ${endedReasonKey(d.endedReason) ? tx(endedReasonKey(d.endedReason)!) : d.endedReason}` : ""}
            </p>
            <ul className="divide-y rounded-xl border">
              {d.riders.map((r) => (
                <li key={str(r.studentId)} className="flex items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{str(r.name)}</p>
                    <p className="truncate text-xs text-muted-foreground">{str((r.stop as Rec | null)?.name)}</p>
                  </div>
                  <Badge tone={d.status !== "ACTIVE" && r.status === "BOARDED" ? "danger" : riderTone(str(r.status))}>{d.status !== "ACTIVE" && r.status === "BOARDED" ? t("transport.rider.endedOnBoard") : tx(`transport.rider.${r.status}`, str(r.status))}</Badge>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <LiveMap className="h-80" label={t("transport.trip.track")} stops={d.stops} track={d.track} vehicles={d.last ? [{ id: d.vehicleId, label: d.vehicle.plateNumber, lat: d.last.lat, lng: d.last.lng }] : []} />
            {d.track.length === 0 && d.status !== "ACTIVE" && <p className="text-xs text-muted-foreground">{t("transport.trip.noTrack")}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ── Van attendance ───────────────────────────────

function ReportTab() {
  const { t } = useI18n();
  const fmt = useFormat();
  const routes = useApi<Rec[]>(E.transport.routes, { limit: 200 });
  const today = todayISODate();
  const [from, setFrom] = useState(() => new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(today);
  const [routeId, setRouteId] = useState("");
  const report = useApi<{ totals: Rec; students: Rec[] }>(E.transport.attendanceReport, { from, to, routeId: routeId || undefined });
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("common.from")}>
          <DateField value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t("common.to")}>
          <DateField value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t("transport.assign.route")}>
          <Select value={routeId} onChange={(e) => setRouteId(e.target.value)} options={(routes.data ?? []).map((r) => ({ value: str(r.id), label: str(r.name) }))} placeholder={t("transport.assign.allRoutes")} />
        </Field>
      </div>
      <StatGrid cols={4}>
        <StatCard area="marigold" icon={<RouteIcon />} label={t("transport.report.trips")} value={fmt.number(report.data?.totals.trips)} loading={report.initialLoading} />
        <StatCard label={t("transport.report.records")} value={fmt.number(report.data?.totals.records)} loading={report.initialLoading} />
        <StatCard tone="blue" label={t("transport.report.rode")} value={fmt.number(report.data?.totals.rode)} loading={report.initialLoading} />
        <StatCard tone="rose" label={t("transport.report.absent")} value={fmt.number(report.data?.totals.absent)} loading={report.initialLoading} />
      </StatGrid>
      <DataTable
        rows={report.data?.students}
        loading={report.loading}
        error={report.error}
        onRetry={() => void report.reload()}
        rowKey={(r) => str(r.studentId)}
        empty={<EmptyState title={t("transport.report.none")} />}
        columns={[
          {
            key: "student",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div>
                <span className="font-medium">{str(r.name)}</span>
                <span className="block text-xs text-muted-foreground ltr-nums">{str(r.uniqueId)}</span>
              </div>
            ),
          },
          { key: "trips", header: t("transport.report.trips"), cell: (r) => fmt.number(r.trips) },
          { key: "rode", header: t("transport.report.rode"), cell: (r) => fmt.number(r.rode) },
          { key: "absent", header: t("transport.report.absent"), cell: (r) => fmt.number(r.absent) },
          { key: "notMarked", header: t("transport.report.notMarked"), mobileHidden: true, cell: (r) => fmt.number(r.notMarked) },
        ]}
      />
    </div>
  );
}

"use client";

/**
 * Light "today" cards for the learner / teacher / family dashboards:
 *  - the next online class (premium: silently hidden when the plan has no online classes)
 *  - today's canteen order (parents)
 *  - the school van while a trip is running (parents / students)
 * Each card renders nothing when there is nothing to show or the feature is off — the
 * dashboard stays as light as before. Join links are never shown here: joining always goes
 * through the online-classes page, which asks the API for a fresh link (/join) each time.
 */
import Link from "next/link";
import { Bus, ChevronRight, UtensilsCrossed, Video } from "lucide-react";
import type { ReactNode } from "react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { useEntitlements } from "@/lib/hooks/billing";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { orderTone, pkDateKey } from "@/components/feature/canteen/CanteenFamily";

function TodayCard({ icon, title, href, linkLabel, children, testId }: { icon: ReactNode; title: string; href: string; linkLabel: string; children: ReactNode; testId: string }) {
  return (
    <Link href={href} data-testid={testId} aria-label={`${title} · ${linkLabel}`} className="surface group flex items-start gap-3 p-4 transition-colors hover:bg-muted/40">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        <div className="mt-0.5 text-sm">{children}</div>
      </div>
      <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
    </Link>
  );
}

export function NextLiveClassCard({ base }: { base: string }) {
  const { t } = useI18n();
  const f = useFormat();
  // Ask only once the plan is known to include online classes (no 402 request on free plans).
  const ent = useEntitlements();
  const q = useApi<Rec>(ent.has("ONLINE_CLASSES") ? E.liveClasses.list : null, { when: "upcoming", limit: 1 });
  const lc = asList<Rec>(q.data)[0];
  if (q.error || !lc) return null;
  const live = String(lc.status) === "LIVE";
  return (
    <TodayCard testId="dash-next-live" icon={<Video className="h-5 w-5" aria-hidden />} title={t("dash.nextLiveClass")} href={`${base}/live-classes`} linkLabel={t("dash.openLiveClasses")}>
      <p className="truncate font-semibold" dir="auto">{String(lc.title ?? "")}</p>
      <p className="text-xs text-muted-foreground">
        {live ? <Badge tone="danger">{t("dash.liveNow")}</Badge> : <span className="ltr-nums">{`${f.longDay(lc.startAt)} · ${f.time(lc.startAt)}`}</span>}
      </p>
    </TodayCard>
  );
}

export function CanteenTodayCard({ base }: { base: string }) {
  const { t, tx } = useI18n();
  const q = useApi<Rec>(E.canteen.orders, { date: pkDateKey(), limit: 10 });
  const orders = asList<Rec>(q.data).filter((o) => o.status !== "CANCELLED");
  if (q.error || orders.length === 0) return null;
  return (
    <TodayCard testId="dash-canteen-today" icon={<UtensilsCrossed className="h-5 w-5" aria-hidden />} title={t("dash.canteenToday")} href={`${base}/canteen`} linkLabel={t("dash.openCanteen")}>
      <ul className="space-y-1">
        {orders.slice(0, 3).map((o) => (
          <li key={String(o.id)} className="flex items-center justify-between gap-2">
            <span className="truncate">{String((o.student as Rec | undefined)?.name ?? o.orderNumber ?? "")}</span>
            <Badge tone={orderTone(String(o.status))}>{tx(`canteen.status.${o.status}`)}</Badge>
          </li>
        ))}
      </ul>
    </TodayCard>
  );
}

export function VanStatusCard({ base }: { base: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec[]>(E.transport.my);
  const onTrip = asList<Rec>(q.data).filter((r) => r.activeTrip && (r.activeTrip as Rec).status === "ACTIVE");
  if (q.error || onTrip.length === 0) return null;
  return (
    <TodayCard testId="dash-van" icon={<Bus className="h-5 w-5" aria-hidden />} title={t("dash.vanNow")} href={`${base}/transport`} linkLabel={t("dash.openVan")}>
      <ul className="space-y-1">
        {onTrip.slice(0, 3).map((r) => {
          const trip = r.activeTrip as Rec;
          const etaSec = pickNum(trip, "eta.etaSeconds");
          return (
            <li key={String(r.studentId)} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium">{String(r.studentName ?? "")}</span>
              <span className="text-xs text-muted-foreground">{tx(`transport.trip.${trip.type}`)}</span>
              {trip.riderStatus ? <Badge tone="info">{tx(`transport.rider.${trip.riderStatus}`)}</Badge> : null}
              {etaSec > 0 && <span className="text-xs text-muted-foreground ltr-nums">{t("transport.family.eta", { n: f.number(Math.max(1, Math.round(etaSec / 60))) })}</span>}
            </li>
          );
        })}
      </ul>
    </TodayCard>
  );
}

/** A row of the cards that have something to say (none → nothing rendered). */
export function TodayCards({ base, role, className }: { base: string; role: "STUDENT" | "TEACHER" | "PARENT"; className?: string }) {
  // As many columns as fit at a readable width: one card spans the row instead of sitting alone at a third of it.
  return (
    <div className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3 empty:hidden", className)} data-testid="dash-today">
      <NextLiveClassCard base={base} />
      {role === "PARENT" && <CanteenTodayCard base={base} />}
      {role !== "TEACHER" && <VanStatusCard base={base} />}
    </div>
  );
}

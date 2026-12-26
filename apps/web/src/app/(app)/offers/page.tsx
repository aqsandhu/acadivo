"use client";

import { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { ExternalLink, Gift } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";

/** Only plain web links are opened or shown (never javascript: or data: URLs). */
const safeUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u);

/** The only place ads appear: users reach it from an offer notification or the menu. */
function OffersInner() {
  const { t } = useI18n();
  const f = useFormat();
  const highlight = useSearchParams()?.get("ad");
  const q = useApi<unknown>(E.ads.feed, { limit: 30 });
  const ads = asList<Rec>(q.data, "ads", "advertisements");
  const seen = useRef(new Set<string>());

  useEffect(() => {
    for (const ad of ads) {
      const id = String(ad.id);
      if (seen.current.has(id)) continue;
      seen.current.add(id);
      void api.post(E.ads.impression(id), { source: highlight === id ? "NOTIFICATION" : "FEED" }).catch(() => undefined);
    }
    if (highlight) document.getElementById(`ad-${highlight}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [ads, highlight]);

  const open = (ad: Rec) => {
    void api.post(E.ads.click(String(ad.id)), { source: highlight === ad.id ? "NOTIFICATION" : "FEED" }).catch(() => undefined);
    if (safeUrl(ad.linkUrl)) window.open(String(ad.linkUrl), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="page-container max-w-5xl">
      <PageHeader icon={<Gift />} title={t("comms.offers.title")} description={t("comms.offers.subtitle")} />
      {q.initialLoading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="surface overflow-hidden" aria-hidden>
              <Skeleton className="aspect-[16/9] w-full rounded-none" />
              <div className="space-y-3 p-5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : ads.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<Gift className="h-7 w-7" />} title={t("comms.offers.empty")} description={t("comms.offers.emptyBody")} />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {ads.map((ad) => (
            <article id={`ad-${ad.id}`} data-ad-slot="offers" key={String(ad.id)} className={cn("surface group flex flex-col overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:shadow-lift", highlight === ad.id && "ring-2 ring-primary ring-offset-2 ring-offset-background")}>
              {ad.mediaType === "VIDEO" && safeUrl(ad.videoUrl) ? (
                <video src={String(ad.videoUrl)} controls preload="none" poster={safeUrl(ad.imageUrl) ? ad.imageUrl : undefined} className="aspect-video w-full bg-black" />
              ) : safeUrl(ad.imageUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={String(ad.imageUrl)} alt="" loading="lazy" className="aspect-[16/9] w-full bg-muted object-cover" />
              ) : (
                // No picture: a quiet rose band with the gift, so every card has the same shape.
                <div className="flex aspect-[16/6] w-full items-center justify-center bg-gradient-to-br from-area-rose/[.16] via-area-rose/[.07] to-area-marigold/[.12]" aria-hidden>
                  <AreaIcon area="rose" solid size={52}>
                    <Gift />
                  </AreaIcon>
                </div>
              )}
              <div className="flex flex-1 flex-col p-5">
                <div className="mb-2 flex items-center gap-2">
                  <Badge tone="warning">{t("comms.offers.sponsored")}</Badge>
                  {ad.advertiserName && <span className="text-xs text-muted-foreground">{String(ad.advertiserName)}</span>}
                </div>
                <h2 className="text-lg font-semibold leading-snug">{String(ad.title)}</h2>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{String(ad.description ?? "")}</p>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
                  <span className="text-xs text-muted-foreground">{t("comms.offers.validUntil", { date: f.date(ad.endDate) })}</span>
                  {safeUrl(ad.linkUrl) && (
                    <Button onClick={() => open(ad)}>
                      {String(ad.ctaLabel ?? "") || t("comms.offers.learnMore")} <ExternalLink className="rtl:-scale-x-100" />
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export default function OffersPage() {
  return (
    <Suspense>
      <OffersInner />
    </Suspense>
  );
}

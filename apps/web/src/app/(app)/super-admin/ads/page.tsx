"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, BarChart3, BellRing, CalendarDays, ExternalLink, Eye, Gift, Megaphone, MousePointerClick, Pause, Pencil, Play, Plus, Send, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_MAJOR_CITIES, PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { cn, dateInputToISO, isoToDateInput, todayISODate, isHttpUrl } from "@/lib/utils";
import { AreaChart, BarChart } from "@/components/charts/charts";
import { MenuItem, MenuSeparator, RowMenu } from "@/components/feature/school/RowMenu";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { FilePicker, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { MoreOptions } from "../_parts";
import { DateField } from "@/components/ui/date-field";

const ROLES = ["STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"] as const;
const TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY"] as const;
const STATUSES = ["ACTIVE", "DRAFT", "PAUSED", "EXPIRED", "ARCHIVED"] as const;
const DAY = 86_400_000;
const safeUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u);

/**
 * The ad exactly as the Offers page shows it (same shape, same words), so what is typed
 * can be judged before anyone gets a notification.
 */
function AdPreview({ ad, className }: { ad: { title: string; description: string; advertiserName?: string; imageUrl?: string | null; linkUrl?: string; ctaLabel?: string; endDate?: unknown; mediaType?: string }; className?: string }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <article className={cn("surface flex flex-col overflow-hidden", className)} data-testid="ad-preview">
      {ad.mediaType !== "TEXT" && safeUrl(ad.imageUrl) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={ad.imageUrl} alt="" className="aspect-[16/9] w-full bg-muted object-cover" />
      ) : (
        <div className="flex aspect-[16/6] w-full items-center justify-center bg-gradient-to-br from-area-rose/[.16] via-area-rose/[.07] to-area-marigold/[.12]" aria-hidden>
          <AreaIcon area="rose" solid size={52}>
            <Gift />
          </AreaIcon>
        </div>
      )}
      <div className="flex flex-1 flex-col p-5">
        <div className="mb-2 flex items-center gap-2">
          <Badge tone="warning">{t("comms.offers.sponsored")}</Badge>
          {ad.advertiserName && <span className="truncate text-xs text-muted-foreground">{ad.advertiserName}</span>}
        </div>
        <p className={cn("break-words text-lg font-semibold leading-snug", !ad.title.trim() && "text-muted-foreground/60")} dir="auto">
          {ad.title.trim() || t("platform.ads.previewTitlePh")}
        </p>
        <p className={cn("mt-1.5 whitespace-pre-line break-words text-sm leading-relaxed", ad.description.trim() ? "text-muted-foreground" : "text-muted-foreground/60")} dir="auto">
          {ad.description.trim() || t("platform.ads.previewBodyPh")}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
          <span className="text-xs text-muted-foreground">{t("comms.offers.validUntil", { date: f.date(ad.endDate) })}</span>
          {safeUrl(ad.linkUrl) && (
            <span className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-[18px] text-sm font-semibold text-primary-foreground shadow-tile" aria-hidden>
              {ad.ctaLabel?.trim() || t("comms.offers.learnMore")} <ExternalLink className="h-4 w-4 rtl:-scale-x-100" />
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

export default function AdsPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const [stats, setStats] = useState<Rec | null>(null);
  const q = useApi<unknown>(E.superAdmin.ads, { page, limit: 12, status: status || undefined });
  const ads = asList<Rec>(q.data, "advertisements", "ads");

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      invalidate(E.superAdmin.ads);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  /** "5 days left", "Starts 2 Jan", "Ended 3 Dec": the schedule in one glance. */
  const when = (ad: Rec): { text: string; tone: "muted" | "warn" } => {
    const start = new Date(String(ad.startDate)).getTime();
    const end = new Date(String(ad.endDate)).getTime();
    const now = Date.now();
    if (Number.isFinite(end) && end < now) return { text: t("platform.ads.ended", { date: f.date(ad.endDate) }), tone: "muted" };
    if (Number.isFinite(start) && start > now) return { text: t("platform.ads.startsOn", { date: f.date(ad.startDate) }), tone: "muted" };
    if (!Number.isFinite(end)) return { text: t("platform.ads.runs", { from: f.date(ad.startDate), to: f.date(ad.endDate) }), tone: "muted" };
    const left = Math.floor((end - now) / DAY);
    return left <= 0 ? { text: t("platform.ads.endsToday"), tone: "warn" } : { text: t("platform.ads.daysLeft", { n: left }), tone: left <= 3 ? "warn" : "muted" };
  };

  return (
    <div className="page-container">
      <PageHeader
        icon={<Megaphone />}
        title={t("platform.ads.title")}
        description={t("platform.ads.subtitle")}
        facts={q.meta && !status ? [t("platform.ads.factAds", { n: q.meta.total })] : undefined}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("platform.ads.newAd")}
          </Button>
        }
      />
      <ChipGroup
        single
        label={t("common.status")}
        className="mb-5 flex-nowrap overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap [&>button]:shrink-0"
        value={[status]}
        onChange={(v) => {
          setStatus(v[0] ?? "");
          setPage(1);
        }}
        options={[{ value: "", label: t("platform.ads.all") }, ...STATUSES.map((s) => ({ value: s as string, label: tx(`enums.adStatus.${s}`) }))]}
      />
      {q.initialLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-80" />
          ))}
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : ads.length === 0 ? (
        <div className="surface">
          {status ? (
            <EmptyState
              icon={<Megaphone className="h-7 w-7" />}
              title={t("platform.ads.noneInStatus")}
              action={
                <Button variant="outline" onClick={() => setStatus("")}>
                  {t("platform.ui.clearFilters")}
                </Button>
              }
            />
          ) : (
            <EmptyState icon={<Megaphone className="h-7 w-7" />} title={t("platform.ads.noAds")} description={t("platform.ads.emptyBody")} action={<Button onClick={() => setEdit(null)}>{t("platform.ads.newAd")}</Button>} />
          )}
        </div>
      ) : (
        <div className={cn("grid gap-4 transition-opacity sm:grid-cols-2 xl:grid-cols-3", q.loading && "opacity-60")}>
          {ads.map((ad) => {
            const id = String(ad.id);
            const roles = asList<string>(ad.targetRoles);
            const cities = asList<string>(ad.targetCities);
            const w = when(ad);
            // What the badge says follows the dates too: over = "Ended", not begun = "Not started yet", never "Running".
            const over = ad.status === "ACTIVE" && new Date(String(ad.endDate)).getTime() < Date.now();
            const waiting = ad.status === "ACTIVE" && !over && new Date(String(ad.startDate)).getTime() > Date.now();
            const shownStatus = over ? "EXPIRED" : String(ad.status);
            const live = ad.status === "ACTIVE" && !over && !waiting;
            const quiet = ad.status === "ARCHIVED" || shownStatus === "EXPIRED";
            return (
              <article key={id} className="surface flex flex-col overflow-hidden" data-testid="ad-card">
                <div className={cn("relative", quiet && "opacity-70 saturate-50")}>
                  {safeUrl(ad.imageUrl) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={String(ad.imageUrl)} alt="" loading="lazy" className="aspect-[16/8] w-full bg-muted object-cover" />
                  ) : (
                    <div className="flex aspect-[16/6] w-full items-center justify-center bg-gradient-to-br from-area-rose/[.16] via-area-rose/[.07] to-area-marigold/[.12]" aria-hidden>
                      <AreaIcon area="rose" solid size={48}>
                        <Gift />
                      </AreaIcon>
                    </div>
                  )}
                  <span className={cn("absolute start-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-card/95 px-2.5 py-1 text-xs font-semibold shadow-soft backdrop-blur-sm", live ? "text-[hsl(var(--success-ink))]" : ad.status === "PAUSED" ? "text-[hsl(var(--warning-ink))]" : "text-muted-foreground")}>
                    <span aria-hidden className={cn("h-2 w-2 rounded-full", live ? "bg-success" : ad.status === "PAUSED" ? "bg-warning" : "bg-muted-foreground/50")} />
                    {waiting ? t("platform.ads.notStarted") : tx(`enums.adStatus.${shownStatus}`)}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-4 sm:p-5">
                  <h3 className="font-display text-[17px] font-semibold leading-snug" dir="auto">{String(ad.title)}</h3>
                  {ad.advertiserName && <p className="mt-0.5 text-[13px] text-muted-foreground">{String(ad.advertiserName)}</p>}
                  <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>{t("platform.ads.runs", { from: f.date(ad.startDate), to: f.date(ad.endDate) })}</span>
                    {ad.status !== "ARCHIVED" && <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", w.tone === "warn" ? "bg-warning/15 text-[hsl(var(--warning-ink))]" : "bg-muted")}>{w.text}</span>}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[13px] text-muted-foreground">{t("platform.ads.seenBy")}:</span>
                    {roles.length === 0 ? <Badge tone="neutral">{t("platform.ads.everyone")}</Badge> : roles.map((r) => <Badge key={r} tone="neutral">{tx(`enums.role.${r}`)}</Badge>)}
                    {cities.slice(0, 3).map((c) => (
                      <Badge key={c} tone="info">
                        {c}
                      </Badge>
                    ))}
                    {cities.length > 3 && <Badge tone="info">+{cities.length - 3}</Badge>}
                  </div>
                  <button type="button" onClick={() => setStats(ad)} title={t("platform.ads.stats")} className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-muted/50 p-2.5 text-center text-xs transition hover:bg-area-rose/[.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span>
                      <span className="font-display block text-base font-semibold ltr-nums">{f.number(ad.impressionCount)}</span>
                      <span className="text-muted-foreground">{t("platform.ads.views")}</span>
                    </span>
                    <span>
                      <span className="font-display block text-base font-semibold ltr-nums">{f.number(ad.clickCount)}</span>
                      <span className="text-muted-foreground">{t("platform.ads.clicks")}</span>
                    </span>
                    <span>
                      <span className="font-display block text-base font-semibold ltr-nums">{f.percent(ad.ctr)}</span>
                      <span className="text-muted-foreground">{t("platform.ads.ctr")}</span>
                    </span>
                  </button>
                  <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
                    {(ad.status === "DRAFT" || ad.status === "PENDING") && (
                      <Button size="sm" onClick={() => void act(() => api.post(E.superAdmin.adPublish(id), { renotify: false }), t("platform.ads.published"))}>
                        <Send className="rtl:-scale-x-100" /> {t("platform.ads.publish")}
                      </Button>
                    )}
                    {ad.status === "ACTIVE" && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void act(() => api.patch(E.superAdmin.adStatus(id), { status: "PAUSED" }), t("common.savedOk"))}>
                          <Pause /> {t("platform.ads.pause")}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void act(() => api.post(E.superAdmin.adPublish(id), { renotify: true }), t("platform.ads.published"))}>
                          <BellRing /> {t("platform.ads.renotify")}
                        </Button>
                      </>
                    )}
                    {ad.status === "PAUSED" && (
                      <Button size="sm" onClick={() => void act(() => api.patch(E.superAdmin.adStatus(id), { status: "ACTIVE" }), t("common.savedOk"))}>
                        <Play className="rtl:-scale-x-100" /> {t("platform.ads.resume")}
                      </Button>
                    )}
                    {/* One worded button and a worded menu (it used to be four bare icons, Delete next to Archive). */}
                    <div className="ms-auto flex items-center gap-0.5">
                      <Button size="sm" variant="ghost" onClick={() => setEdit(ad)}>
                        <Pencil /> {t("common.edit")}
                      </Button>
                      <RowMenu label={`${t("common.more")} — ${String(ad.title)}`} words>
                        <MenuItem icon={<BarChart3 />} onSelect={() => setStats(ad)}>
                          {t("platform.ads.stats")}
                        </MenuItem>
                        {ad.status !== "ARCHIVED" && (
                          <MenuItem icon={<Archive />} onSelect={() => void act(() => api.patch(E.superAdmin.adStatus(id), { status: "ARCHIVED" }), t("common.savedOk"))}>
                            {t("platform.ads.archive")}
                          </MenuItem>
                        )}
                        <MenuSeparator />
                        <MenuItem
                          danger
                          icon={<Trash2 />}
                          onSelect={async () => {
                            if (await confirm({ title: t("common.confirmDelete"), body: String(ad.title), danger: true, confirmLabel: t("common.delete") })) void act(() => api.delete(E.superAdmin.ad(id)), t("common.deletedOk"));
                          }}
                        >
                          {t("common.delete")}
                        </MenuItem>
                      </RowMenu>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {q.meta && q.meta.totalPages > 1 && (
        <div className="mt-5 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t("common.previous")}
          </Button>
          <Button variant="outline" size="sm" disabled={page >= q.meta.totalPages} onClick={() => setPage(page + 1)}>
            {t("common.next")}
          </Button>
        </div>
      )}
      {edit !== undefined && <AdForm ad={edit} onClose={() => setEdit(undefined)} />}
      {stats && <AdStats ad={stats} onClose={() => setStats(null)} />}
      {dialog}
    </div>
  );
}

function AdForm({ ad, onClose }: { ad: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [form, setForm] = useState({
    title: String(ad?.title ?? ""),
    description: String(ad?.description ?? ""),
    advertiserName: String(ad?.advertiserName ?? ""),
    mediaType: String(ad?.mediaType ?? "IMAGE"),
    videoUrl: String(ad?.videoUrl ?? ""),
    linkUrl: String(ad?.linkUrl ?? ""),
    ctaLabel: String(ad?.ctaLabel ?? ""),
    startDate: isoToDateInput(ad?.startDate as string) || todayISODate(),
    // The API needs an end date: default to a 30-day run.
    endDate: isoToDateInput(ad?.endDate as string) || isoToDateInput(new Date(Date.now() + 30 * 86_400_000).toISOString()),
    priority: String(ad?.priority ?? "0"),
  });
  const [image, setImage] = useState<Attachment[]>(ad?.imageUrl ? [{ url: String(ad.imageUrl), name: "image" }] : []);
  const [roles, setRoles] = useState<string[]>(asList<string>(ad?.targetRoles));
  const [types, setTypes] = useState<string[]>(asList<string>(ad?.targetSchoolTypes));
  const [provinces, setProvinces] = useState<string[]>(asList<string>(ad?.targetProvinces));
  const [cities, setCities] = useState<string[]>(asList<string>(ad?.targetCities));
  const [extraCity, setExtraCity] = useState("");
  const [reach, setReach] = useState<number | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const targeting = { targetRoles: roles, targetSchoolTypes: types, targetProvinces: provinces, targetCities: cities };

  useEffect(() => {
    const h = setTimeout(() => {
      void api
        .post<Rec>(E.superAdmin.adAudiencePreview, targeting)
        .then(({ data }) => setReach(pickNum(data, "recipients", "users", "count")))
        .catch(() => setReach(null));
    }, 500);
    return () => clearTimeout(h);
  }, [roles, types, provinces, cities]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = () => ({
    title: form.title,
    description: form.description,
    advertiserName: form.advertiserName || null,
    mediaType: form.mediaType,
    imageUrl: image[0]?.url || null,
    videoUrl: form.videoUrl || null,
    linkUrl: form.linkUrl || null,
    ctaLabel: form.ctaLabel || null,
    startDate: dateInputToISO(form.startDate),
    endDate: form.endDate ? dateInputToISO(`${form.endDate}T23:59:59`) : undefined,
    priority: Number(form.priority || 0),
    ...targeting,
  });

  const save = useMutation(
    (publish: boolean) => (ad ? api.put(E.superAdmin.ad(String(ad.id)), body()) : api.post(E.superAdmin.ads, { ...body(), publish })),
    {
      onSuccess: () => {
        toast.success(t("platform.ads.saved"));
        invalidate(E.superAdmin.ads);
        onClose();
      },
    }
  );
  const fe = save.fieldErrors;
  const [needTitle, setNeedTitle] = useState(false);
  const days = form.startDate && form.endDate ? Math.round((new Date(form.endDate).getTime() - new Date(form.startDate).getTime()) / DAY) + 1 : 0;
  const endBeforeStart = Boolean(form.startDate && form.endDate) && days < 1;
  const runFor = (n: number) => setForm((p) => ({ ...p, endDate: isoToDateInput(new Date(new Date(p.startDate || todayISODate()).getTime() + (n - 1) * DAY + DAY / 2).toISOString()) }));
  const go = (publish: boolean) => {
    // Point at what is missing instead of sending a form that cannot be saved.
    if (!form.title.trim()) {
      setNeedTitle(true);
      document.getElementById("ad-title")?.focus();
      return;
    }
    if (endBeforeStart) return document.getElementById("ad-end")?.focus();
    void save.run(publish);
  };
  const SPANS: [number, TKey][] = [
    [7, "platform.ads.week1"],
    [14, "platform.ads.week2"],
    [30, "platform.ads.month1"],
    [90, "platform.ads.month3"],
  ];
  const heading = (n: number, label: string) => (
    <h3 className="mb-3 flex items-center gap-2.5 font-display text-[15px] font-semibold">
      <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-area-rose/[.14] text-xs font-semibold text-area-rose ltr-nums">
        {n}
      </span>
      {label}
    </h3>
  );
  const allCities = Array.from(new Set([...PK_MAJOR_CITIES, ...cities]));

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={ad ? t("platform.ads.editAd") : t("platform.ads.newAd")}
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {ad ? (
            <Button loading={save.pending} onClick={() => go(false)}>
              {t("common.saveChanges")}
            </Button>
          ) : (
            <>
              <Button variant="secondary" loading={save.pending} onClick={() => go(false)}>
                {t("platform.ads.saveDraft")}
              </Button>
              <Button loading={save.pending} onClick={() => go(true)}>
                <Send className="rtl:-scale-x-100" /> {t("platform.ads.publishNow")}
              </Button>
            </>
          )}
        </>
      }
    >
      <form className="grid grid-cols-1 gap-6 lg:grid-cols-5" onSubmit={(e: FormEvent) => e.preventDefault()} noValidate>
        <div className="space-y-7 lg:col-span-3">
          <FormError message={save.error?.message} />
          <section className="space-y-4">
            {heading(1, t("platform.ads.secWhat"))}
            <Field id="ad-title" label={t("common.title")} error={fe.title ?? (needTitle && !form.title.trim() ? t("platform.ads.needTitle") : undefined)}>
              <Input value={form.title} onChange={set("title")} maxLength={200} />
            </Field>
            <Field label={t("common.description")} error={fe.description}>
              <Textarea rows={3} value={form.description} onChange={set("description")} />
            </Field>
            <Field label={t("platform.ads.media")}>
              <Select value={form.mediaType} onChange={set("mediaType")} options={[{ value: "IMAGE", label: t("platform.ads.mediaImage") }, { value: "VIDEO", label: t("platform.ads.mediaVideo") }, { value: "TEXT", label: t("platform.ads.mediaText") }]} />
            </Field>
            {form.mediaType !== "TEXT" && (
              <Field label={t("platform.ads.image")} hint={t("platform.ads.imageHint")} error={fe.imageUrl} optional={form.mediaType === "VIDEO"}>
                <div>
                  <FilePicker value={image} onChange={setImage} max={1} accept="image/*" kind="image" />
                </div>
              </Field>
            )}
            {form.mediaType === "VIDEO" && (
              <Field label={t("platform.ads.videoUrl")} error={fe.videoUrl ?? (form.videoUrl && !isHttpUrl(form.videoUrl) ? t("common.httpUrlOnly") : undefined)}>
                <Input type="url" dir="ltr" value={form.videoUrl} onChange={set("videoUrl")} placeholder="https://" />
              </Field>
            )}
            <FormGrid>
              <Field label={t("platform.ads.linkUrl")} optional error={fe.linkUrl ?? (form.linkUrl && !isHttpUrl(form.linkUrl) ? t("common.httpUrlOnly") : undefined)}>
                <Input type="url" dir="ltr" value={form.linkUrl} onChange={set("linkUrl")} placeholder="https://" />
              </Field>
              <Field label={t("platform.ads.cta")} optional error={fe.ctaLabel}>
                <Input value={form.ctaLabel} onChange={set("ctaLabel")} placeholder={t("platform.ads.ctaPh")} maxLength={40} />
              </Field>
            </FormGrid>
          </section>

          <section className="space-y-4">
            {heading(2, t("platform.ads.secWho"))}
            <p className="-mt-1 text-sm text-muted-foreground">{t("platform.ads.targetingHint")}</p>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("platform.broadcast.roles")}</p>
              <ChipGroup label={t("platform.broadcast.roles")} value={roles} onChange={setRoles} options={ROLES.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("platform.broadcast.cities")}</p>
              <ChipGroup label={t("platform.broadcast.cities")} value={cities} onChange={setCities} options={allCities.map((c) => ({ value: c, label: c }))} />
              <div className="flex max-w-sm gap-2">
                <Input value={extraCity} onChange={(e) => setExtraCity(e.target.value)} placeholder={t("platform.ads.addCity")} className="h-10" aria-label={t("common.city")} />
                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  onClick={() => {
                    const c = extraCity.trim();
                    if (c && !cities.includes(c)) setCities([...cities, c]);
                    setExtraCity("");
                  }}
                >
                  <Plus /> {t("common.add")}
                </Button>
              </div>
            </div>
            <MoreOptions label={t("platform.ads.morePlaces")} count={types.length + provinces.length} defaultOpen={types.length + provinces.length > 0}>
              <div className="space-y-4 rounded-2xl bg-muted/40 p-4">
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t("platform.broadcast.types")}</p>
                  <ChipGroup label={t("platform.broadcast.types")} value={types} onChange={setTypes} options={TYPES.map((r) => ({ value: r, label: tx(`enums.tenantType.${r}`) }))} />
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t("platform.broadcast.provinces")}</p>
                  <ChipGroup label={t("platform.broadcast.provinces")} value={provinces} onChange={setProvinces} options={PK_PROVINCES.map((p) => ({ value: p as string, label: tx(provinceKey(p)) }))} />
                </div>
              </div>
            </MoreOptions>
          </section>

          <section className="space-y-4">
            {heading(3, t("platform.ads.secWhen"))}
            <FormGrid>
              <Field label={t("platform.ads.startDate")} error={fe.startDate}>
                <DateField value={form.startDate} onChange={set("startDate")} />
              </Field>
              <Field id="ad-end" label={t("platform.ads.endDate")} error={fe.endDate ?? (endBeforeStart ? t("platform.ads.endBeforeStart") : undefined)} hint={days >= 1 ? t("platform.ads.runsDays", { n: days }) : undefined}>
                <DateField value={form.endDate} min={form.startDate || undefined} onChange={set("endDate")} />
              </Field>
            </FormGrid>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{t("platform.ads.runFor")}:</span>
              {SPANS.map(([n, key]) => (
                <button key={n} type="button" aria-pressed={days === n} onClick={() => runFor(n)} className={cn("min-h-9 rounded-full border px-3.5 text-[13px] font-medium transition [@media(pointer:coarse)]:min-h-11", days === n ? "border-primary bg-primary/10 text-[hsl(var(--primary-ink))]" : "bg-card hover:border-primary/40")}>
                  {t(key)}
                </button>
              ))}
            </div>
            <MoreOptions label={t("platform.ads.moreDetails")} count={(form.advertiserName ? 1 : 0) + (Number(form.priority) > 0 ? 1 : 0)} keepMounted>
              <FormGrid className="rounded-2xl bg-muted/40 p-4">
                <Field label={t("platform.ads.advertiser")} optional>
                  <Input value={form.advertiserName} onChange={set("advertiserName")} />
                </Field>
                <Field label={t("platform.ads.priority")} hint={t("platform.ads.priorityHint")}>
                  <Input type="number" min={0} max={100} value={form.priority} onChange={set("priority")} />
                </Field>
              </FormGrid>
            </MoreOptions>
          </section>
        </div>

        <aside className="lg:col-span-2">
          <div className="space-y-3 lg:sticky lg:top-0">
            <div>
              <h3 className="font-display text-[15px] font-semibold">{t("platform.ads.previewTitle")}</h3>
              <p className="text-sm text-muted-foreground">{t("platform.ads.previewHint")}</p>
            </div>
            <div className="rounded-[26px] bg-gradient-to-br from-area-rose/[.10] via-muted/50 to-area-marigold/[.10] p-3">
              <AdPreview ad={{ title: form.title, description: form.description, advertiserName: form.advertiserName, imageUrl: image[0]?.url, linkUrl: form.linkUrl, ctaLabel: form.ctaLabel, endDate: form.endDate ? dateInputToISO(form.endDate) : undefined, mediaType: form.mediaType }} />
            </div>
            <div className={cn("flex items-center gap-2.5 rounded-2xl border bg-card px-3.5 py-3 text-sm font-medium", reach === null && "opacity-60")} aria-live="polite">
              <Users className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              {reach === null ? t("common.loading") : t("platform.ads.audiencePreview", { n: f.number(reach) })}
            </div>
          </div>
        </aside>
      </form>
    </Modal>
  );
}

function AdStats({ ad, onClose }: { ad: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.superAdmin.adStats(String(ad.id)));
  const d = q.data;
  const daily = asList<Rec>(d?.daily).map((r) => ({ label: r.day ? f.dayMonth(r.day) : "", value: pickNum(r, "VIEW", "views", "count") }));
  const byRole = asList<Rec>(d?.byRole).map((r) => ({ label: tx(`enums.role.${r.role}`), value: pickNum(r, "VIEW", "views", "count") }));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`${t("platform.ads.stats")} — ${String(ad.title)}`} size="xl">
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard area="rose" icon={<BellRing />} label={t("platform.ads.reach")} value={f.number(pickNum(d, "notifiedCount"))} />
            <StatCard area="sky" icon={<Eye />} label={t("platform.ads.views")} value={f.number(pickNum(d, "impressions"))} hint={t("platform.ads.uniqueViewers", { n: f.number(pickNum(d, "uniqueViewers")) })} />
            <StatCard area="violet" icon={<MousePointerClick />} label={t("platform.ads.clicks")} value={f.number(pickNum(d, "clicks"))} />
            <StatCard area="marigold" icon={<BarChart3 />} label={t("platform.ads.ctr")} value={f.percent(pickNum(d, "ctr"))} />
          </StatGrid>
          {daily.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t("platform.ads.viewsByDay")}</h3>
              <AreaChart data={daily} format={f.number} label={t("platform.ads.viewsByDay")} height={180} />
            </section>
          )}
          {byRole.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t("platform.ads.viewsByRole")}</h3>
              <BarChart data={byRole} format={f.number} label={t("platform.ads.viewsByRole")} height={180} />
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

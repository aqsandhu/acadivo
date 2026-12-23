"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, BarChart3, BellRing, Eye, Megaphone, MousePointerClick, Pause, Pencil, Play, Plus, Send, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_MAJOR_CITIES, PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { cn, dateInputToISO, isoToDateInput, todayISODate, isHttpUrl } from "@/lib/utils";
import { AreaChart, BarChart } from "@/components/charts/charts";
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

const ROLES = ["STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"] as const;
const TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY"] as const;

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

  return (
    <div className="page-container">
      <PageHeader
        icon={<Megaphone />}
        title={t("platform.ads.title")}
        description={t("platform.ads.subtitle")}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("platform.ads.newAd")}
          </Button>
        }
      />
      <div className="mb-4 w-56">
        <Select aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder={t("platform.schools.allStatuses")} options={["ACTIVE", "DRAFT", "PAUSED", "EXPIRED", "ARCHIVED"].map((s) => ({ value: s, label: tx(`enums.adStatus.${s}`) }))} className="h-10" />
      </div>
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
          <EmptyState icon={<Megaphone className="h-7 w-7" />} title={t("platform.ads.noAds")} action={<Button onClick={() => setEdit(null)}>{t("platform.ads.newAd")}</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {ads.map((ad) => {
            const id = String(ad.id);
            const roles = asList<string>(ad.targetRoles);
            const cities = asList<string>(ad.targetCities);
            return (
              <article key={id} className="surface flex flex-col overflow-hidden">
                <div className="relative aspect-[16/8] bg-muted">
                  {ad.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={String(ad.imageUrl)} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center bg-gradient-to-br from-primary/20 to-chart-2/20 p-4 text-center text-lg font-bold">{String(ad.title)}</div>
                  )}
                  <Badge tone={toneFor(String(ad.status))} className="absolute start-3 top-3 bg-card/95 shadow backdrop-blur-sm">
                    {tx(`enums.adStatus.${ad.status}`)}
                  </Badge>
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="font-semibold leading-snug">{String(ad.title)}</h3>
                  {ad.advertiserName && <p className="text-xs text-muted-foreground">{String(ad.advertiserName)}</p>}
                  <p className="mt-1 text-xs text-muted-foreground">{t("platform.ads.runs", { from: f.date(ad.startDate), to: f.date(ad.endDate) })}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {roles.length === 0 ? <Badge tone="neutral">{t("platform.ads.everyone")}</Badge> : roles.map((r) => <Badge key={r} tone="neutral">{tx(`enums.role.${r}`)}</Badge>)}
                    {cities.slice(0, 3).map((c) => (
                      <Badge key={c} tone="info">
                        {c}
                      </Badge>
                    ))}
                    {cities.length > 3 && <Badge tone="info">+{cities.length - 3}</Badge>}
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-2 text-center text-xs">
                    <div>
                      <p className="font-bold ltr-nums">{f.number(ad.impressionCount)}</p>
                      <p className="text-muted-foreground">{t("platform.ads.views")}</p>
                    </div>
                    <div>
                      <p className="font-bold ltr-nums">{f.number(ad.clickCount)}</p>
                      <p className="text-muted-foreground">{t("platform.ads.clicks")}</p>
                    </div>
                    <div>
                      <p className="font-bold ltr-nums">{f.percent(ad.ctr)}</p>
                      <p className="text-muted-foreground">{t("platform.ads.ctr")}</p>
                    </div>
                  </div>
                  <div className="mt-auto flex flex-wrap gap-1 pt-3">
                    {(ad.status === "DRAFT" || ad.status === "PENDING") && (
                      <Button size="sm" onClick={() => void act(() => api.post(E.superAdmin.adPublish(id), { renotify: false }), t("platform.ads.published"))}>
                        <Send className="rtl:rotate-180" /> {t("platform.ads.publish")}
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
                      <Button size="sm" variant="outline" onClick={() => void act(() => api.patch(E.superAdmin.adStatus(id), { status: "ACTIVE" }), t("common.savedOk"))}>
                        <Play /> {t("platform.ads.resume")}
                      </Button>
                    )}
                    <div className="ms-auto flex items-center gap-0.5">
                    <Button size="icon-sm" variant="ghost" aria-label={t("platform.ads.stats")} title={t("platform.ads.stats")} onClick={() => setStats(ad)}>
                      <BarChart3 />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} title={t("common.edit")} onClick={() => setEdit(ad)}>
                      <Pencil />
                    </Button>
                    {ad.status !== "ARCHIVED" && (
                      <Button size="icon-sm" variant="ghost" aria-label={t("platform.ads.archive")} title={t("platform.ads.archive")} onClick={() => void act(() => api.patch(E.superAdmin.adStatus(id), { status: "ARCHIVED" }), t("common.savedOk"))}>
                        <Archive />
                      </Button>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("common.delete")}
                      title={t("common.delete")}
                      onClick={async () => {
                        if (await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") })) void act(() => api.delete(E.superAdmin.ad(id)), t("common.deletedOk"));
                      }}
                    >
                      <Trash2 />
                    </Button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {q.meta && q.meta.totalPages > 1 && (
        <div className="mt-4 flex justify-center gap-2">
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
    endDate: form.endDate ? new Date(`${form.endDate}T23:59:59`).toISOString() : undefined,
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
            <Button loading={save.pending} onClick={() => void save.run(false)}>
              {t("common.saveChanges")}
            </Button>
          ) : (
            <>
              <Button variant="secondary" loading={save.pending} onClick={() => void save.run(false)}>
                {t("platform.ads.saveDraft")}
              </Button>
              <Button loading={save.pending} onClick={() => void save.run(true)}>
                <Send className="rtl:rotate-180" /> {t("platform.ads.publishNow")}
              </Button>
            </>
          )}
        </>
      }
    >
      <form className="grid grid-cols-1 gap-6 lg:grid-cols-2" onSubmit={(e: FormEvent) => e.preventDefault()} noValidate>
        <div className="space-y-4">
          <FormError message={save.error?.message} />
          <Field label={t("common.title")} error={fe.title}>
            <Input value={form.title} onChange={set("title")} maxLength={200} />
          </Field>
          <Field label={t("common.description")} error={fe.description}>
            <Textarea rows={4} value={form.description} onChange={set("description")} />
          </Field>
          <FormGrid>
            <Field label={t("platform.ads.advertiser")} optional>
              <Input value={form.advertiserName} onChange={set("advertiserName")} />
            </Field>
            <Field label={t("platform.ads.media")}>
              <Select value={form.mediaType} onChange={set("mediaType")} options={[{ value: "IMAGE", label: t("platform.ads.mediaImage") }, { value: "VIDEO", label: t("platform.ads.mediaVideo") }, { value: "TEXT", label: t("platform.ads.mediaText") }]} />
            </Field>
          </FormGrid>
          {form.mediaType !== "TEXT" && (
            <Field label={t("platform.ads.image")} hint={t("platform.ads.imageHint")} error={fe.imageUrl} optional={form.mediaType === "VIDEO"}>
              <div>
                <FilePicker value={image} onChange={setImage} max={1} accept="image/*" kind="image" />
              </div>
            </Field>
          )}
          {form.mediaType === "VIDEO" && (
            <Field label={t("platform.ads.videoUrl")} error={fe.videoUrl ?? (form.videoUrl && !isHttpUrl(form.videoUrl) ? t("common.httpUrlOnly") : undefined)}>
              <Input type="url" value={form.videoUrl} onChange={set("videoUrl")} placeholder="https://" />
            </Field>
          )}
          <FormGrid>
            <Field label={t("platform.ads.linkUrl")} optional error={fe.linkUrl ?? (form.linkUrl && !isHttpUrl(form.linkUrl) ? t("common.httpUrlOnly") : undefined)}>
              <Input type="url" value={form.linkUrl} onChange={set("linkUrl")} placeholder="https://" />
            </Field>
            <Field label={t("platform.ads.cta")} optional error={fe.ctaLabel}>
              <Input value={form.ctaLabel} onChange={set("ctaLabel")} placeholder={t("platform.ads.ctaPh")} maxLength={40} />
            </Field>
            <Field label={t("platform.ads.startDate")} error={fe.startDate}>
              <Input type="date" value={form.startDate} onChange={set("startDate")} />
            </Field>
            <Field label={t("platform.ads.endDate")} error={fe.endDate}>
              <Input type="date" value={form.endDate} onChange={set("endDate")} />
            </Field>
            <Field label={t("platform.ads.priority")}>
              <Input type="number" min={0} max={100} value={form.priority} onChange={set("priority")} />
            </Field>
          </FormGrid>
        </div>
        <div className="space-y-5 rounded-xl bg-muted/40 p-4">
          <div>
            <h3 className="font-semibold">{t("platform.ads.targeting")}</h3>
            <p className="text-sm text-muted-foreground">{t("platform.ads.targetingHint")}</p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("platform.broadcast.roles")}</p>
            <ChipGroup value={roles} onChange={setRoles} options={ROLES.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("platform.broadcast.types")}</p>
            <ChipGroup value={types} onChange={setTypes} options={TYPES.map((r) => ({ value: r, label: tx(`enums.tenantType.${r}`) }))} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("platform.broadcast.provinces")}</p>
            <ChipGroup value={provinces} onChange={setProvinces} options={PK_PROVINCES.map((p) => ({ value: p as string, label: tx(provinceKey(p)) }))} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("platform.broadcast.cities")}</p>
            <ChipGroup value={cities} onChange={setCities} options={allCities.map((c) => ({ value: c, label: c }))} />
            <div className="flex gap-2">
              <Input value={extraCity} onChange={(e) => setExtraCity(e.target.value)} placeholder="Okara" className="h-10" aria-label={t("common.city")} />
              <Button
                type="button"
                variant="outline"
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
          <div className={cn("flex items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm font-medium", reach === null && "opacity-60")}>
            <Users className="h-4 w-4 text-primary" aria-hidden />
            {reach === null ? t("common.loading") : t("platform.ads.audiencePreview", { n: f.number(reach) })}
          </div>
        </div>
      </form>
    </Modal>
  );
}

function AdStats({ ad, onClose }: { ad: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.superAdmin.adStats(String(ad.id)));
  const d = q.data;
  const daily = asList<Rec>(d?.daily).map((r) => ({ label: String(r.day ?? "").slice(5), value: pickNum(r, "VIEW", "views", "count") }));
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
            <StatCard icon={<BellRing />} label={t("platform.ads.reach")} value={f.number(pickNum(d, "notifiedCount"))} />
            <StatCard tone="blue" icon={<Eye />} label={t("platform.ads.views")} value={f.number(pickNum(d, "impressions"))} hint={t("platform.ads.uniqueViewers", { n: f.number(pickNum(d, "uniqueViewers")) })} />
            <StatCard tone="violet" icon={<MousePointerClick />} label={t("platform.ads.clicks")} value={f.number(pickNum(d, "clicks"))} />
            <StatCard tone="amber" icon={<BarChart3 />} label={t("platform.ads.ctr")} value={f.percent(pickNum(d, "ctr"))} />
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

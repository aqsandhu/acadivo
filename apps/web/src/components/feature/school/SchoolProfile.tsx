"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, ImagePlus, Trash2 } from "lucide-react";
import { api, ApiError, uploadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

interface Profile {
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  motto: string;
  logo: string | null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** School profile: logo, address, contact and motto (printed on receipts, result cards, report PDFs; logo in the app header). */
export function SchoolProfilePanel() {
  const { t } = useI18n();
  const toast = useToast();
  const { refreshUser } = useAuth();
  const q = useApi<Rec>(E.schoolAdmin.profile);
  const [p, setP] = useState<Profile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!q.data) return;
    const d = q.data;
    setP({ name: str(d.name), address: str(d.address), phone: str(d.phone), email: str(d.email), website: str(d.website), motto: str(d.motto), logo: str(d.logo) || null });
  }, [q.data]);

  const m = useMutation(
    () =>
      api.put(E.schoolAdmin.profile, {
        address: p!.address,
        phone: p!.phone,
        email: p!.email,
        website: p!.website.trim() || null,
        motto: p!.motto.trim() || null,
        logo: p!.logo,
      }),
    {
      onSuccess: () => {
        toast.success(t("school.settings.profileSaved"));
        invalidate(E.schoolAdmin.profile);
        void refreshUser();
      },
    }
  );

  const onPick = async (files: FileList | null) => {
    const f = files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!f || !p) return;
    setLogoError(null);
    if (!/^image\/(png|jpe?g)$/i.test(f.type)) return setLogoError(t("school.settings.logoNotPng"));
    if (f.size > 5 * 1024 * 1024) return setLogoError(t("school.settings.logoTooBig"));
    setUploading(true);
    try {
      const up = await uploadFile(f, "image", { purpose: "logo" });
      setP({ ...p, logo: up.url });
    } catch (e) {
      setLogoError(e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const set = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setP((x) => (x ? { ...x, [k]: e.target.value } : x));
  const fe = m.fieldErrors;

  return (
    <Panel
      title={
        <span className="flex items-center gap-3">
          <AreaIcon area="pine" size={36}>
            <Building2 />
          </AreaIcon>
          {t("school.settings.profileTitle")}
        </span>
      }
      description={t("school.settings.profileHint")}
    >
      {q.initialLoading || (!p && !q.error) ? (
        <Spinner />
      ) : q.error && !p ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : p ? (
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void m.run();
          }}
        >
          <FormError message={m.error && Object.keys(fe).length === 0 ? m.error.message : null} />
          {/* The letterhead as it prints at the top of a receipt or result card: changes as you type. */}
          <figure className="rounded-2xl border border-dashed bg-muted/40 p-3" data-testid="letterhead-preview">
            <figcaption className="mb-2 text-xs font-medium text-muted-foreground">{t("school.settings.preview")}</figcaption>
            <div className="flex items-center gap-3 rounded-xl border bg-white p-3 text-[hsl(170_32%_11%)] shadow-soft dark:shadow-none">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-white">
                {p.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.logo} alt="" className="h-full w-full object-contain p-0.5" referrerPolicy="no-referrer" />
                ) : (
                  <Building2 className="h-6 w-6 opacity-40" aria-hidden />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-display text-base font-semibold leading-tight [overflow-wrap:anywhere]">{p.name}</p>
                {p.motto.trim() && <p className="text-xs italic opacity-70" dir="auto">{p.motto}</p>}
                <p className="mt-0.5 text-xs opacity-70 [overflow-wrap:anywhere]" dir="auto">
                  {[p.address.trim(), p.phone.trim(), p.email.trim()].filter(Boolean).join(" · ")}
                </p>
              </div>
            </div>
          </figure>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border bg-white">
              {p.logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.logo} alt={t("school.settings.logo")} className="h-full w-full object-contain p-1" referrerPolicy="no-referrer" />
              ) : (
                <span className="px-1 text-center text-[11px] text-muted-foreground">{t("school.settings.noLogo")}</span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-medium">{t("school.settings.logo")}</p>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} onChange={(e) => void onPick(e.target.files)} aria-label={t("school.settings.uploadLogo")} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" loading={uploading} onClick={() => fileRef.current?.click()}>
                  {!uploading && <ImagePlus aria-hidden />}
                  {uploading ? t("common.uploading") : p.logo ? t("school.settings.changeLogo") : t("school.settings.uploadLogo")}
                </Button>
                {p.logo && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setP({ ...p, logo: null })}>
                    <Trash2 aria-hidden /> {t("school.settings.removeLogo")}
                  </Button>
                )}
              </div>
              <p className={logoError || fe.logo ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"} role={logoError || fe.logo ? "alert" : undefined}>
                {logoError ?? fe.logo ?? t("school.settings.logoHint")}
              </p>
            </div>
          </div>
          <FormGrid>
            <Field label={t("school.settings.schoolName")} hint={t("school.settings.schoolNameHint")}>
              <Input value={p.name} readOnly disabled />
            </Field>
            <Field label={t("school.settings.motto")} optional error={fe.motto}>
              <Input value={p.motto} onChange={set("motto")} maxLength={120} placeholder={t("school.settings.mottoPlaceholder")} dir="auto" />
            </Field>
            <Field label={t("school.settings.address")} error={fe.address} className="sm:col-span-2">
              <Textarea value={p.address} onChange={set("address")} rows={2} maxLength={300} dir="auto" />
            </Field>
            <Field label={t("school.settings.phone")} error={fe.phone}>
              <Input value={p.phone} onChange={set("phone")} type="tel" inputMode="tel" className="ltr-nums" dir="ltr" />
            </Field>
            <Field label={t("school.settings.email")} error={fe.email}>
              <Input value={p.email} onChange={set("email")} type="email" inputMode="email" dir="ltr" />
            </Field>
            <Field label={t("school.settings.website")} optional error={fe.website}>
              <Input value={p.website} onChange={set("website")} type="url" inputMode="url" placeholder="https://" dir="ltr" />
            </Field>
          </FormGrid>
          <div className="flex justify-end">
            <Button type="submit" loading={m.pending} disabled={uploading}>
              {t("school.settings.saveProfile")}
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}

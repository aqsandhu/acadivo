"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Globe2, Radio, RotateCw, Send, UserRoundCheck, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { cn } from "@/lib/utils";
import { SchoolPicker } from "@/components/feature/SchoolPicker";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { ChoiceCard, MoreOptions, SectionTitle, StepCard } from "../_parts";

const CHANNELS = ["IN_APP", "PUSH", "SMS", "EMAIL"] as const;
const ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "CASHIER", "ALUMNI"] as const;
const TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const CATEGORIES = ["GENERAL", "EXAM", "HOLIDAY", "EVENT"] as const;

export default function BroadcastPage() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [channels, setChannels] = useState<string[]>(["IN_APP", "PUSH"]);
  const [some, setSome] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [provinces, setProvinces] = useState<string[]>([]);
  const [cities, setCities] = useState("");
  const [schools, setSchools] = useState<string[]>([]);
  const [category, setCategory] = useState("GENERAL");
  const [notice, setNotice] = useState(false);
  const [preview, setPreview] = useState<Rec | null>(null);
  const [countFailed, setCountFailed] = useState(false);
  const [miss, setMiss] = useState<{ title?: boolean; body?: boolean; channels?: boolean }>({});
  const [done, setDone] = useState<number | null>(null);
  const history = useApi<unknown>(E.superAdmin.announcements, { limit: 10 });
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const filters = () =>
    some
      ? {
          tenantIds: schools,
          roles,
          types,
          provinces,
          cities: cities
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean),
        }
      : { tenantIds: [], roles: [], types: [], provinces: [], cities: [] };

  const check = useMutation(() => api.post<Rec>(E.superAdmin.announcementPreview, { filters: filters() }), {
    onSuccess: ({ data }) => {
      setPreview(data);
      setCountFailed(false);
    },
  });
  // The count follows the choice by itself: nobody has to remember to press "check".
  const filterKey = JSON.stringify(filters());
  useEffect(() => {
    setPreview(null);
    setCountFailed(false);
    let stale = false;
    const h = setTimeout(() => {
      void api
        .post<Rec>(E.superAdmin.announcementPreview, { filters: filters() })
        .then(({ data }) => !stale && setPreview(data))
        .catch(() => !stale && setCountFailed(true));
    }, 450);
    return () => {
      stale = true;
      clearTimeout(h);
    };
  }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useMutation(() => api.post<Rec>(E.superAdmin.announcements, { title, body, priority, category, channels, filters: filters(), postToNoticeboard: notice }), {
    onSuccess: ({ data }) => {
      const n = pickNum(data, "delivery.recipientCount", "broadcast.recipientCount", "recipients", "sent");
      toast.success(t("platform.broadcast.sent"), t("comms.compose.sentTo", { n }));
      setDone(n);
      setTitle("");
      setBody("");
      invalidate(E.superAdmin.announcements);
    },
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Point at what is missing instead of a dead button.
    const m = { title: !title.trim(), body: !body.trim(), channels: channels.length === 0 };
    setMiss(m);
    if (m.title) return titleRef.current?.focus();
    if (m.body) return bodyRef.current?.focus();
    if (m.channels) return document.getElementById("bc-channels")?.scrollIntoView({ block: "center", behavior: "smooth" });
    const p = preview ?? (await check.run())?.data;
    if (!p) return;
    // Nobody fits the choice: say so at the count instead of asking "Send to 0 users?".
    if (pickNum(p, "recipients") === 0) {
      toast.error(t("platform.broadcast.nobody"));
      document.querySelector('[data-testid="bc-audience"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const ok = await confirm({
      title: t("platform.broadcast.confirmSend", { users: f.number(pickNum(p, "recipients")) }),
      body: (
        <>
          <strong className="block font-semibold text-foreground">{title}</strong>
          {/* SMS and email reach people outside the app (and SMS costs money): name the ways before the last tap. */}
          <span className="block" data-testid="bc-confirm-channels">
            {t("platform.broadcast.confirmBy", { ways: channels.map((c) => t(`platform.broadcast.${c}` as "platform.broadcast.IN_APP")).join(locale === "ur" ? "، " : ", ") })}
          </span>
          {t("platform.broadcast.confirmBody")}
        </>
      ),
      confirmLabel: t("platform.broadcast.send"),
    });
    if (ok) void send.run();
  };
  const fe = send.fieldErrors;
  const people = preview ? pickNum(preview, "recipients") : null;
  const placeCount = provinces.length + schools.length + (cities.trim() ? 1 : 0);
  const sent = asList<Rec>(history.data, "broadcasts");

  return (
    <div className="page-container">
      <PageHeader icon={<Radio />} title={t("platform.broadcast.title")} description={t("platform.broadcast.subtitle")} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-5 lg:gap-6">
        <form id="bc-form" onSubmit={(e) => void submit(e)} className="space-y-5 lg:col-span-3" noValidate>
          <StepCard n={1} area="coral" title={t("platform.broadcast.stepWho")}>
            <div role="radiogroup" aria-label={t("platform.broadcast.stepWho")} className="grid gap-3 sm:grid-cols-2">
              <ChoiceCard className="h-full" checked={!some} onSelect={() => setSome(false)} testId="bc-all">
                <span className="flex items-center gap-3">
                  <Globe2 className="h-6 w-6 shrink-0 text-area-coral" aria-hidden />
                  <span>
                    <span className="block font-semibold">{t("platform.broadcast.allPeople")}</span>
                    <span className="block text-sm text-muted-foreground">{t("platform.broadcast.allPeopleHint")}</span>
                  </span>
                </span>
              </ChoiceCard>
              <ChoiceCard className="h-full" checked={some} onSelect={() => setSome(true)} testId="bc-some">
                <span className="flex items-center gap-3">
                  <UserRoundCheck className="h-6 w-6 shrink-0 text-area-coral" aria-hidden />
                  <span>
                    <span className="block font-semibold">{t("platform.broadcast.somePeople")}</span>
                    <span className="block text-sm text-muted-foreground">{t("platform.broadcast.somePeopleHint")}</span>
                  </span>
                </span>
              </ChoiceCard>
            </div>
            {some && (
              <div className="mt-5 space-y-5 animate-in fade-in slide-in-from-top-1 duration-200">
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t("platform.broadcast.roles")}</p>
                  <ChipGroup label={t("platform.broadcast.roles")} value={roles} onChange={setRoles} options={ROLES.map((r) => ({ value: r as string, label: tx(`enums.role.${r}`) }))} />
                  <p className="text-[13px] text-muted-foreground">{t("platform.broadcast.rolesHint")}</p>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t("platform.broadcast.types")}</p>
                  <ChipGroup label={t("platform.broadcast.types")} value={types} onChange={setTypes} options={TYPES.map((r) => ({ value: r as string, label: tx(`enums.tenantType.${r}`) }))} />
                </div>
                <MoreOptions label={t("platform.broadcast.byPlace")} count={placeCount} defaultOpen={placeCount > 0} testId="bc-place">
                  <div className="space-y-5 rounded-2xl bg-muted/40 p-4">
                    <div className="space-y-2">
                      <p className="text-sm font-medium">{t("platform.broadcast.provinces")}</p>
                      <ChipGroup label={t("platform.broadcast.provinces")} value={provinces} onChange={setProvinces} options={PK_PROVINCES.map((p) => ({ value: p as string, label: tx(provinceKey(p)) }))} />
                    </div>
                    <Field label={t("platform.broadcast.cities")} hint={t("platform.broadcast.citiesHint")} optional>
                      <Input value={cities} onChange={(e) => setCities(e.target.value)} placeholder="Lahore, Multan" />
                    </Field>
                    <div className="space-y-2">
                      <p className="text-sm font-medium">{t("platform.broadcast.schools")}</p>
                      <SchoolPicker value={schools} onChange={setSchools} />
                    </div>
                  </div>
                </MoreOptions>
              </div>
            )}
          </StepCard>

          <StepCard n={2} area="coral" title={t("platform.broadcast.stepMessage")}>
            <div className="space-y-4">
              <FormError message={send.error?.message} />
              <Field label={t("comms.compose.notifTitle")} error={fe.title ?? (miss.title && !title.trim() ? t("platform.broadcast.needTitle") : undefined)}>
                <Input ref={titleRef} value={title} onChange={(e) => { setTitle(e.target.value); setDone(null); }} maxLength={200} placeholder={t("comms.compose.notifTitlePh")} />
              </Field>
              <Field label={t("comms.compose.notifBody")} error={fe.body ?? (miss.body && !body.trim() ? t("platform.broadcast.needBody") : undefined)}>
                <Textarea ref={bodyRef} rows={5} value={body} onChange={(e) => { setBody(e.target.value); setDone(null); }} maxLength={5000} placeholder={t("comms.compose.notifBodyPh")} />
              </Field>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("comms.compose.priority")}</p>
                <ChipGroup single label={t("comms.compose.priority")} value={[priority]} onChange={(v) => setPriority(v[0] ?? "NORMAL")} options={PRIORITIES.map((p) => ({ value: p as string, label: tx(`enums.priority.${p}`) }))} />
              </div>
              <div className="space-y-2" id="bc-channels">
                <p className="text-sm font-medium">{t("platform.broadcast.channels")}</p>
                <ChipGroup label={t("platform.broadcast.channels")} value={channels} onChange={setChannels} options={CHANNELS.map((c) => ({ value: c as string, label: t(`platform.broadcast.${c}` as TKey) }))} />
                {(fe.channels || (miss.channels && channels.length === 0)) && (
                  <p role="alert" className="text-sm font-medium text-destructive">
                    {fe.channels ?? t("platform.broadcast.needChannel")}
                  </p>
                )}
              </div>
              <MoreOptions label={t("platform.broadcast.moreMessage")} count={(category !== "GENERAL" ? 1 : 0) + (notice ? 1 : 0)} testId="bc-more">
                <div className="space-y-4 rounded-2xl bg-muted/40 p-4">
                  <div className="space-y-2">
                    <p className="text-sm font-medium">{t("platform.broadcast.category")}</p>
                    <ChipGroup single label={t("platform.broadcast.category")} value={[category]} onChange={(v) => setCategory(v[0] ?? "GENERAL")} options={CATEGORIES.map((c) => ({ value: c as string, label: t(`platform.broadcast.cat${c}` as TKey) }))} />
                  </div>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                    <Checkbox checked={notice} onChange={(e) => setNotice(e.target.checked)} /> {t("platform.broadcast.postToNoticeboard")}
                  </label>
                </div>
              </MoreOptions>
            </div>
          </StepCard>
        </form>

        <div className="space-y-5 lg:sticky lg:top-20 lg:col-span-2">
          <StepCard n={3} area="coral" title={t("platform.broadcast.stepPreview")} hint={t("platform.broadcast.previewHint")}>
            {done !== null ? (
              <div className="flex flex-col items-center gap-2 py-4 text-center" role="status" data-testid="bc-done">
                <DrawnTick size={56} />
                <p className="font-display text-lg font-semibold">{t("comms.compose.sentTo", { n: f.number(done) })}</p>
                <p className="max-w-xs text-sm text-muted-foreground">{t("platform.broadcast.sentNext")}</p>
                <Button variant="outline" className="mt-2" onClick={() => { setDone(null); titleRef.current?.focus(); }}>
                  {t("platform.broadcast.writeAnother")}
                </Button>
              </div>
            ) : (
              <>
                {/* A phone notification, the way people will get it. */}
                <div className="rounded-[22px] bg-gradient-to-br from-area-coral/[.14] via-muted/60 to-area-marigold/[.12] p-3 sm:p-4" aria-label={t("platform.broadcast.previewHint")} data-testid="bc-preview">
                  <div className="rounded-2xl border bg-card/95 p-3.5 shadow-soft backdrop-blur dark:shadow-none">
                    <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <span aria-hidden className="font-display flex h-5 w-5 items-center justify-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">
                        A
                      </span>
                      <span className="font-medium">Acadivo</span>
                      <span aria-hidden>·</span>
                      <span>{t("platform.broadcast.now")}</span>
                      {priority !== "NORMAL" && (
                        <Badge tone={toneFor(priority)} className="ms-auto">
                          {tx(`enums.priority.${priority}`)}
                        </Badge>
                      )}
                    </div>
                    <p className={cn("break-words font-semibold leading-snug", !title.trim() && "text-muted-foreground/70")} dir="auto">
                      {title.trim() || t("platform.broadcast.previewTitlePh")}
                    </p>
                    <p className={cn("mt-1 line-clamp-4 whitespace-pre-line break-words text-sm leading-relaxed", body.trim() ? "text-foreground/80" : "text-muted-foreground/70")} dir="auto">
                      {body.trim() || t("platform.broadcast.previewBodyPh")}
                    </p>
                  </div>
                </div>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex items-start gap-3">
                    <dt className="flex w-24 shrink-0 items-center gap-1.5 text-muted-foreground">
                      <Users className="h-4 w-4" aria-hidden /> {t("platform.broadcast.goesTo")}
                    </dt>
                    <dd className="min-w-0 flex-1 font-medium" aria-live="polite" data-testid="bc-audience">
                      {people !== null ? (
                        people === 0 ? (
                          <span className="text-[hsl(var(--warning-ink))]">{t("platform.broadcast.nobody")}</span>
                        ) : (
                          t("platform.broadcast.audience", { users: f.number(people), schools: f.number(pickNum(preview, "schools")) })
                        )
                      ) : countFailed ? (
                        <button type="button" className="inline-flex items-center gap-1.5 text-start text-destructive underline-offset-2 hover:underline" onClick={() => void check.run().then((r) => !r && setCountFailed(true))}>
                          <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden /> {check.error?.message ?? t("platform.broadcast.countFailed")}
                        </button>
                      ) : (
                        <span className="text-muted-foreground">{t("platform.broadcast.counting")}</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex items-start gap-3">
                    <dt className="flex w-24 shrink-0 items-center gap-1.5 text-muted-foreground">
                      <Send className="h-4 w-4 rtl:-scale-x-100" aria-hidden /> {t("platform.broadcast.goesBy")}
                    </dt>
                    <dd className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                      {channels.length === 0 ? <span className="font-medium text-destructive">{t("platform.broadcast.needChannel")}</span> : channels.map((c) => <Badge key={c} tone="primary">{t(`platform.broadcast.${c}` as TKey)}</Badge>)}
                      {notice && <Badge tone="info">{t("nav.notices")}</Badge>}
                    </dd>
                  </div>
                </dl>
                <Button type="submit" form="bc-form" size="lg" className="mt-5 w-full" loading={send.pending}>
                  <Send className="rtl:-scale-x-100" /> {t("platform.broadcast.send")}
                </Button>
              </>
            )}
          </StepCard>
        </div>
      </div>

      <section className="mt-8" aria-labelledby="bc-history">
        <SectionTitle id="bc-history">{t("platform.broadcast.history")}</SectionTitle>
        <div className="surface overflow-hidden">
          {history.initialLoading ? (
            <div className="p-5">
              <ListSkeleton rows={3} />
            </div>
          ) : sent.length === 0 ? (
            <EmptyState compact className="py-8" illustration="plane" title={t("platform.broadcast.noHistory")} description={t("platform.broadcast.noHistoryBody")} />
          ) : (
            <ul className="divide-y">
              {sent.map((b) => (
                <li key={String(b.id)} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                  <span aria-hidden className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-area-coral/[.12] text-area-coral">
                    <Send className="h-4 w-4 rtl:-scale-x-100" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold" dir="auto">{String(b.title ?? "")}</p>
                      {b.priority && b.priority !== "NORMAL" && <Badge tone={toneFor(String(b.priority))}>{tx(`enums.priority.${b.priority}`)}</Badge>}
                    </div>
                    <p className="line-clamp-2 text-sm text-muted-foreground" dir="auto">{String(b.body ?? "")}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {f.dateTime(b.createdAt)} · {t("platform.broadcast.recipients")}: <span className="ltr-nums">{f.number(pickNum(b, "recipientCount", "recipients", "sentCount"))}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      {dialog}
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { Radio, Send, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { SchoolPicker } from "@/components/feature/SchoolPicker";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { EmptyState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

const CHANNELS = ["IN_APP", "PUSH", "SMS", "EMAIL"] as const;
const ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI"] as const;
const TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY"] as const;

export default function BroadcastPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [channels, setChannels] = useState<string[]>(["IN_APP", "PUSH"]);
  const [roles, setRoles] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [provinces, setProvinces] = useState<string[]>([]);
  const [cities, setCities] = useState("");
  const [schools, setSchools] = useState<string[]>([]);
  const [category, setCategory] = useState("GENERAL");
  const [notice, setNotice] = useState(false);
  const [preview, setPreview] = useState<Rec | null>(null);
  const history = useApi<unknown>(E.superAdmin.announcements, { limit: 10 });

  const filters = () => ({
    tenantIds: schools,
    roles,
    types,
    provinces,
    cities: cities
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
  });

  const check = useMutation(() => api.post<Rec>(E.superAdmin.announcementPreview, { filters: filters() }), { onSuccess: ({ data }) => setPreview(data) });
  const send = useMutation(() => api.post<Rec>(E.superAdmin.announcements, { title, body, priority, category, channels, filters: filters(), postToNoticeboard: notice }), {
    onSuccess: ({ data }) => {
      toast.success(t("platform.broadcast.sent"), t("comms.compose.sentTo", { n: pickNum(data, "delivery.recipientCount", "broadcast.recipientCount", "recipients", "sent") }));
      setTitle("");
      setBody("");
      setPreview(null);
      invalidate(E.superAdmin.announcements);
    },
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = preview ?? (await check.run())?.data;
    if (!p) return;
    const ok = await confirm({ title: t("platform.broadcast.confirmSend", { users: f.number(pickNum(p, "recipients")) }), body: title, confirmLabel: t("platform.broadcast.send") });
    if (ok) void send.run();
  };
  const fe = send.fieldErrors;

  return (
    <div className="page-container">
      <PageHeader icon={<Radio />} title={t("platform.broadcast.title")} description={t("platform.broadcast.subtitle")} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <form onSubmit={(e) => void submit(e)} className="space-y-6 lg:col-span-3" noValidate>
          <Panel title={t("comms.compose.step2")}>
            <div className="space-y-4">
              <FormError message={send.error?.message} />
              <Field label={t("comms.compose.notifTitle")} error={fe.title}>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
              </Field>
              <Field label={t("comms.compose.notifBody")} error={fe.body}>
                <Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />
              </Field>
              <FormGrid>
                <Field label={t("comms.compose.priority")}>
                  <Select value={priority} onChange={(e) => setPriority(e.target.value)} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: tx(`enums.priority.${p}`) }))} />
                </Field>
                <Field label={t("platform.broadcast.category")}>
                  <Select value={category} onChange={(e) => setCategory(e.target.value)} options={["GENERAL", "EXAM", "HOLIDAY", "EVENT"].map((c) => ({ value: c, label: t(`platform.broadcast.cat${c}` as TKey) }))} />
                </Field>
              </FormGrid>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.broadcast.channels")}</p>
                <ChipGroup value={channels} onChange={setChannels} options={CHANNELS.map((c) => ({ value: c, label: t(`platform.broadcast.${c}` as TKey) }))} />
                {fe.channels && <p className="text-xs text-destructive">{fe.channels}</p>}
              </div>
              <label className="flex items-center gap-3 text-sm font-medium">
                <Checkbox checked={notice} onChange={(e) => setNotice(e.target.checked)} /> {t("platform.broadcast.postToNoticeboard")}
              </label>
            </div>
          </Panel>
          <Panel title={t("platform.broadcast.filters")} description={t("platform.broadcast.filtersHint")}>
            <div className="space-y-5">
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.broadcast.roles")}</p>
                <ChipGroup value={roles} onChange={(v) => { setRoles(v); setPreview(null); }} options={ROLES.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.broadcast.types")}</p>
                <ChipGroup value={types} onChange={(v) => { setTypes(v); setPreview(null); }} options={TYPES.map((r) => ({ value: r, label: tx(`enums.tenantType.${r}`) }))} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.broadcast.provinces")}</p>
                <ChipGroup value={provinces} onChange={(v) => { setProvinces(v); setPreview(null); }} options={PK_PROVINCES.map((p) => ({ value: p as string, label: tx(provinceKey(p)) }))} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.broadcast.schools")}</p>
                <SchoolPicker value={schools} onChange={(v) => { setSchools(v); setPreview(null); }} />
              </div>
              <Field label={t("platform.broadcast.cities")} hint={t("platform.broadcast.citiesHint")} optional>
                <Input value={cities} onChange={(e) => { setCities(e.target.value); setPreview(null); }} placeholder="Lahore, Multan" />
              </Field>
            </div>
          </Panel>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="button" variant="outline" loading={check.pending} onClick={() => void check.run()}>
              <Users /> {t("platform.broadcast.preview")}
            </Button>
            {preview && (
              <span className="text-sm font-medium text-primary">
                {t("platform.broadcast.audience", { users: f.number(pickNum(preview, "recipients")), schools: f.number(pickNum(preview, "schools")) })}
              </span>
            )}
            <Button type="submit" size="lg" className="sm:ms-auto" loading={send.pending} disabled={!title.trim() || !body.trim() || channels.length === 0}>
              <Send className="rtl:rotate-180" /> {t("platform.broadcast.send")}
            </Button>
          </div>
          {check.error && <FormError message={check.error.message} />}
        </form>

        <Panel title={t("platform.broadcast.history")} className="h-fit lg:col-span-2">
          {history.initialLoading ? (
            <ListSkeleton rows={4} />
          ) : asList<Rec>(history.data).length === 0 ? (
            <EmptyState compact />
          ) : (
            <ul className="divide-y">
              {asList<Rec>(history.data, "broadcasts").map((b) => (
                <li key={String(b.id)} className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">{String(b.title ?? "")}</p>
                    {b.priority && b.priority !== "NORMAL" && <Badge tone={toneFor(String(b.priority))}>{tx(`enums.priority.${b.priority}`)}</Badge>}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{String(b.body ?? "")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {f.dateTime(b.createdAt)} · {t("platform.broadcast.recipients")}: <span className="ltr-nums">{f.number(pickNum(b, "recipientCount", "recipients", "sentCount"))}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {dialog}
    </div>
  );
}

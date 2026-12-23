"use client";
/**
 * Send a notification to individuals or groups (roles, optionally one
 * class/section). Used by principal, administration and teachers; the API
 * limits teachers to their own classes.
 */
import { useState, type FormEvent } from "react";
import { BellRing, Send, UserPlus, Users, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { billingPathFor, useEntitlements } from "@/lib/hooks/billing";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

type Mode = "group" | "individual";

export function ComposeNotification({ initial }: { initial?: { userIds?: Rec[]; title?: string; body?: string } }) {
  const { t, tx } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const isTeacher = user?.role === "TEACHER";
  const isPrincipal = user?.role === "PRINCIPAL";
  const groupRoles = isTeacher ? ["STUDENT", "PARENT"] : ["TEACHER", "STUDENT", "PARENT", ...(isPrincipal ? ["ADMIN"] : ["PRINCIPAL"])];
  const [smsChecked, setSms] = useState(false);
  // SMS is a premium feature: while the plan is unknown keep it available (the API still checks).
  const smsAllowed = useEntitlements().has("SMS") !== false;
  const sms = smsChecked && smsAllowed;
  const [mode, setMode] = useState<Mode>(initial?.userIds?.length ? "individual" : "group");
  const [roles, setRoles] = useState<string[]>(isTeacher ? ["STUDENT"] : []);
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [people, setPeople] = useState<Rec[]>(initial?.userIds ?? []);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [priority, setPriority] = useState("NORMAL");
  const [localErr, setLocalErr] = useState<string | null>(null);
  const { classOptions, sectionsOf } = useClasses();

  /** Each role's module takes its own audience shape; build the right one. */
  const request = () => {
    const base = { title: title.trim(), body: body.trim(), priority };
    const individual = mode === "individual";
    const userIds = people.map((p) => String(p.id));
    if (isTeacher) {
      const audience = roles.includes("STUDENT") && roles.includes("PARENT") ? "BOTH" : roles.includes("PARENT") ? "PARENTS" : "STUDENTS";
      return api.post<Rec>(E.teacher.notify, individual ? { ...base, userIds } : { ...base, audience, ...(classId ? { classId } : {}), ...(classId && sectionId ? { sectionId } : {}) });
    }
    if (isPrincipal) {
      return api.post<Rec>(E.principal.notifications, {
        ...base,
        channels: sms ? ["IN_APP", "PUSH", "SMS"] : ["IN_APP", "PUSH"],
        audience: individual
          ? { userIds }
          : { roles: roles.filter((r) => r !== "PRINCIPAL"), classIds: classId && !sectionId ? [classId] : [], sectionIds: sectionId ? [sectionId] : [] },
      });
    }
    const target = individual
      ? { type: "USERS", userIds }
      : classId
        ? { type: sectionId ? "SECTION" : "CLASS", classId, ...(sectionId ? { sectionId } : {}), include: roles.filter((r) => ["STUDENT", "PARENT", "TEACHER"].includes(r)) }
        : { type: "ROLE", roles };
    return api.post<Rec>(E.schoolAdmin.notifications, { ...base, sms, target });
  };

  const send = useMutation(request, {
    onSuccess: ({ data }) => {
      toast.success(t("common.sentOk"), t("comms.compose.sentTo", { n: pickNum(data, "recipients", "recipientCount", "broadcast.recipientCount", "sent", "count") }));
      setTitle("");
      setBody("");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalErr(null);
    if ((mode === "group" && roles.length === 0) || (mode === "individual" && people.length === 0)) return setLocalErr(t("comms.compose.noneSelected"));
    void send.run();
  };
  const fe = send.fieldErrors;

  return (
    <div className="page-container max-w-5xl">
      <PageHeader icon={<BellRing />} title={t("comms.compose.title")} description={t("comms.compose.subtitle")} />
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-5" noValidate>
        <Panel title={`1. ${t("comms.compose.step1")}`} className="lg:col-span-3">
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2" role="radiogroup">
              {(["group", "individual"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={cn("flex items-center gap-3 rounded-xl border p-4 text-start transition", mode === m ? "border-primary bg-primary/5 ring-2 ring-primary/25" : "hover:bg-muted/50")}
                >
                  {m === "group" ? <Users className="h-5 w-5 text-primary" /> : <UserPlus className="h-5 w-5 text-primary" />}
                  <span className="font-semibold">{m === "group" ? t("comms.compose.modeGroup") : t("comms.compose.modeIndividual")}</span>
                </button>
              ))}
            </div>
            {mode === "group" ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">{t("comms.compose.groupHint")}</p>
                <ChipGroup
                  value={roles}
                  onChange={setRoles}
                  options={groupRoles.map((r) => ({
                    value: r,
                    label: isTeacher ? (r === "STUDENT" ? t("comms.compose.myClassStudents") : t("comms.compose.myClassParents")) : tx(`enums.audience.${r === "ADMIN" ? "ADMIN" : r === "PRINCIPAL" ? "PRINCIPALS" : `${r}S`}`),
                  }))}
                />
                <FormGrid>
                  <Field label={t("comms.compose.onlyClass")} optional={!isTeacher} error={fe.classId}>
                    <Select
                      value={classId}
                      onChange={(e) => {
                        setClassId(e.target.value);
                        setSectionId("");
                      }}
                      options={classOptions}
                      placeholder={isTeacher ? t("common.all") : t("comms.compose.wholeSchool")}
                    />
                  </Field>
                  {classId && (
                    <Field label={t("common.section")} optional error={fe.sectionId}>
                      <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} options={sectionsOf(classId)} placeholder={t("comms.compose.allSections")} />
                    </Field>
                  )}
                </FormGrid>
              </div>
            ) : (
              <PeoplePicker value={people} onChange={setPeople} roles={groupRoles} />
            )}
          </div>
        </Panel>
        <div className="space-y-6 lg:col-span-2">
          <Panel title={`2. ${t("comms.compose.step2")}`}>
            <div className="space-y-4">
              <FormError message={localErr ?? (send.error && Object.keys(fe).length === 0 ? send.error.message : null)} />
              <Field label={t("comms.compose.notifTitle")} error={fe.title}>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={t("comms.compose.notifTitlePh")} />
              </Field>
              <Field label={t("comms.compose.notifBody")} error={fe.body ?? fe.roles ?? fe.userIds ?? fe.audience ?? fe["target.roles"] ?? fe["target.userIds"]}>
                <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder={t("comms.compose.notifBodyPh")} />
              </Field>
              <Field label={t("comms.compose.priority")}>
                <Select value={priority} onChange={(e) => setPriority(e.target.value)} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: tx(`enums.priority.${p}`) }))} />
              </Field>
              {!isTeacher && (
                <div>
                  <label className={cn("flex items-center gap-3 text-sm font-medium", !smsAllowed && "text-muted-foreground")}>
                    <Checkbox checked={sms} disabled={!smsAllowed} onChange={(e) => setSms(e.target.checked)} /> {t("comms.compose.alsoSms")}
                    {!smsAllowed && <Badge tone="warning">{t("ai.premium.needsPlan")}</Badge>}
                  </label>
                  {!smsAllowed && (
                    <p className="mt-1 text-xs text-muted-foreground" data-testid="sms-needs-plan">
                      {t("ai.premium.smsNeedsPlan")}{" "}
                      {billingPathFor(user?.role) && (
                        <Link href={billingPathFor(user?.role)!} className="font-medium text-primary hover:underline">
                          {t("ai.errors.seePlans")}
                        </Link>
                      )}
                    </p>
                  )}
                </div>
              )}
              <Button type="submit" size="lg" className="w-full" loading={send.pending} disabled={!title.trim() || !body.trim()}>
                <Send className="rtl:rotate-180" /> {t("comms.compose.sendNow")}
              </Button>
            </div>
          </Panel>
          {(title || body) && (
            <div className="surface p-4" aria-label={t("comms.compose.preview")}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("comms.compose.preview")}</p>
              <div className="flex gap-3 rounded-xl bg-muted/50 p-3">
                <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0">
                  <p className="font-semibold">{title || "…"}</p>
                  <p className="whitespace-pre-line text-sm text-muted-foreground">{body}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

function PeoplePicker({ value, onChange, roles }: { value: Rec[]; onChange: (v: Rec[]) => void; roles: string[] }) {
  const { t, tx } = useI18n();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState(roles[0] ?? "");
  const q = useApi<unknown>(E.communication.contacts, { search: search || undefined, role: role || undefined, limit: 30 });
  const list = asList<Rec>(q.data, "contacts", "users");
  const selected = new Set(value.map((v) => String(v.id)));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("comms.compose.individualHint")}</p>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <Badge key={String(p.id)} tone="primary" className="gap-1 py-1 ps-1">
              <Avatar name={fullName(p)} size={20} />
              {fullName(p)}
              <button type="button" aria-label={t("common.delete")} onClick={() => onChange(value.filter((x) => x.id !== p.id))}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={search} onChange={setSearch} placeholder={t("comms.chat.searchContacts")} className="sm:max-w-none" />
        <div className="sm:w-44">
          <Select aria-label={t("comms.profile.role")} value={role} onChange={(e) => setRole(e.target.value)} options={roles.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} className="h-10" />
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto rounded-xl border">
        {q.initialLoading ? (
          <div className="p-3">
            <ListSkeleton rows={4} />
          </div>
        ) : list.length === 0 ? (
          <EmptyState compact title={t("comms.chat.noContacts")} />
        ) : (
          <ul className="divide-y">
            {list.map((p) => {
              const on = selected.has(String(p.id));
              return (
                <li key={String(p.id)}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => onChange(on ? value.filter((x) => String(x.id) !== String(p.id)) : [...value, p])}
                    className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-muted/50", on && "bg-primary/5")}
                  >
                    <Avatar name={fullName(p)} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{fullName(p)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <span className="ltr-nums">{String(p.uniqueId ?? "")}</span>
                        {asList<Rec>(p.children).length > 0 && ` · ${t("comms.compose.parentOf", { names: asList<Rec>(p.children).map((c) => fullName(c)).join(", ") })}`}
                      </p>
                    </div>
                    <span className={cn("flex h-5 w-5 items-center justify-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                      {on ? "✓" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("comms.compose.selected", { n: value.length })}</p>
    </div>
  );
}

"use client";
/**
 * Send a notification to individuals or groups (roles, optionally one
 * class/section). Used by principal, administration and teachers; the API
 * limits teachers to their own classes.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BellRing, Check, Send, UserPlus, Users, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { billingPathFor, useEntitlements } from "@/lib/hooks/billing";
import Link from "next/link";
import { joinList } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";

type Mode = "group" | "individual";
const CLASS_CHIPS_MAX = 8;

/** One numbered step: "1 Who should receive it?" */
function Step({ n, title, children, className, id }: { n: number; title: string; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} aria-label={title} className={cn("surface scroll-mt-24 p-4 sm:p-6", className)}>
      <h2 className="mb-4 flex items-center gap-3 font-display text-[17px] font-semibold leading-tight">
        <span aria-hidden className="num-block flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-area-coral text-sm font-semibold text-white dark:text-background">
          {n}
        </span>
        <span>
          <span className="sr-only">{n}. </span>
          {title}
        </span>
      </h2>
      {children}
    </section>
  );
}

export function ComposeNotification({ initial }: { initial?: { userIds?: Rec[]; title?: string; body?: string } }) {
  const { t, tx } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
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
  /** What the last tap on Send found missing: shown at that field. */
  const [missing, setMissing] = useState<"who" | "title" | "body" | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const { classOptions, sectionsOf } = useClasses();
  // A new school: say that there is nobody to send to yet, instead of a form that reaches no one.
  const dash = useApi<Rec>(isTeacher ? null : isPrincipal ? E.principal.dashboard : E.schoolAdmin.dashboard);
  const nobodyYet = Boolean(dash.data) && pickNum(dash.data, "counts.teachers") + pickNum(dash.data, "counts.students") === 0;

  const principalAudience = () => ({ roles: roles.filter((r) => r !== "PRINCIPAL"), classIds: classId && !sectionId ? [classId] : [], sectionIds: sectionId ? [sectionId] : [] });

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
        audience: individual ? { userIds } : principalAudience(),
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
      const n = pickNum(data, "recipients", "recipientCount", "broadcast.recipientCount", "sent", "count");
      toast.success(t("common.sentOk"), t("comms.compose.sentTo", { n }));
      setSent(n);
      setTitle("");
      setBody("");
    },
  });

  // ── The audience in words, and (where the API can tell) how many people that is ──
  const roleLabel = (r: string) => (isTeacher ? (r === "STUDENT" ? t("comms.compose.myClassStudents") : t("comms.compose.myClassParents")) : r === "PRINCIPAL" ? tx("enums.role.PRINCIPAL") : tx(`enums.audience.${r === "ADMIN" ? "ADMIN" : `${r}S`}`));
  const chosen = mode === "group" ? roles.length > 0 : people.length > 0;
  const className = classOptions.find((c) => c.value === classId)?.label;
  const sectionName = sectionsOf(classId).find((x) => x.value === sectionId)?.label;
  const scope = classId ? `${className ?? ""}${sectionName ? ` – ${sectionName}` : ""}` : isTeacher ? t("classroom.send.scopeMine") : t("comms.compose.wholeSchool");
  const names = people.slice(0, 3).map((p) => fullName(p));
  const whoText = !chosen
    ? ""
    : mode === "individual"
      ? `${names.join(t("classroom.send.comma"))}${people.length > 3 ? t("classroom.send.andMore", { n: people.length - 3 }) : ""}`
      : `${joinList(groupRoles.filter((r) => roles.includes(r)).map(roleLabel), t("classroom.send.comma"), t("classroom.send.and"))} · ${scope}`;

  const previewKey = isPrincipal && mode === "group" && roles.length > 0 ? JSON.stringify(principalAudience()) : "";
  const [counted, setCounted] = useState<{ key: string; n: number } | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!previewKey) return;
    const mine = ++seq.current;
    const id = window.setTimeout(() => {
      api
        .post<Rec>(E.principal.notificationsPreview, { audience: JSON.parse(previewKey) })
        .then((r) => mine === seq.current && setCounted({ key: previewKey, n: pickNum(r.data, "recipients") }))
        .catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(id);
  }, [previewKey]);
  const count = mode === "individual" ? (people.length > 0 ? people.length : null) : counted && counted.key === previewKey ? counted.n : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // The button is never greyed out: a tap with something missing shows what, at its place.
    const miss = !chosen ? "who" : !title.trim() ? "title" : !body.trim() ? "body" : null;
    setMissing(miss);
    if (miss) {
      document.getElementById(miss === "who" ? "send-step-who" : "send-step-message")?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    // A whole group (or SMS) cannot be taken back: ask once, saying who gets it.
    if (mode === "group" || sms) {
      const ok = await confirm({
        title: t("classroom.send.confirmTitle"),
        body: (
          <>
            {t("classroom.send.confirmBody", { who: whoText })}
            {count != null ? ` ${t("classroom.send.confirmCount", { n: count })}` : ""}
            {sms ? ` ${t("classroom.send.confirmSms")}` : ""}
          </>
        ),
        confirmLabel: t("classroom.send.confirmYes"),
        cancelLabel: t("classroom.send.confirmNo"),
      });
      if (!ok) return;
    }
    void send.run();
  };
  const fe = send.fieldErrors;
  const whoErr = missing === "who" && !chosen ? t("comms.compose.noneSelected") : null;
  const classChips = classOptions.length > 0 && classOptions.length <= CLASS_CHIPS_MAX;
  const allLabel = isTeacher ? t("common.all") : t("comms.compose.wholeSchool");
  const typing = (fn: () => void) => {
    fn();
    if (sent != null) setSent(null);
  };

  return (
    <div className="page-container max-w-5xl">
      <PageHeader icon={<BellRing />} title={t("comms.compose.title")} description={t("comms.compose.subtitle")} />
      {nobodyYet && <NeedFirst compact className="surface mb-4" title={t("setup.sendNobodyTitle")} body={t("setup.sendNobody")} links={[{ to: "teachers", label: t("setup.goTeachers") }, { to: "students", label: t("setup.goStudents") }]} />}
      <form onSubmit={(e) => void submit(e)} className="grid items-start gap-4 sm:gap-5 lg:grid-cols-5" noValidate>
        <div className="space-y-4 sm:space-y-5 lg:col-span-3">
          <Step n={1} id="send-step-who" title={t("comms.compose.step1")}>
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("comms.compose.step1")}>
                {(["group", "individual"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={cn(
                      "flex min-h-14 items-center gap-3 rounded-[14px] border p-3.5 text-start transition duration-150 active:scale-[0.98]",
                      mode === m ? "border-primary bg-primary/[.06] ring-2 ring-primary/25" : "bg-card hover:border-primary/40 hover:bg-primary/[.04]"
                    )}
                  >
                    {m === "group" ? <Users className="h-5 w-5 shrink-0 text-primary" aria-hidden /> : <UserPlus className="h-5 w-5 shrink-0 text-primary" aria-hidden />}
                    <span className="font-semibold">{m === "group" ? t("comms.compose.modeGroup") : t("comms.compose.modeIndividual")}</span>
                  </button>
                ))}
              </div>
              <FormError message={whoErr} />
              {mode === "group" ? (
                <div className="space-y-5">
                  <div>
                    <p className="mb-2 text-sm text-muted-foreground">{t("comms.compose.groupHint")}</p>
                    <ChipGroup label={t("comms.compose.step1")} value={roles} onChange={setRoles} options={groupRoles.map((r) => ({ value: r, label: roleLabel(r) }))} />
                  </div>
                  {classChips ? (
                    <div>
                      <p className="mb-2 text-sm font-medium">{t("classroom.send.whichClass")}</p>
                      <ChipGroup
                        single
                        label={t("classroom.send.whichClass")}
                        value={[classId]}
                        onChange={(v) => {
                          setClassId(v[0] ?? "");
                          setSectionId("");
                        }}
                        options={[{ value: "", label: allLabel }, ...classOptions]}
                      />
                      {fe.classId && <FormError message={fe.classId} />}
                      {classId && sectionsOf(classId).length > 1 && (
                        <div className="mt-3">
                          <p className="mb-2 text-sm font-medium">{t("common.section")}</p>
                          <ChipGroup single label={t("common.section")} value={[sectionId]} onChange={(v) => setSectionId(v[0] ?? "")} options={[{ value: "", label: t("comms.compose.allSections") }, ...sectionsOf(classId)]} />
                          {fe.sectionId && <FormError message={fe.sectionId} />}
                        </div>
                      )}
                    </div>
                  ) : (
                    <FormGrid>
                      <Field label={t("comms.compose.onlyClass")} optional={!isTeacher} error={fe.classId}>
                        <Select
                          value={classId}
                          onChange={(e) => {
                            setClassId(e.target.value);
                            setSectionId("");
                          }}
                          options={classOptions}
                          placeholder={allLabel}
                        />
                      </Field>
                      {classId && (
                        <Field label={t("common.section")} optional error={fe.sectionId}>
                          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} options={sectionsOf(classId)} placeholder={t("comms.compose.allSections")} />
                        </Field>
                      )}
                    </FormGrid>
                  )}
                </div>
              ) : (
                <PeoplePicker value={people} onChange={setPeople} roles={groupRoles} />
              )}
            </div>
          </Step>
          <Step n={2} id="send-step-message" title={t("comms.compose.step2")}>
            <div className="space-y-4">
              <Field label={t("comms.compose.notifTitle")} error={fe.title ?? (missing === "title" && !title.trim() ? t("classroom.send.needTitle") : undefined)}>
                <Input value={title} onChange={(e) => typing(() => setTitle(e.target.value))} maxLength={200} placeholder={t("comms.compose.notifTitlePh")} />
              </Field>
              <Field
                label={t("comms.compose.notifBody")}
                error={fe.body ?? fe.roles ?? fe.userIds ?? fe.audience ?? fe["target.roles"] ?? fe["target.userIds"] ?? (missing === "body" && !body.trim() ? t("classroom.send.needBody") : undefined)}
              >
                <Textarea rows={5} value={body} onChange={(e) => typing(() => setBody(e.target.value))} maxLength={2000} placeholder={t("comms.compose.notifBodyPh")} />
              </Field>
              <div>
                <p className="mb-2 text-sm font-medium">{t("comms.compose.priority")}</p>
                <ChipGroup single label={t("comms.compose.priority")} value={[priority]} onChange={(v) => setPriority(v[0] ?? "NORMAL")} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: tx(`enums.priority.${p}`) }))} />
              </div>
              {!isTeacher && (
                <div>
                  <label className={cn("flex min-h-11 items-center gap-3 text-sm font-medium", !smsAllowed && "text-muted-foreground")}>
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
            </div>
          </Step>
        </div>
        <Step n={3} title={t("classroom.send.step3")} className="lg:sticky lg:top-24 lg:col-span-2">
          <div className="space-y-4">
            {sent != null && !title && !body ? (
              <div className="flex items-center gap-3 rounded-[14px] bg-success/10 p-3.5" role="status" data-testid="send-done">
                <DrawnTick size={44} />
                <div className="min-w-0">
                  <p className="font-display font-semibold">{t("comms.compose.sentTo", { n: sent })}</p>
                  <p className="text-sm text-muted-foreground">{t("classroom.send.sentNext")}</p>
                </div>
              </div>
            ) : null}
            <div className="rounded-[14px] border border-dashed p-3.5" data-testid="send-audience">
              <p className="text-xs font-semibold text-muted-foreground">{t("classroom.send.goesTo")}</p>
              {chosen ? (
                <>
                  <p className="mt-1 font-display text-[15px] font-semibold leading-snug" dir="auto">
                    {whoText}
                  </p>
                  {count != null && (
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-area-coral" data-testid="send-count">
                      <Users className="h-4 w-4" aria-hidden />
                      {t("classroom.send.people", { n: count })}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">{t("classroom.send.nobody")}</p>
              )}
            </div>
            <div aria-label={t("comms.compose.preview")}>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("classroom.send.previewHint")}</p>
              <div className="flex gap-3 rounded-[14px] bg-muted/60 p-3.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-area-coral text-white dark:text-background">
                  <BellRing className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className={cn("font-semibold leading-snug", !title && "text-muted-foreground")} dir="auto">
                    {title || t("comms.compose.notifTitle")}
                  </p>
                  <p className="whitespace-pre-line break-words text-sm text-muted-foreground" dir="auto">
                    {body || t("comms.compose.notifBody")}
                  </p>
                </div>
              </div>
            </div>
            <FormError message={send.error && Object.keys(fe).length === 0 ? send.error.message : null} />
            <Button type="submit" size="lg" className="w-full" loading={send.pending}>
              <Send className="rtl:-scale-x-100" /> {count != null ? t("classroom.send.sendToN", { n: count }) : t("comms.compose.sendNow")}
            </Button>
          </div>
        </Step>
      </form>
      {dialog}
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
              <button type="button" className="-me-1 flex h-7 w-7 items-center justify-center rounded-full hover:bg-primary/15" aria-label={`${t("common.delete")}: ${fullName(p)}`} onClick={() => onChange(value.filter((x) => x.id !== p.id))}>
                <X className="h-3.5 w-3.5" />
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
                    className={cn("flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-muted/50", on && "bg-primary/5")}
                  >
                    <Avatar name={fullName(p)} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{fullName(p)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <span className="ltr-nums">{String(p.uniqueId ?? "")}</span>
                        {asList<Rec>(p.children).length > 0 && ` · ${t("comms.compose.parentOf", { names: asList<Rec>(p.children).map((c) => fullName(c)).join(", ") })}`}
                      </p>
                    </div>
                    <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                      {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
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

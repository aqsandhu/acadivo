"use client";

import { useMemo, useState } from "react";
import { Download, Eye, KeyRound, LogIn, LogOut, Pencil, Plus, Power, ScrollText, ShieldAlert, ThumbsDown, ThumbsUp, Trash2, Upload, type LucideIcon } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { AREA, type Area } from "@/lib/areas";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { auditDeed, auditItemLabel, tidyAuditRows } from "@/lib/auditLabels";
import { cn, dateInputToISO } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Field, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { MoreOptions, rich, RolePill } from "../_parts";
import { DateField } from "@/components/ui/date-field";

const ACTIONS = ["CREATE", "UPDATE", "DELETE", "LOGIN", "LOGOUT", "EXPORT", "IMPORT", "APPROVE", "REJECT", "SUSPEND", "ACTIVATE"];
const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const SEV: Record<string, Tone> = { LOW: "neutral", MEDIUM: "info", HIGH: "warning", CRITICAL: "danger" };
/** The few things an owner looks for most, one tap each. */
const QUICK = ["", "LOGIN", "CREATE", "UPDATE", "DELETE"] as const;
const QUICK_LABEL: Record<string, TKey> = { "": "platform.audit.quickAll", LOGIN: "platform.audit.quickLogins", CREATE: "platform.audit.quickAdded", UPDATE: "platform.audit.quickChanged", DELETE: "platform.audit.quickDeleted" };
/** Icon and colour by what happened: adding is green, removing red, signing in quiet. */
const LOOK: Record<string, { icon: LucideIcon; area: Area }> = {
  CREATE: { icon: Plus, area: "leaf" },
  READ: { icon: Eye, area: "slate" },
  UPDATE: { icon: Pencil, area: "sky" },
  DELETE: { icon: Trash2, area: "coral" },
  LOGIN: { icon: LogIn, area: "slate" },
  LOGOUT: { icon: LogOut, area: "slate" },
  EXPORT: { icon: Download, area: "indigo" },
  IMPORT: { icon: Upload, area: "indigo" },
  APPROVE: { icon: ThumbsUp, area: "leaf" },
  REJECT: { icon: ThumbsDown, area: "coral" },
  SUSPEND: { icon: Power, area: "coral" },
  ACTIVATE: { icon: Power, area: "leaf" },
};
/** Named events that read better as their own sentence than as "changed X". */
const EVENT_SAY = new Set(["LOGIN_FAILED", "LOGIN_FAILURES", "LOGIN_FAILURES_REPEATED", "PASSWORD_RESET_BY_ADMIN", "PASSWORD_CHANGED", "USER_SEARCH", "ACCOUNT_UNLOCKED", "SESSION_REVOKED", "TENANT_GUARD_VIOLATION"]);
const EVENT_LOOK: Record<string, { icon: LucideIcon; area: Area }> = {
  LOGIN_FAILED: { icon: ShieldAlert, area: "marigold" },
  LOGIN_FAILURES: { icon: ShieldAlert, area: "coral" },
  LOGIN_FAILURES_REPEATED: { icon: ShieldAlert, area: "coral" },
  TENANT_GUARD_VIOLATION: { icon: ShieldAlert, area: "coral" },
  PASSWORD_RESET_BY_ADMIN: { icon: KeyRound, area: "sky" },
  PASSWORD_CHANGED: { icon: KeyRound, area: "sky" },
};

const dayKey = (v: unknown) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(String(v)));

export default function AuditPage() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const [action, setAction] = useState("");
  const [severity, setSeverity] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.superAdmin.auditLogs, {
    page,
    limit: 30,
    action: action || undefined,
    severity: severity || undefined,
    from: from ? dateInputToISO(from) : undefined,
    to: to ? dateInputToISO(`${to}T23:59:59`) : undefined,
  });
  const logs = useMemo(() => tidyAuditRows(asList<Rec>(q.data, "logs")), [q.data]);
  const days = useMemo(() => {
    const out: { key: string; rows: Rec[] }[] = [];
    for (const r of logs) {
      const k = dayKey(r.createdAt);
      const last = out[out.length - 1];
      if (last && last.key === k) last.rows.push(r);
      else out.push({ key: k, rows: [r] });
    }
    return out;
  }, [logs]);
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000));
  const reset = (fn: () => void) => () => {
    fn();
    setPage(1);
  };
  const extra = (severity ? 1 : 0) + (from ? 1 : 0) + (to ? 1 : 0) + (action && !QUICK.includes(action as (typeof QUICK)[number]) ? 1 : 0);
  const filtered = Boolean(action || severity || from || to);
  const clear = reset(() => {
    setAction("");
    setSeverity("");
    setFrom("");
    setTo("");
  });

  return (
    <div className="page-container [&>*]:max-w-[60rem]">
      <PageHeader icon={<ScrollText />} title={t("platform.audit.title")} description={t("platform.audit.subtitle")} facts={q.meta?.total ? [t("platform.audit.factEntries", { n: q.meta.total })] : undefined} />
      <div className="mb-5 space-y-3">
        <ChipGroup
          single
          label={t("platform.audit.action")}
          value={[QUICK.includes(action as (typeof QUICK)[number]) ? action : "__other"]}
          onChange={(v) => reset(() => setAction(v[0] ?? ""))()}
          options={QUICK.map((a) => ({ value: a as string, label: t(QUICK_LABEL[a]!) }))}
        />
        <div className="flex flex-wrap items-start gap-2">
          <MoreOptions label={t("platform.ui.moreFilters")} icon="filter" count={extra} className="min-w-0 flex-1" testId="audit-more-filters">
            <div className="surface space-y-4 p-4">
              <FormGrid cols={3}>
                <Field label={t("platform.audit.action")}>
                  <Select value={action} onChange={(e) => reset(() => setAction(e.target.value))()} placeholder={t("platform.audit.allActions")} options={ACTIONS.map((a) => ({ value: a, label: tx(`platform.audit.actions.${a}`, a) }))} />
                </Field>
                <Field label={t("platform.audit.from")}>
                  <DateField value={from} max={to || undefined} onChange={(e) => reset(() => setFrom(e.target.value))()} />
                </Field>
                <Field label={t("platform.audit.to")}>
                  <DateField value={to} min={from || undefined} onChange={(e) => reset(() => setTo(e.target.value))()} />
                </Field>
              </FormGrid>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("platform.audit.severity")}</p>
                <ChipGroup label={t("platform.audit.severity")} value={severity ? [severity] : []} onChange={(v) => reset(() => setSeverity(v.find((x) => x !== severity) ?? ""))()} options={SEVERITIES.map((s) => ({ value: s as string, label: tx(`platform.audit.severities.${s}`, s) }))} />
              </div>
            </div>
          </MoreOptions>
          {filtered && (
            <Button variant="ghost" size="sm" className="min-h-10" onClick={clear}>
              {t("platform.ui.clearFilters")}
            </Button>
          )}
        </div>
      </div>

      {q.initialLoading ? (
        <div className="surface p-5">
          <ListSkeleton rows={8} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : logs.length === 0 ? (
        <div className="surface">
          <EmptyState
            illustration="search"
            title={t("platform.audit.empty")}
            description={filtered ? t("platform.audit.emptyBody") : undefined}
            action={
              filtered ? (
                <Button variant="outline" onClick={clear}>
                  {t("platform.ui.clearFilters")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className={cn("surface overflow-hidden transition-opacity", q.loading && "opacity-60")} data-testid="audit-timeline">
          {days.map((d) => (
            <section key={d.key} aria-label={d.key}>
              <h2 className="sticky top-0 z-[1] border-b bg-muted/70 px-4 py-2 text-[13px] font-semibold text-muted-foreground backdrop-blur sm:px-6">
                {d.key === today ? t("common.today") : d.key === yesterday ? t("common.yesterday") : f.longDay(d.rows[0]!.createdAt)}
              </h2>
              <ol className="relative px-4 py-2 sm:px-6">
                {/* the line of the timeline */}
                <span aria-hidden className="absolute bottom-6 start-[33px] top-6 w-px bg-border sm:start-[41px]" />
                {d.rows.map((r) => {
                  const event = pickStr(r, "newValues.event");
                  const act = String(r.action ?? "");
                  const look = EVENT_LOOK[event] ?? LOOK[act] ?? { icon: Pencil, area: "slate" as Area };
                  const Icon = look.icon;
                  const u = r.user as Rec | undefined;
                  const who = u ? fullName(u) : t("platform.audit.someone");
                  // "ptm/events/cancel": the deed is the last word, so the line reads "X cancelled Parent meetings: meeting days".
                  const deed = EVENT_SAY.has(event) ? null : auditDeed(r.entityType);
                  const key = EVENT_SAY.has(event) ? event : deed ? `DEED_${deed.deed}` : act in LOOK ? act : "OTHER";
                  const item = auditItemLabel(deed ? deed.item : r.entityType, locale);
                  const idTail = r.entityId && r.entityId !== "-" && !String(r.entityType ?? "").includes("/") && /^[0-9a-f-]{8,}$/i.test(String(r.entityId)) && act !== "LOGIN" && act !== "LOGOUT" ? String(r.entityId).slice(0, 8) : "";
                  const school = pickStr(r, "tenant.name", "tenant.code");
                  const sev = String(r.severity ?? "");
                  return (
                    <li key={String(r.id)} className="relative flex gap-3 py-2.5 sm:gap-4">
                      <span aria-hidden className={cn("relative z-[1] flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ring-4 ring-card", AREA[look.area].soft, AREA[look.area].text)}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1 pt-0.5">
                        <p className="text-[15px] leading-snug">
                          {rich(t(`platform.audit.say.${key}` as TKey, { who: "{{who}}", item: "{{item}}" }), {
                            who: (
                              <strong className="font-semibold">
                                <bdi>{who}</bdi>
                              </strong>
                            ),
                            item: (
                              <bdi className="font-medium text-foreground" title={String(r.entityType ?? "")}>
                                {item}
                              </bdi>
                            ),
                          })}
                          {idTail && <span className="ms-1.5 font-mono text-xs text-muted-foreground ltr-nums">#{idTail}</span>}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                          <span className="ltr-nums">{f.time(r.createdAt)}</span>
                          {u?.role ? <RolePill role={u.role} className="px-2 py-0 text-[11px]" /> : null}
                          {school && <span className="min-w-0 truncate">{school}</span>}
                          {(sev === "HIGH" || sev === "CRITICAL" || sev === "MEDIUM") && (
                            <Badge tone={sev === "MEDIUM" ? "outline" : (SEV[sev] ?? "neutral")} className={cn(sev === "MEDIUM" && "border-border/70 py-0 font-normal text-muted-foreground")}>
                              {tx(`platform.audit.severities.${sev}`, sev)}
                            </Badge>
                          )}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
          {q.meta && <Pagination page={q.meta.page ?? page} totalPages={q.meta.totalPages ?? 1} total={q.meta.total} onPage={setPage} />}
        </div>
      )}
    </div>
  );
}

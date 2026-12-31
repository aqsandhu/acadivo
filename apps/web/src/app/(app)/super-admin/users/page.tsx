"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, ChevronRight, Mail, Phone, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, classLabel, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton, Spinner } from "@/components/ui/states";
import { MoreOptions, RolePill } from "../_parts";
import { PersonData } from "./PersonData";

const ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "CASHIER", "ALUMNI", "SUPER_ADMIN", "SUPER_CASHIER"];

export default function AllUsersPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [school, setSchool] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  // A school's page links here: ?school=LHR001 lists that school's people, &open=<id> opens one of them.
  const [fromSchool, setFromSchool] = useState(false);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const code = (p.get("school") ?? "").toUpperCase();
    if (code) {
      setSchool(code);
      setFromSchool(true);
    }
    if (p.get("open")) setOpen(p.get("open"));
  }, []);
  const q = useApi<unknown>(E.superAdmin.users, { page, limit: 25, q: search || undefined, role: role || undefined, schoolCode: school || undefined });
  const rows = asList<Rec>(q.data, "users");
  const filtered = Boolean(search || role || school);
  const clear = () => {
    setSearch("");
    setRole("");
    setSchool("");
    setPage(1);
  };
  return (
    <div className="page-container [&>*]:max-w-[60rem]">
      <PageHeader icon={<Users />} title={t("platform.users.title")} description={t("platform.users.subtitle")} facts={q.meta && [t(filtered ? "platform.users.factFound" : "platform.users.factPeople", { n: f.number(q.meta.total) })]} />
      <div className="mb-5 space-y-3">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("platform.users.search")} className="sm:max-w-xl [&_input]:h-[52px] [&_input]:text-base" />
        <ChipGroup
          single
          label={t("comms.profile.role")}
          value={[role]}
          onChange={(v) => { setRole(v[0] ?? ""); setPage(1); }}
          options={[{ value: "", label: t("platform.users.everyone") }, ...ROLES.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))]}
          className="flex-nowrap overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap [&>button]:shrink-0"
        />
        <MoreOptions label={t("platform.ui.moreFilters")} icon="filter" count={school ? 1 : 0} forceOpen={fromSchool && Boolean(school)} testId="users-more-filters">
          <div className="surface max-w-sm p-4">
            <Field label={t("platform.users.schoolCode")} hint={t("platform.users.schoolCodeHint")}>
              <Input placeholder="LHR001" value={school} onChange={(e) => { setSchool(e.target.value.toUpperCase()); setPage(1); }} className="ltr-nums" />
            </Field>
          </div>
        </MoreOptions>
      </div>

      {q.initialLoading ? (
        <div className="surface p-5">
          <ListSkeleton rows={8} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">
          <EmptyState
            illustration="search"
            title={t("platform.users.noOne")}
            description={t("platform.users.noOneBody")}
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
        <div className={cn("surface overflow-hidden transition-opacity", q.loading && "opacity-60")}>
          {q.meta && (
            <p className="border-b bg-muted/40 px-4 py-2 text-[13px] font-medium text-muted-foreground sm:px-5" aria-live="polite">
              {t("platform.users.found", { n: f.number(q.meta.total) })}
            </p>
          )}
          <ul className="divide-y" data-testid="user-rows">
            {rows.map((r) => {
              const off = r.isActive === false;
              const schoolName = pickStr(r, "tenant.name");
              return (
                <li key={String(r.id)}>
                  <button
                    type="button"
                    onClick={() => setOpen(String(r.id))}
                    className="group flex w-full items-center gap-3 px-4 py-3 text-start transition hover:bg-primary/[.04] focus-visible:bg-primary/[.06] focus-visible:outline-none sm:gap-4 sm:px-5"
                  >
                    <Avatar name={fullName(r)} src={r.avatar ? String(r.avatar) : undefined} size={44} className={cn(off && "opacity-50")} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cn("truncate font-semibold", off && "text-muted-foreground")}>{fullName(r)}</span>
                        <RolePill role={r.role} />
                        {off && <Badge tone="danger">{t("platform.users.switchedOff")}</Badge>}
                      </span>
                      <span className="mt-0.5 flex flex-col gap-x-2 text-[13px] text-muted-foreground sm:flex-row sm:items-center">
                        <span className="font-mono text-xs ltr-nums">{String(r.uniqueId ?? "")}</span>
                        {schoolName && <span className="truncate sm:before:me-2 sm:before:content-['·']">{schoolName}</span>}
                      </span>
                    </span>
                    <span className="hidden w-36 shrink-0 text-[13px] text-muted-foreground ltr-nums md:block">{String(r.phone ?? "")}</span>
                    <span className="hidden w-40 shrink-0 text-end text-[13px] text-muted-foreground sm:block">{r.lastLoginAt ? t("platform.users.lastSeen", { when: f.relative(r.lastLoginAt) }) : t("platform.users.neverLoggedIn")}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 transition group-hover:translate-x-0.5 group-hover:text-primary rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
          {q.meta && q.meta.totalPages > 1 && <Pagination page={page} totalPages={q.meta.totalPages} onPage={setPage} />}
        </div>
      )}
      {open && <UserProfile key={open} id={open} onClose={() => setOpen(null)} onOpenPerson={setOpen} />}
    </div>
  );
}

function UserProfile({ id, onClose, onOpenPerson }: { id: string; onClose: () => void; onOpenPerson: (id: string) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const q = useApi<Rec>(E.superAdmin.user(id));
  const u = q.data;
  const tenantId = pickStr(u, "tenant.id");
  const canOpenSchool = Boolean(tenantId) && pickStr(u, "tenant.code") !== "SYSTEM" && hasPermission(user?.permissions, "SCHOOLS_MANAGE");
  const rows: [string, string][] = u
    ? [
        [t("common.uniqueId"), String(u.uniqueId ?? "")],
        [t("comms.profile.role"), tx(`enums.role.${u.role}`)],
        [t("platform.schools.institute"), pickStr(u, "tenant.name") ? `${pickStr(u, "tenant.name")} (${pickStr(u, "tenant.code")})` : "—"],
        [t("common.email"), String(u.email ?? "—")],
        [t("common.phone"), String(u.phone ?? "—")],
        [t("common.city"), String(u.city ?? pickStr(u, "tenant.city") ?? "—")],
        ...(u.student ? [[t("common.class"), classLabel(u.student as Rec)] as [string, string]] : []),
        [t("platform.users.lastLogin"), u.lastLoginAt ? f.dateTime(u.lastLoginAt) : t("platform.users.never")],
        [t("platform.schools.joined"), f.date(u.createdAt)],
      ]
    : [];
  const links: Rec[] = u
    ? [
        ...asList<Rec>(u.student?.parentLinks).map((l) => ({ ...(l.parent?.user ?? {}), relation: l.relation })),
        ...asList<Rec>(u.parent?.children).map((c) => ({ ...(c.student?.user ?? {}), relation: c.relation })),
      ]
    : [];
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={u ? fullName(u) : t("platform.users.profile")} size="lg">
      {q.initialLoading ? (
        <Spinner />
      ) : !u ? (
        <ErrorState error={q.error} />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-4 rounded-2xl bg-muted/50 p-4">
            <Avatar name={fullName(u)} src={u.avatar ? String(u.avatar) : undefined} size={60} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <RolePill role={u.role} />
                {u.isActive === false ? <Badge tone="danger">{t("platform.users.switchedOff")}</Badge> : <Badge tone="quiet">{t("common.active")}</Badge>}
              </div>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {u.phone ? (
                  <span className="inline-flex items-center gap-1.5 ltr-nums">
                    <Phone className="h-3.5 w-3.5" aria-hidden /> {String(u.phone)}
                  </span>
                ) : null}
                {u.email ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden /> <span className="truncate" dir="ltr">{String(u.email)}</span>
                  </span>
                ) : null}
              </p>
            </div>
            {canOpenSchool && (
              <Button asChild variant="outline" size="sm" className="hidden shrink-0 sm:inline-flex">
                <Link href={`/super-admin/schools/${tenantId}`}>
                  <Building2 /> {t("platform.users.openSchool")}
                </Link>
              </Button>
            )}
          </div>
          <div>
            <h3 className="mb-2 font-display text-[15px] font-semibold">{t("platform.users.about")}</h3>
            <dl className="grid gap-x-6 sm:grid-cols-2">
              {rows.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 border-b py-2.5">
                  <dt className="shrink-0 text-sm text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words text-end text-sm font-medium" dir="auto">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          {canOpenSchool && (
            <Button asChild variant="outline" className="w-full sm:hidden">
              <Link href={`/super-admin/schools/${tenantId}`}>
                <Building2 /> {t("platform.users.openSchool")}
              </Link>
            </Button>
          )}
          <PersonData id={id} onOpenPerson={onOpenPerson} />
          {links.length > 0 && !u.student && !u.parent && (
            <div>
              <h3 className="mb-2 font-display text-[15px] font-semibold">{t("platform.users.linked")}</h3>
              <ul className="divide-y rounded-2xl border">
                {links.map((l, i) => (
                  <li key={`${l.id}-${i}`} className="flex items-center gap-3 px-3 py-2.5">
                    <Avatar name={fullName(l)} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{fullName(l)}</p>
                      <p className="font-mono text-xs text-muted-foreground ltr-nums">{String(l.uniqueId ?? "")}</p>
                    </div>
                    {l.relation && <Badge>{tx(`enums.relation.${l.relation}`)}</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, classLabel, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { ErrorState, Spinner } from "@/components/ui/states";

const ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "SUPER_ADMIN"];

export default function AllUsersPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [school, setSchool] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useApi<unknown>(E.superAdmin.users, { page, limit: 25, q: search || undefined, role: role || undefined, schoolCode: school || undefined });
  const rows = asList<Rec>(q.data, "users");
  return (
    <div className="page-container">
      <PageHeader icon={<Users />} title={t("platform.users.title")} description={t("platform.users.subtitle")} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("platform.users.search")} className="sm:max-w-sm" />
        <div className="w-full sm:w-48">
          <Select aria-label={t("comms.profile.role")} value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} placeholder={t("platform.users.allRoles")} options={ROLES.map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} className="h-10" />
        </div>
        <Input aria-label={t("platform.users.schoolCode")} placeholder={t("platform.users.schoolCode")} value={school} onChange={(e) => { setSchool(e.target.value.toUpperCase()); setPage(1); }} className="h-10 sm:w-40 ltr-nums" />
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        onRowClick={(r) => setOpen(String(r.id))}
        columns={[
          {
            key: "name",
            header: t("common.name"),
            primary: true,
            cell: (r) => (
              <div className="flex items-center gap-3">
                <Avatar name={fullName(r)} size={36} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{fullName(r)}</p>
                  <p className="font-mono text-xs text-muted-foreground ltr-nums">{String(r.uniqueId ?? "")}</p>
                </div>
              </div>
            ),
          },
          { key: "role", header: t("comms.profile.role"), cell: (r) => <Badge tone="primary">{tx(`enums.role.${r.role}`)}</Badge> },
          { key: "school", header: t("platform.schools.institute"), cell: (r) => pickStr(r, "tenant.name") || "—" },
          { key: "phone", header: t("common.phone"), cell: (r) => <span className="ltr-nums">{String(r.phone ?? "")}</span>, mobileHidden: true },
          { key: "login", header: t("platform.users.lastLogin"), cell: (r) => (r.lastLoginAt ? f.relative(r.lastLoginAt) : t("platform.users.never")) },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={r.isActive === false ? "danger" : "success"}>{r.isActive === false ? t("common.inactive") : t("common.active")}</Badge> },
        ]}
      />
      {open && <UserProfile id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function UserProfile({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.superAdmin.user(id));
  const u = q.data;
  const rows: [string, string][] = u
    ? [
        [t("common.uniqueId"), String(u.uniqueId ?? "")],
        [t("comms.profile.role"), tx(`enums.role.${u.role}`)],
        [t("platform.schools.institute"), pickStr(u, "tenant.name") ? `${pickStr(u, "tenant.name")} (${pickStr(u, "tenant.code")})` : "—"],
        [t("common.email"), String(u.email ?? "—")],
        [t("common.phone"), String(u.phone ?? "—")],
        [t("common.city"), String(u.city ?? pickStr(u, "tenant.city") ?? "—")],
        [t("common.class"), u.student ? classLabel(u.student as Rec) : "—"],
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
          <dl className="grid gap-3 sm:grid-cols-2">
            {rows.map(([k, v]) => (
              <div key={k} className="rounded-lg bg-muted/40 px-3 py-2">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="break-words font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {links.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">{t("platform.users.linked")}</h3>
              <ul className="divide-y rounded-lg border">
                {links.map((l, i) => (
                  <li key={`${l.id}-${i}`} className="flex items-center gap-3 px-3 py-2">
                    <Avatar name={fullName(l)} size={32} />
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

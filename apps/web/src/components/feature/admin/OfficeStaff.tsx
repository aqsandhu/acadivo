"use client";
/**
 * Office staff = the school's Administration accounts (ADM-SCHOOL-NNNN). The principal creates them
 * (the API allows only the principal); the office itself sees who its colleagues are.
 * Same building blocks as teachers / students: list, one form, then the "hand over this ID" card.
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { KeyRound, MessageCircle, Pencil, Phone, Plus, Power, UserRoundCog } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { compact, dateInputToISO, isoToDateInput } from "@/lib/utils";
import type { Credential } from "@/components/feature/CredentialsCard";
import { CredentialsModal, FormModal, PersonFields, personBody, personInitial, useForm } from "@/components/feature/admin/People";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable, type Column } from "@/components/ui/data-table";
import { DateField } from "@/components/ui/date-field";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { useSmsAvailable } from "@/lib/hooks/sms";

export function OfficeStaff() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const isPrincipal = user?.role === "PRINCIPAL";
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const [creds, setCreds] = useState<{ items: Credential[]; phone?: string; created?: boolean } | null>(null);
  const q = useApi<unknown>(E.schoolAdmin.staff, { page, limit: 25, status: "all" });
  const rows = asList<Rec>(q.data, "items", "staff");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("add") === "1") setEdit(null);
  }, []);

  const act = async (fn: () => Promise<{ data: unknown }>, after?: (d: Rec) => void) => {
    try {
      const r = await fn();
      invalidate(E.schoolAdmin.staff, E.schoolAdmin.dashboard);
      if (after) after((r.data ?? {}) as Rec);
      else toast.success(t("common.savedOk"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const resetPassword = async (r: Rec) => {
    if (await confirm({ title: t("school.people.resetPassword"), body: `${fullName(r)} · ${String(r.uniqueId)}`, confirmLabel: t("school.people.resetPassword") }))
      void act(
        () => api.post(E.schoolAdmin.userResetPassword(String(r.id))),
        (d) => {
          if (d.temporaryPassword) setCreds({ items: [{ label: fullName(r), uniqueId: String(r.uniqueId), password: String(d.temporaryPassword) }] });
          else toast.success(t("school.people.resetSms"));
        }
      );
  };
  const toggleActive = async (r: Rec) => {
    if (r.isActive === false) return void act(() => api.post(E.schoolAdmin.userActivate(String(r.id))));
    if (await confirm({ title: t("school.people.deactivate"), body: t("setup.staffDeactivateBody", { name: fullName(r) }), danger: true, canUndo: true, confirmLabel: t("school.people.deactivate") })) void act(() => api.post(E.schoolAdmin.userDeactivate(String(r.id))));
  };

  const columns: Column<Rec>[] = [
    {
      key: "name",
      header: t("common.name"),
      primary: true,
      cell: (r) => (
        <div className="flex items-center gap-3">
          <Avatar name={fullName(r)} src={r.avatar as string | undefined} size={40} className="hidden md:inline-flex" />
          <div className="min-w-0">
            <p className="truncate">{fullName(r)}</p>
            <p className="text-[13px] font-normal tabular-nums text-muted-foreground ltr-nums">{String(r.uniqueId ?? "")}</p>
          </div>
        </div>
      ),
    },
    { key: "dept", header: t("setup.staffDepartment"), meta: true, cell: (r) => pickStr(r, "admin.department") || "—" },
    { key: "phone", header: t("common.phone"), mobileHidden: true, cell: (r) => <span className="ltr-nums">{String(r.phone ?? "—")}</span> },
    { key: "seen", header: t("school.people.lastSeen"), mobileHidden: true, cell: (r) => (r.lastLoginAt ? f.relative(r.lastLoginAt) : t("platform.users.never")) },
    { key: "status", header: t("common.status"), trailing: true, cell: (r) => (r.isActive === false ? <Badge tone="danger">{t("common.inactive")}</Badge> : null) },
    {
      key: "actions",
      header: "",
      align: "end",
      cell: (r) => (
        <div className="flex flex-wrap justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/messages?with=${encodeURIComponent(String(r.id))}`}>
              <MessageCircle /> {t("school.people.message")}
            </Link>
          </Button>
          {isPrincipal && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEdit(r)}>
                <Pencil /> {t("common.edit")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void resetPassword(r)}>
                <KeyRound /> {t("school.people.resetPassword")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void toggleActive(r)}>
                <Power /> {r.isActive === false ? t("school.people.activate") : t("school.people.deactivate")}
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const addButton = isPrincipal ? (
    <Button onClick={() => setEdit(null)} data-testid="add-staff">
      <Plus /> {t("setup.staffAdd")}
    </Button>
  ) : undefined;

  return (
    <div className="page-container">
      <PageHeader icon={<UserRoundCog />} title={t("setup.staffTitle")} description={t("setup.staffSub")} facts={q.meta ? [t("setup.staffFact", { n: q.meta.total })] : undefined} actions={addButton} />
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={columns}
        caption={t("setup.staffTitle")}
        lead={(r) => <Avatar name={fullName(r)} src={r.avatar as string | undefined} size={44} />}
        quick={(r) =>
          r.phone ? (
            <a href={`tel:${String(r.phone).replace(/[^\d+]/g, "")}`} className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/[.08] text-[hsl(var(--primary-ink))] transition active:scale-95 dark:bg-primary/[.14] [&_svg]:h-5 [&_svg]:w-5" aria-label={`${t("data.people.call")} ${fullName(r)}`}>
              <Phone aria-hidden />
            </a>
          ) : null
        }
        empty={<EmptyState icon={<UserRoundCog />} area="teal" title={t("setup.staffEmptyTitle")} description={isPrincipal ? t("setup.staffEmptyBody") : t("setup.staffPrincipalOnly")} action={addButton} />}
      />
      <aside className="surface mt-4 p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{t("setup.staffCan")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("setup.staffCanBody")}</p>
        {!isPrincipal && <p className="mt-2 text-sm text-muted-foreground">{t("setup.staffPrincipalOnly")}</p>}
      </aside>
      {edit !== undefined && <StaffForm person={edit} onClose={() => setEdit(undefined)} onCreated={(items, phone) => setCreds({ items, phone, created: true })} />}
      {creds && <CredentialsModal creds={creds} onClose={() => setCreds(null)} onAddAnother={() => { setCreds(null); setEdit(null); }} />}
      {dialog}
    </div>
  );
}

function StaffForm({ person, onClose, onCreated }: { person: Rec | null; onClose: () => void; onCreated: (items: Credential[], phone?: string) => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const sms = useSmsAvailable();
  const ad = (person?.admin ?? {}) as Rec;
  const { form, set, setForm } = useForm({
    ...personInitial(person),
    department: String(ad.department ?? ""),
    joiningDate: isoToDateInput(ad.joiningDate as string),
    sendWelcomeSms: true as boolean,
  });
  const m = useMutation(
    () => {
      const body = compact({ ...personBody(form), department: form.department, joiningDate: dateInputToISO(form.joiningDate) });
      return person
        ? api.patch<Rec>(E.schoolAdmin.staffOne(String(person.id)), body)
        : api.post<Rec>(E.schoolAdmin.staff, { ...body, ...(form.password ? { password: form.password } : {}), sendWelcomeSms: form.sendWelcomeSms });
    },
    {
      onSuccess: ({ data }) => {
        invalidate(E.schoolAdmin.staff, E.schoolAdmin.dashboard);
        onClose();
        if (!person && data?.uniqueId) onCreated([{ label: `${tx("enums.role.ADMIN")} — ${fullName(data)}`, uniqueId: String(data.uniqueId), password: form.password || (data.temporaryPassword as string) || null }], form.phone);
        else toast.success(t("common.savedOk"));
      },
    }
  );
  const fe = m.fieldErrors;
  return (
    <FormModal title={person ? t("setup.staffEdit") : t("setup.staffAdd")} onClose={onClose} pending={m.pending} formId="staff-form" hint={person ? undefined : t("school.people.autoIdHint")}>
      <form id="staff-form" className="space-y-5" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void m.run(); }}>
        <FormError message={m.error?.message} />
        <PersonFields form={form} set={set} fe={fe} withPassword={!person} />
        <FormGrid cols={3}>
          <Field label={t("setup.staffDepartment")} optional error={fe.department}>
            <Input value={form.department} onChange={set("department")} placeholder={t("setup.staffDepartmentPh")} />
          </Field>
          <Field label={t("school.people.joiningDate")} optional error={fe.joiningDate}>
            <DateField value={form.joiningDate} onChange={set("joiningDate")} />
          </Field>
        </FormGrid>
        {!person && sms && (
          <label className="flex items-center gap-3 text-sm font-medium">
            <Checkbox checked={Boolean(form.sendWelcomeSms)} onChange={(e) => setForm((p) => ({ ...p, sendWelcomeSms: e.target.checked }))} /> {t("school.people.sendWelcomeSms")}
          </label>
        )}
      </form>
    </FormModal>
  );
}

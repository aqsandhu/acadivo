"use client";

import { useState, type FormEvent } from "react";
import { Crown, Plus, ShieldCheck, ShieldOff } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "@/lib/auth/roles";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toaster";

const permLabel = (p: string) => `platform.team.perm.${p}` as TKey;

export default function TeamPage() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { user } = useAuth();
  const q = useApi<unknown>(E.superAdmin.admins);
  const admins = asList<Rec>(q.data, "admins");
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);

  const { confirm, dialog } = useConfirm();
  const toggleActive = async (a: Rec) => {
    if (a.isActive !== false && !(await confirm({ title: t("platform.team.disable"), body: fullName(a), danger: true, confirmLabel: t("platform.team.disable") }))) return;
    try {
      await api.patch(E.superAdmin.adminStatus(String(a.id)), { isActive: a.isActive === false });
      toast.success(t("common.savedOk"));
      invalidate(E.superAdmin.admins);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container max-w-5xl">
      <PageHeader
        icon={<ShieldCheck />}
        title={t("platform.team.title")}
        description={t("platform.team.subtitle")}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("platform.team.add")}
          </Button>
        }
      />
      {q.initialLoading ? (
        <div className="surface p-5">
          <ListSkeleton />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : admins.length === 0 ? (
        <div className="surface">
          <EmptyState />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {admins.map((a) => {
            const perms = asList<string>(a.permissions);
            return (
              <article key={String(a.id)} className="surface p-5">
                <div className="flex items-start gap-3">
                  <Avatar name={fullName(a)} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{fullName(a)}</p>
                      {a.isOwner && (
                        <Badge tone="warning">
                          <Crown className="h-3 w-3" /> {t("platform.team.owner")}
                        </Badge>
                      )}
                      {a.isActive === false && <Badge tone="danger">{t("common.inactive")}</Badge>}
                    </div>
                    <p className="truncate text-sm text-muted-foreground">{String(a.email ?? "")}</p>
                    <p className="font-mono text-xs text-muted-foreground ltr-nums">{String(a.uniqueId ?? "")}</p>
                  </div>
                </div>
                <ul className="mt-4 flex flex-wrap gap-1.5">
                  {perms.map((p) => (
                    <li key={p}>
                      <Badge tone="primary">{t(permLabel(p))}</Badge>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("platform.users.lastLogin")}: {a.lastLoginAt ? f.relative(a.lastLoginAt) : t("platform.users.never")}
                </p>
                {!a.isOwner && a.id !== user?.id && (
                  <div className="mt-4 flex gap-2 border-t pt-3">
                    <Button size="sm" variant="outline" onClick={() => setEdit(a)}>
                      {t("platform.team.editPermissions")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void toggleActive(a)}>
                      {a.isActive === false ? <ShieldCheck /> : <ShieldOff />} {a.isActive === false ? t("platform.team.enable") : t("platform.team.disable")}
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {edit !== undefined && <AdminForm admin={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function AdminForm({ admin, onClose }: { admin: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [perms, setPerms] = useState<string[]>(asList<string>(admin?.permissions));
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", phone: "", password: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const [created, setCreated] = useState<Rec | null>(null);
  const m = useMutation(() => (admin ? api.patch<Rec>(E.superAdmin.adminPermissions(String(admin.id)), { permissions: perms }) : api.post<Rec>(E.superAdmin.admins, { ...form, permissions: perms })), {
    onSuccess: ({ data }) => {
      toast.success(admin ? t("platform.team.saved") : t("platform.team.created"));
      invalidate(E.superAdmin.admins);
      // A new team member needs their login ID: show it before closing.
      if (!admin && data?.uniqueId) setCreated(data);
      else onClose();
    },
  });
  const fe = m.fieldErrors;
  if (created)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("platform.team.created")} footer={<Button onClick={onClose}>{t("common.close")}</Button>}>
        <CredentialsCard items={[{ label: fullName(created), uniqueId: String(created.uniqueId), password: form.password || null }]} />
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={admin ? `${t("platform.team.editPermissions")} — ${fullName(admin)}` : t("platform.team.add")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="sa-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="sa-form"
        className="space-y-5"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void m.run();
        }}
      >
        <FormError message={m.error?.message} />
        {!admin && (
          <FormGrid>
            <Field label={t("common.firstName")} error={fe.firstName}>
              <Input value={form.firstName} onChange={set("firstName")} />
            </Field>
            <Field label={t("common.lastName")} error={fe.lastName}>
              <Input value={form.lastName} onChange={set("lastName")} />
            </Field>
            <Field label={t("common.email")} error={fe.email}>
              <Input type="email" value={form.email} onChange={set("email")} />
            </Field>
            <Field label={t("common.phone")} error={fe.phone}>
              <Input type="tel" value={form.phone} onChange={set("phone")} />
            </Field>
            <Field label={t("auth.password")} hint={t("auth.passwordRules")} error={fe.password} className="sm:col-span-2">
              <PasswordInput value={form.password} onChange={set("password")} autoComplete="new-password" />
            </Field>
          </FormGrid>
        )}
        <fieldset>
          <legend className="font-semibold">{t("platform.team.permissions")}</legend>
          <p className="mb-3 text-sm text-muted-foreground">{t("platform.team.permissionsHint")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {SUPER_ADMIN_PERMISSIONS.map((p) => (
              <label key={p} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                <Checkbox checked={perms.includes(p)} onChange={(e) => setPerms(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p))} />
                <span className="text-sm font-medium">{t(permLabel(p))}</span>
              </label>
            ))}
          </div>
          {fe.permissions && <p className="mt-2 text-xs text-destructive">{fe.permissions}</p>}
        </fieldset>
      </form>
    </Modal>
  );
}

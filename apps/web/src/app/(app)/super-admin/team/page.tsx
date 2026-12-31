"use client";

import { useState, type FormEvent } from "react";
import { BarChart3, Building2, Check, CreditCard, Crown, Megaphone, Pencil, Plus, ScrollText, Send, ShieldCheck, ShieldOff, UserCog, Users, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { AREA, type Area } from "@/lib/areas";
import { useAuth } from "@/lib/auth/AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "@/lib/auth/roles";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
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
import { missingKeys } from "../_parts";

const permLabel = (p: string) => `platform.team.perm.${p}` as TKey;
const permHint = (p: string) => `platform.team.permHint.${p}` as TKey;
/** Each permission wears the icon and colour of the page it opens. */
const PERM_LOOK: Record<string, { icon: LucideIcon; area: Area }> = {
  SCHOOLS_MANAGE: { icon: Building2, area: "pine" },
  SUBSCRIPTIONS_MANAGE: { icon: CreditCard, area: "marigold" },
  ANALYTICS_VIEW: { icon: BarChart3, area: "indigo" },
  ANNOUNCEMENTS_SEND: { icon: Send, area: "coral" },
  ADS_MANAGE: { icon: Megaphone, area: "rose" },
  USERS_DATA_VIEW: { icon: Users, area: "slate" },
  SUPER_ADMINS_MANAGE: { icon: UserCog, area: "slate" },
  AUDIT_VIEW: { icon: ScrollText, area: "slate" },
};
const look = (p: string) => PERM_LOOK[p] ?? { icon: ShieldCheck, area: "slate" as Area };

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
    if (a.isActive !== false && !(await confirm({ title: t("platform.team.disable"), body: `${fullName(a)} — ${t("platform.team.disableBody")}`, danger: true, canUndo: true, confirmLabel: t("platform.team.disable") }))) return;
    try {
      await api.patch(E.superAdmin.adminStatus(String(a.id)), { isActive: a.isActive === false });
      toast.success(t("common.savedOk"));
      invalidate(E.superAdmin.admins);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container [&>*]:max-w-[60rem]">
      <PageHeader
        icon={<ShieldCheck />}
        title={t("platform.team.title")}
        description={t("platform.team.subtitle")}
        facts={q.data ? [admins.some((a) => a.isActive === false) && t("platform.team.factOff", { n: admins.filter((a) => a.isActive === false).length })] : undefined}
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
          <EmptyState title={t("platform.team.emptyTitle")} description={t("platform.team.emptyBody")} action={<Button onClick={() => setEdit(null)}>{t("platform.team.add")}</Button>} />
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">{t("platform.team.membersN", { n: f.number(admins.length) })}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {admins.map((a) => {
              const perms = asList<string>(a.permissions);
              const off = a.isActive === false;
              const me = a.id === user?.id;
              return (
                <article key={String(a.id)} className={cn("surface flex flex-col overflow-hidden", a.isOwner && "border-area-marigold/40")} data-testid={`team-${String(a.uniqueId ?? a.id)}`}>
                  <div className={cn("flex items-start gap-3.5 p-5", a.isOwner && "bg-gradient-to-br from-area-marigold/[.10] to-transparent")}>
                    <Avatar name={fullName(a)} size={52} className={cn(off && "opacity-50")} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={cn("font-display text-[17px] font-semibold leading-tight", off && "text-muted-foreground")}>{fullName(a)}</p>
                        {a.isOwner && (
                          <Badge tone="warning">
                            <Crown className="h-3 w-3" /> {t("platform.team.owner")}
                          </Badge>
                        )}
                        {me && !a.isOwner && <Badge tone="primary">{t("platform.team.you")}</Badge>}
                        {off && <Badge tone="danger">{t("common.inactive")}</Badge>}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-muted-foreground" dir="ltr">{String(a.email ?? "")}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        <span className="font-mono ltr-nums">{String(a.uniqueId ?? "")}</span>
                        <span aria-hidden> · </span>
                        {t("platform.users.lastLogin")}: {a.lastLoginAt ? f.relative(a.lastLoginAt) : t("platform.users.never")}
                      </p>
                    </div>
                  </div>
                  <div className="flex-1 border-t px-5 py-4">
                    {a.isOwner ? (
                      <div className="flex items-start gap-3">
                        <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", AREA.marigold.soft, AREA.marigold.text)}>
                          <Crown className="h-[18px] w-[18px]" />
                        </span>
                        <div>
                          <p className="font-medium">{t("platform.team.canDoAll")}</p>
                          <p className="text-sm text-muted-foreground">{t("platform.team.ownerNote")}</p>
                        </div>
                      </div>
                    ) : off ? (
                      <p className="flex items-center gap-2 text-sm font-medium text-[hsl(var(--destructive-ink))]">
                        <ShieldOff className="h-4 w-4" aria-hidden /> {t("platform.team.accessOff")}
                      </p>
                    ) : perms.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t("platform.team.noPerms")}</p>
                    ) : (
                      <>
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground rtl:tracking-normal">{t("platform.team.canDo")}</p>
                        <ul className="space-y-2">
                          {perms.map((p) => {
                            const l = look(p);
                            return (
                              <li key={p} className="flex items-center gap-2.5 text-sm font-medium">
                                <span aria-hidden className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", AREA[l.area].soft, AREA[l.area].text)}>
                                  <l.icon className="h-3.5 w-3.5" />
                                </span>
                                {t(permLabel(p))}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>
                  {!a.isOwner && !me && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-5 py-3">
                      <Button size="sm" variant="outline" onClick={() => setEdit(a)}>
                        <Pencil /> {t("platform.team.editPermissions")}
                      </Button>
                      <Button size="sm" variant="ghost" className={cn(!off && "text-[hsl(var(--destructive-ink))] hover:bg-destructive/10 hover:text-[hsl(var(--destructive-ink))]")} onClick={() => void toggleActive(a)}>
                        {off ? <ShieldCheck /> : <ShieldOff />} {off ? t("platform.team.enable") : t("platform.team.disable")}
                      </Button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
      {edit !== undefined && <AdminForm admin={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function AdminForm({ admin, onClose }: { admin: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [perms, setPerms] = useState<string[]>(asList<string>(admin?.permissions));
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", phone: "", password: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((p) => ({ ...p, [k]: e.target.value }));
    setMissing((p) => (p[k] ? { ...p, [k]: "" } : p));
  };
  const [created, setCreated] = useState<Rec | null>(null);
  const [needPerm, setNeedPerm] = useState(false);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const LABELS = { firstName: t("common.firstName"), lastName: t("common.lastName"), email: t("common.email"), phone: t("common.phone"), password: t("auth.password") } as const;
  const m = useMutation(() => (admin ? api.patch<Rec>(E.superAdmin.adminPermissions(String(admin.id)), { permissions: perms }) : api.post<Rec>(E.superAdmin.admins, { ...form, permissions: perms })), {
    onSuccess: ({ data }) => {
      toast.success(admin ? t("platform.team.saved") : t("platform.team.created"));
      invalidate(E.superAdmin.admins);
      // A new team member needs their login ID: show it before closing.
      if (!admin && data?.uniqueId) setCreated(data);
      else onClose();
    },
  });
  const fe: Record<string, string | undefined> = { ...m.fieldErrors };
  for (const k of Object.keys(missing)) if (missing[k]) fe[k] = missing[k];
  const all = perms.length === SUPER_ADMIN_PERMISSIONS.length;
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
        className="space-y-6"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          // Empty boxes are named one by one and the cursor goes to the first, instead of a server error list.
          if (!admin) {
            const miss = missingKeys(form, ["firstName", "lastName", "email", "phone", "password"]);
            if (miss.length) {
              setMissing(Object.fromEntries(miss.map((k) => [k, t("platform.schools.fillIn", { field: LABELS[k] })])));
              const formEl = e.currentTarget as HTMLFormElement;
              requestAnimationFrame(() => formEl.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
              return;
            }
          }
          // A new member with nothing allowed could not open anything: point at the list instead of a server error.
          if (!admin && perms.length === 0) {
            setNeedPerm(true);
            document.getElementById("sa-perms")?.scrollIntoView({ block: "center", behavior: "smooth" });
            return;
          }
          void m.run();
        }}
      >
        <FormError message={m.error?.message} />
        {!admin && (
          <fieldset>
            <legend className="mb-3 font-display text-[15px] font-semibold">{t("platform.team.who")}</legend>
            <FormGrid>
              <Field label={t("common.firstName")} error={fe.firstName}>
                <Input value={form.firstName} onChange={set("firstName")} autoComplete="off" />
              </Field>
              <Field label={t("common.lastName")} error={fe.lastName}>
                <Input value={form.lastName} onChange={set("lastName")} autoComplete="off" />
              </Field>
              <Field label={t("common.email")} error={fe.email}>
                <Input type="email" value={form.email} onChange={set("email")} autoComplete="off" />
              </Field>
              <Field label={t("common.phone")} error={fe.phone}>
                <Input type="tel" value={form.phone} onChange={set("phone")} autoComplete="off" />
              </Field>
              <Field label={t("auth.password")} hint={t("auth.passwordRules")} error={fe.password} className="sm:col-span-2">
                <PasswordInput value={form.password} onChange={set("password")} autoComplete="new-password" />
              </Field>
            </FormGrid>
          </fieldset>
        )}
        <fieldset id="sa-perms">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <legend className="font-display text-[15px] font-semibold">{t("platform.team.permissions")}</legend>
              <p className="text-sm text-muted-foreground">{t("platform.team.permissionsHint")}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground" aria-live="polite">
                {t("platform.team.chosen", { n: f.number(perms.length), total: f.number(SUPER_ADMIN_PERMISSIONS.length) })}
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setPerms(all ? [] : [...SUPER_ADMIN_PERMISSIONS]); setNeedPerm(false); }}>
                {all ? t("platform.team.allowNone") : t("platform.team.allowAll")}
              </Button>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {SUPER_ADMIN_PERMISSIONS.map((p) => {
              const l = look(p);
              const on = perms.includes(p);
              return (
                <label key={p} className={cn("relative flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition duration-150 hover:border-primary/40", on ? "border-primary bg-primary/[.06] ring-1 ring-primary/20" : "bg-card")}>
                  <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", AREA[l.area].soft, AREA[l.area].text)}>
                    <l.icon className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t(permLabel(p))}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{t(permHint(p))}</span>
                  </span>
                  <Checkbox
                    className="mt-0.5"
                    checked={on}
                    onChange={(e) => {
                      setPerms(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p));
                      setNeedPerm(false);
                    }}
                  />
                </label>
              );
            })}
          </div>
          {(fe.permissions || needPerm) && (
            <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-destructive">
              <Check className="h-4 w-4" aria-hidden /> {fe.permissions ?? t("platform.team.pickOne")}
            </p>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

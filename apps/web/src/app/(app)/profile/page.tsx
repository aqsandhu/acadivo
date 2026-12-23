"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Languages, Monitor, Moon, Play, ShieldCheck, Sun, UserRound, Volume2 } from "lucide-react";
import { useTheme } from "next-themes";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { SOUND_CATEGORIES, mutedCategories, playChime, setCategorySounds, setSoundEnabled, soundEnabled } from "@/lib/sound";
import { PasswordInput, passwordOk } from "@/components/auth/PasswordInput";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { FilePicker, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toaster";

export default function ProfilePage() {
  const { t, tx } = useI18n();
  const { user } = useAuth();
  if (!user) return null;
  const name = `${user.firstName} ${user.lastName}`.trim();
  return (
    <div className="page-container max-w-4xl">
      <PageHeader icon={<UserRound />} title={t("comms.profile.title")} description={t("comms.profile.subtitle")} />
      <div className="surface mb-6 flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:text-start">
        <Avatar name={name} src={user.avatar} size={72} />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold">{name}</h2>
          <p className="font-mono text-sm text-muted-foreground ltr-nums">{user.uniqueId}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
            <Badge tone="primary">{tx(`enums.role.${user.role}`)}</Badge>
            {user.tenant?.name && <Badge tone="outline">{user.tenant.name}</Badge>}
          </div>
        </div>
      </div>
      <div className="space-y-6">
        <DetailsForm />
        <PreferencesPanel />
        <PasswordForm />
        <TwoFactorPanel />
      </div>
    </div>
  );
}

function DetailsForm() {
  const { t } = useI18n();
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ firstName: user?.firstName ?? "", lastName: user?.lastName ?? "", email: String(user?.email ?? "") });
  const [avatar, setAvatar] = useState<Attachment[]>(user?.avatar ? [{ url: String(user.avatar), name: "avatar" }] : []);
  const m = useMutation(() => api.put<Rec>(E.auth.me, { firstName: form.firstName, lastName: form.lastName, email: form.email || null, avatar: avatar[0]?.url ?? null }), {
    onSuccess: () => {
      updateUser({ firstName: form.firstName, lastName: form.lastName, email: form.email, avatar: avatar[0]?.url ?? null });
      toast.success(t("common.savedOk"));
    },
  });
  const fe = m.fieldErrors;
  return (
    <Panel title={t("comms.profile.details")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void m.run();
        }}
      >
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.firstName")} error={fe.firstName}>
            <Input value={form.firstName} onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))} />
          </Field>
          <Field label={t("common.lastName")} error={fe.lastName}>
            <Input value={form.lastName} onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))} />
          </Field>
          <Field label={t("common.email")} optional error={fe.email}>
            <Input type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
          </Field>
          <Field label={t("common.phone")}>
            <Input value={String(user?.phone ?? "")} disabled className="ltr-nums" />
          </Field>
        </FormGrid>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("comms.profile.photo")}</p>
          <FilePicker value={avatar} onChange={setAvatar} max={1} accept="image/*" kind="image" />
          {fe.avatar && <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fe.avatar}</p>}
        </div>
        <Button type="submit" loading={m.pending}>
          {t("common.saveChanges")}
        </Button>
      </form>
    </Panel>
  );
}

function PreferencesPanel() {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [sound, setSound] = useState(true);
  useEffect(() => {
    setMounted(true);
    setSound(soundEnabled());
  }, []);
  const save = (patch: Rec) => void api.put(E.me.preferences, patch).catch(() => undefined);
  const themes = [
    { v: "system", icon: Monitor, label: t("comms.profile.themeSystem") },
    { v: "light", icon: Sun, label: t("comms.profile.themeLight") },
    { v: "dark", icon: Moon, label: t("comms.profile.themeDark") },
  ];
  return (
    <Panel title={t("comms.profile.preferences")}>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 font-medium">
            <Languages className="h-4 w-4 text-muted-foreground" aria-hidden /> {t("comms.profile.languagePref")}
          </p>
          <div className="inline-flex rounded-xl bg-muted p-1" role="radiogroup" aria-label={t("comms.profile.languagePref")}>
            {(["en", "ur"] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={locale === l}
                onClick={() => {
                  setLocale(l);
                  save({ language: l });
                }}
                className={cn("rounded-lg px-4 py-2 text-sm font-medium", locale === l ? "bg-card shadow-sm" : "text-muted-foreground")}
              >
                {l === "en" ? "English" : <span className="font-urdu">اردو</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-medium">{t("comms.profile.themePref")}</p>
          <div className="inline-flex rounded-xl bg-muted p-1" role="radiogroup" aria-label={t("comms.profile.themePref")}>
            {themes.map(({ v, icon: Icon, label }) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={mounted && theme === v}
                onClick={() => {
                  setTheme(v);
                  save({ theme: v });
                }}
                className={cn("flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium", mounted && theme === v ? "bg-card shadow-sm" : "text-muted-foreground")}
              >
                <Icon className="h-4 w-4" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 font-medium">
              <Volume2 className="h-4 w-4 text-muted-foreground" aria-hidden /> {t("comms.notifications.soundTitle")}
            </p>
            <p className="text-sm text-muted-foreground">{t("comms.notifications.soundBody")}</p>
          </div>
          <Switch
            checked={sound}
            aria-label={t("comms.notifications.soundTitle")}
            onCheckedChange={(v) => {
              setSound(v);
              setSoundEnabled(v);
              save({ soundEnabled: v });
              void api.put(E.notifications.preferences, { soundEnabled: v }).catch(() => undefined);
            }}
          />
        </div>
        {mounted && sound && <CategorySounds />}
      </div>
    </Panel>
  );
}

/** Per-kind sound switches ("only the sound": notifications still arrive). */
function CategorySounds() {
  const { t } = useI18n();
  const prefs = useApi<Rec>(E.notifications.preferences);
  const [muted, setMuted] = useState<Set<string>>(() => mutedCategories());
  useEffect(() => {
    const cats = (prefs.data?.categories ?? []) as Rec[];
    if (!cats.length) return;
    const map = Object.fromEntries(cats.map((c) => [String(c.category), c.soundEnabled !== false]));
    setCategorySounds(map);
    setMuted(mutedCategories());
  }, [prefs.data]);
  const toggle = (cat: string, on: boolean) => {
    setMuted((prev) => {
      const next = new Set(prev);
      if (on) next.delete(cat);
      else next.add(cat);
      return next;
    });
    setCategorySounds({ [cat]: on });
    void api.put(E.notifications.preferences, { categories: [{ category: cat, soundEnabled: on }] }).catch(() => undefined);
  };
  return (
    <div className="rounded-xl border bg-muted/30 p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{t("comms.notifications.soundPerType")}</p>
          <p className="text-sm text-muted-foreground">{t("comms.notifications.soundPerTypeBody")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => playChime()}>
          <Play /> {t("comms.notifications.soundTest")}
        </Button>
      </div>
      <ul className="grid gap-1 sm:grid-cols-2">
        {SOUND_CATEGORIES.map((cat) => {
          const label = t(`comms.notifications.cat.${cat}`);
          return (
            <li key={cat} className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-muted">
              <span className="text-sm">{label}</span>
              <Switch checked={!muted.has(cat)} aria-label={label} onCheckedChange={(v) => toggle(cat, v)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PasswordForm() {
  const { t } = useI18n();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const m = useMutation(() => api.post(E.auth.changePassword, { currentPassword: cur, newPassword: pw }), {
    onSuccess: () => {
      toast.success(t("comms.profile.passwordChanged"));
      setCur("");
      setPw("");
      setPw2("");
    },
  });
  return (
    <Panel title={t("comms.profile.changePassword")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setLocal(null);
          if (!passwordOk(pw)) return setLocal(t("auth.passwordTooWeak"));
          if (pw !== pw2) return setLocal(t("auth.passwordsDontMatch"));
          void m.run();
        }}
      >
        <FormError message={local ?? m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("auth.currentPassword")} error={m.fieldErrors.currentPassword}>
            <PasswordInput value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label={t("auth.newPassword")} hint={t("auth.passwordRules")} error={m.fieldErrors.newPassword}>
            <PasswordInput value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label={t("auth.confirmPassword")}>
            <PasswordInput value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
          </Field>
        </FormGrid>
        <Button type="submit" loading={m.pending} disabled={!cur || !pw || !pw2}>
          <KeyRound /> {t("comms.profile.changePassword")}
        </Button>
      </form>
    </Panel>
  );
}

function TwoFactorPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const { updateUser } = useAuth();
  const status = useApi<Rec>(E.auth.twoFactorStatus);
  const enabled = Boolean(status.data?.enabled ?? status.data?.twoFactorEnabled);
  const [setup, setSetup] = useState<Rec | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [backup, setBackup] = useState<string[] | null>(null);

  const begin = useMutation(() => api.post<Rec>(E.auth.twoFactorSetup), { onSuccess: ({ data }) => setSetup(data) });
  const enable = useMutation(() => api.post<Rec>(E.auth.twoFactorEnable, { code }), {
    onSuccess: ({ data }) => {
      toast.success(t("comms.profile.twoFaOn"));
      setSetup(null);
      setCode("");
      setBackup(Array.isArray(data?.backupCodes) ? (data.backupCodes as string[]) : null);
      updateUser({ twoFactorEnabled: true });
      void status.reload();
    },
  });
  const disable = useMutation(() => api.post(E.auth.twoFactorDisable, { code, password }), {
    onSuccess: () => {
      toast.success(t("comms.profile.twoFaOff"));
      setCode("");
      setPassword("");
      updateUser({ twoFactorEnabled: false });
      void status.reload();
    },
  });

  return (
    <Panel title={t("comms.profile.security")} description={t("comms.profile.securityBody")}>
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className={cn("h-5 w-5", enabled ? "text-success" : "text-muted-foreground")} aria-hidden />
          <span className="font-medium">{enabled ? t("comms.profile.twoFaOn") : t("comms.profile.twoFaOff")}</span>
        </div>
        {backup && (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3">
            <p className="text-sm font-semibold">{t("comms.profile.backupTitle")}</p>
            <p className="mb-2 mt-0.5 text-xs text-muted-foreground">{t("comms.profile.backupBody")}</p>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm ltr-nums sm:grid-cols-4">
              {backup.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        )}
        {!enabled && !setup && (
          <Button variant="outline" loading={begin.pending} onClick={() => void begin.run()}>
            {t("comms.profile.enable2fa")}
          </Button>
        )}
        {!enabled && setup && (
          <div className="flex flex-col gap-5 rounded-xl bg-muted/40 p-4 sm:flex-row">
            {setup.qrCodeDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={String(setup.qrCodeDataUrl)} alt={t("comms.profile.qrAlt")} width={168} height={168} className="h-[168px] w-[168px] shrink-0 rounded-lg bg-white p-2" />
            ) : null}
            <div className="flex-1 space-y-3">
              <p className="text-sm">{t("comms.profile.scanQr")}</p>
              {setup.secret && (
                <p className="text-xs text-muted-foreground">
                  {t("comms.profile.secretKey")}: <code className="break-all font-semibold">{String(setup.secret)}</code>
                </p>
              )}
              <FormError message={enable.error?.message} />
              <div className="flex gap-2">
                <Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" className="max-w-[160px] text-center tracking-widest ltr-nums" aria-label={t("auth.code")} />
                <Button loading={enable.pending} disabled={code.length !== 6} onClick={() => void enable.run()}>
                  {t("auth.verify")}
                </Button>
              </div>
            </div>
          </div>
        )}
        {enabled && (
          <div className="space-y-3">
            <FormError message={disable.error?.message} />
            <FormGrid>
              <Field label={t("auth.password")}>
                <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              </Field>
              <Field label={t("auth.code")} hint={t("comms.profile.codeOrBackup")}>
                <Input value={code} onChange={(e) => setCode(e.target.value.trim())} autoComplete="one-time-code" className="ltr-nums" />
              </Field>
            </FormGrid>
            <Button variant="destructive" loading={disable.pending} disabled={!password || code.length < 6} onClick={() => void disable.run()}>
              {t("comms.profile.disable2fa")}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

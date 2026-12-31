"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { ReactNode } from "react";
import { IdCard, KeyRound, Languages, LogOut, Monitor, MonitorSmartphone, Moon, Palette, Play, School, ShieldCheck, SlidersHorizontal, Sun, UserRound, Volume2 } from "lucide-react";
import { useTheme } from "next-themes";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import type { Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { SOUND_CATEGORIES, mutedCategories, playChime, setCategorySounds, setSoundEnabled, soundEnabled } from "@/lib/sound";
import { PasswordInput, passwordOk } from "@/components/auth/PasswordInput";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
      <div className="surface relative mb-5 overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-primary/[.10] to-transparent" aria-hidden />
        <div className="relative flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:text-start">
          <Avatar name={name} src={user.avatar} size={84} className="ring-4 ring-card" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[22px] font-semibold leading-tight">{name}</h2>
            <div className="mt-2.5 flex flex-wrap justify-center gap-2 sm:justify-start">
              <Badge tone="primary" className="px-3 py-1">
                {tx(`enums.role.${user.role}`)}
              </Badge>
              <Badge tone="outline" className="gap-1.5 px-3 py-1" title={t("auth.idLabel")}>
                <IdCard className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                <span className="font-mono ltr-nums">{user.uniqueId}</span>
              </Badge>
              {user.tenant?.name && (
                <Badge tone="outline" className="gap-1.5 px-3 py-1">
                  <School className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  {user.tenant.name}
                </Badge>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-5">
        <DetailsForm />
        <PasswordForm />
        <TwoFactorPanel />
        <DevicesPanel />
        {/* Last: it grows when its settings arrive, which would push #two-step away from under a direct link. */}
        <PreferencesPanel />
      </div>
    </div>
  );
}

/** One tidy block of the profile: an icon in its own colour, a title, one line of help. */
function Section({ id, icon, area, title, description, action, children }: { id?: string; icon: ReactNode; area: Area; title: string; description?: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <section id={id} className="surface scroll-mt-24">
      <div className="flex items-center gap-3.5 p-5">
        <AreaIcon area={area} size={42}>
          {icon}
        </AreaIcon>
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-semibold leading-tight">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children && <div className="border-t border-border/70 p-5">{children}</div>}
    </section>
  );
}

/** A setting on one line: what it is on the start side, its control on the end side. */
function SettingRow({ icon, label, hint, children }: { icon: ReactNode; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 text-muted-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0">
          <p className="font-medium leading-snug">{label}</p>
          {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const segment = "inline-flex max-w-full rounded-2xl bg-muted p-1";
const segmentItem = (on: boolean) => cn("flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-medium transition", on ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground");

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
    <Section icon={<UserRound />} area="slate" title={t("comms.profile.details")}>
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
          <Field label={t("common.phone")} hint={user?.role === "SUPER_ADMIN" ? t("shell.phoneFixedPlatform") : t("shell.phoneFixed")}>
            <Input value={String(user?.phone ?? "")} disabled className="ltr-nums" />
          </Field>
        </FormGrid>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("comms.profile.photo")}</p>
          <FilePicker value={avatar} onChange={setAvatar} max={1} accept="image/*" kind="image" />
          {fe.avatar && <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fe.avatar}</p>}
        </div>
        <Button type="submit" loading={m.pending} className="w-full sm:w-auto">
          {t("common.saveChanges")}
        </Button>
      </form>
    </Section>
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
    <Section icon={<SlidersHorizontal />} area="indigo" title={t("comms.profile.preferences")}>
      <div className="divide-y divide-border/70">
        <SettingRow icon={<Languages />} label={t("comms.profile.languagePref")}>
          <div className={segment} role="radiogroup" aria-label={t("comms.profile.languagePref")}>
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
                className={cn(segmentItem(locale === l), "min-w-[92px]")}
              >
                {l === "en" ? <span className="font-sans">English</span> : <span className="font-urdu-word leading-none">اردو</span>}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow icon={<Palette />} label={t("comms.profile.themePref")}>
          <div className={segment} role="radiogroup" aria-label={t("comms.profile.themePref")}>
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
                className={cn(segmentItem(mounted && theme === v), "px-3")}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow icon={<Volume2 />} label={t("comms.notifications.soundTitle")} hint={t("comms.notifications.soundBody")}>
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
        </SettingRow>
      </div>
      {mounted && sound && (
        <div className="mt-4">
          <CategorySounds />
        </div>
      )}
    </Section>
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
    <div className="rounded-2xl bg-muted/50 p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{t("comms.notifications.soundPerType")}</p>
          <p className="text-sm text-muted-foreground">{t("comms.notifications.soundPerTypeBody")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => playChime()}>
          <Play /> {t("comms.notifications.soundTest")}
        </Button>
      </div>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {SOUND_CATEGORIES.map((cat) => {
          const label = t(`comms.notifications.cat.${cat}`);
          return (
            <li key={cat} className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-card px-3 py-1.5">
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
  const [openForm, setOpenForm] = useState(false);
  return (
    <Section
      icon={<KeyRound />}
      area="marigold"
      title={t("auth.password")}
      description={t("auth.secureNote")}
    >
      {!openForm && (
        <Button type="button" variant="outline" className="w-full sm:w-auto" aria-expanded={false} aria-controls="profile-password" onClick={() => setOpenForm(true)} data-testid="profile-password-toggle">
          <KeyRound /> {t("comms.profile.changePassword")}
        </Button>
      )}
      {openForm && (
      <form
        id="profile-password"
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
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" loading={m.pending} disabled={!cur || !pw || !pw2}>
            <KeyRound /> {t("comms.profile.changePassword")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpenForm(false)}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
      )}
    </Section>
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
  const fresh = useMutation(() => api.post<Rec>(E.auth.twoFactorBackupCodes, { code }), {
    onSuccess: ({ data }) => {
      toast.success(t("comms.profile.newBackupCodesDone"));
      setCode("");
      setBackup(Array.isArray(data?.backupCodes) ? (data.backupCodes as string[]) : null);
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
    <Section id="two-step" icon={<ShieldCheck />} area="leaf" title={t("comms.profile.security")} description={t("comms.profile.securityBody")}>
      <div className="space-y-4">
        <div className={cn("flex items-center gap-2.5 rounded-2xl px-4 py-3", enabled ? "bg-success/[.10] text-[hsl(var(--success-ink))]" : "bg-muted/60 text-foreground")}>
          <ShieldCheck className={cn("h-5 w-5 shrink-0", !enabled && "text-muted-foreground")} aria-hidden />
          <span className="font-medium">{enabled ? t("comms.profile.twoFaOn") : t("comms.profile.twoFaOff")}</span>
        </div>
        {backup && (
          <div className="rounded-2xl border border-warning/40 bg-warning/10 p-4">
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
          <div className="flex flex-col items-center gap-5 rounded-2xl bg-muted/50 p-4 sm:flex-row sm:items-start">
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
            <div className="border-t pt-3">
              <FormError message={fresh.error?.message} />
              <p className="mb-2 text-xs text-muted-foreground">{t("comms.profile.newBackupCodesHint")}</p>
              <Button variant="outline" loading={fresh.pending} disabled={code.length < 6} onClick={() => void fresh.run()} data-testid="new-backup-codes">
                {t("comms.profile.newBackupCodes")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

/** "Chrome on Windows" from a browser's user-agent line; null when it says nothing useful. */
function deviceName(ua: unknown): string | null {
  const s = typeof ua === "string" ? ua : "";
  if (!s) return null;
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Firefox\//.test(s) ? "Firefox" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : /Dart|okhttp|Acadivo/i.test(s) ? "Acadivo app" : "";
  const system = /Android/.test(s) ? "Android" : /iPhone|iPad|iOS/.test(s) ? "iPhone / iPad" : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "";
  if (!browser && !system) return null;
  return [browser, system].filter(Boolean).join(" · ");
}

/** Where this account is logged in, with a way to log one device or every device out. */
function DevicesPanel() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { logout } = useAuth();
  const list = useApi<unknown>(E.auth.sessions);
  const rows = (Array.isArray(list.data) ? list.data : ((list.data as Rec | null)?.sessions as unknown[] | undefined) ?? []) as Rec[];
  const [busyId, setBusyId] = useState<string | null>(null);
  const signOut = async (id: string) => {
    setBusyId(id);
    try {
      await api.delete(E.auth.session(id));
      toast.success(t("comms.profile.deviceSignedOut"));
      await list.reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };
  const everywhere = useMutation(() => api.post(E.auth.logoutAll, {}), { onSuccess: () => void logout() });
  return (
    <Section icon={<MonitorSmartphone />} area="sky" title={t("comms.profile.devices")} description={t("comms.profile.devicesBody")}>
      <div className="space-y-4" data-testid="devices">
        {rows.length === 0 && !list.loading ? (
          <p className="text-sm text-muted-foreground">{t("comms.profile.devicesNone")}</p>
        ) : (
          <ul className="divide-y rounded-2xl border">
            {rows.map((r) => (
              <li key={String(r.id)} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Monitor className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{deviceName(r.userAgent) ?? t("comms.profile.deviceUnknown")}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("comms.profile.deviceSince", { when: f.dateTime(r.lastActiveAt) })}
                    {r.ipAddress ? <span className="ltr-nums"> · {String(r.ipAddress)}</span> : null}
                  </p>
                </div>
                {r.current ? (
                  <Badge tone="success">{t("comms.profile.deviceThis")}</Badge>
                ) : (
                  <Button variant="outline" size="sm" loading={busyId === String(r.id)} onClick={() => void signOut(String(r.id))}>
                    {t("comms.profile.deviceSignOut")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div>
          <FormError message={everywhere.error?.message} />
          <Button variant="destructive" loading={everywhere.pending} onClick={() => void everywhere.run()} data-testid="logout-everywhere">
            <LogOut aria-hidden /> {t("comms.profile.logoutEverywhere")}
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">{t("comms.profile.logoutEverywhereHint")}</p>
        </div>
      </div>
    </Section>
  );
}

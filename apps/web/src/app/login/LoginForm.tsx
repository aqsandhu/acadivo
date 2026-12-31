"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, KeyRound, LogIn } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor, roleForPath } from "@/lib/auth/roles";
import { ApiError } from "@/lib/api/client";
import { useReady } from "@/lib/hooks/useReady";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { rememberPasswordSetup } from "@/lib/auth/passwordSetup";
import { cn } from "@/lib/utils";

export function LoginForm() {
  const { t } = useI18n();
  const ready = useReady();
  const { login, verifyTwoFactor, status, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params?.get("next") ?? "";
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [tempToken, setTempToken] = useState<string | null>(null); // 2FA step token
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params?.get("expired") ? t("app.sessionExpired") : null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /** 401 INVALID_CREDENTIALS: the ID may simply have no password yet — point to "First login". */
  const [firstLoginHint, setFirstLoginHint] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** A 6-digit app code, or a backup code such as "A648A-53858" (shown when two-step was turned on). */
  const isBackup = /[A-Za-z-]/.test(code) || code.length > 6;
  const codeReady = isBackup ? code.replace(/-/g, "").length === 10 : code.length === 6;

  const go = (role: string) => {
    const owner = next ? roleForPath(next) : null;
    // Same-site paths only: "//evil.example" or "/\\evil.example" would leave the site.
    const local = /^\/(?![/\\])/.test(next);
    router.replace(next && local && (!owner || owner === role) ? next : homeFor(role));
  };

  useEffect(() => {
    if (status === "authenticated" && user) go(user.role);
  }, [status, user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tempToken) codeRef.current?.focus();
  }, [tempToken]);

  const explain = (err: unknown) => {
    if (err instanceof ApiError) {
      setFieldErrors({ ...err.fieldErrors, ...(err.fieldErrors.identifier ? { uniqueId: err.fieldErrors.identifier } : {}) });
      // New accounts (and parents) set their own password with a code sent to their phone.
      if (err.code === "PASSWORD_SETUP_REQUIRED") {
        // A temporary password from the school: the API hands a short-lived token so the user can
        // choose their own password right away (no SMS needed). Kept in memory only.
        const d = (err.details ?? {}) as { setupToken?: unknown; expiresInSeconds?: unknown };
        if (typeof d.setupToken === "string" && d.setupToken) rememberPasswordSetup(id, d.setupToken, Number(d.expiresInSeconds) || 600);
        return router.push(`/set-password?id=${encodeURIComponent(id.trim().toUpperCase())}`);
      }
      // At the code step the ID and password were already right: speak about the code, not about them.
      if (err.code === "2FA_INVALID_CODE") {
        setCode("");
        codeRef.current?.focus();
        return setError(t("auth.twoFactorWrong"));
      }
      if (err.code === "INVALID_2FA_TOKEN") {
        // Waited too long at the code step: back to the first step, with the reason.
        setTempToken(null);
        setCode("");
        return setError(t("auth.twoFactorExpired"));
      }
      if (err.status === 401) {
        if (err.code === "INVALID_CREDENTIALS" && !tempToken) setFirstLoginHint(true);
        return setError(t("auth.invalidCredentials"));
      }
      if (err.status === 423) return setError(t("auth.accountLocked"));
      // 429 TOO_MANY_ATTEMPTS / *_RATE_LIMITED: the client already wrote "try again in N minutes".
      if (err.status === 429) return setError(err.code && err.code !== "ERROR" ? err.message : t("auth.accountLocked"));
      return setError(err.message);
    }
    setError(t("common.errorBody"));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setFirstLoginHint(false);
    // The button is never greyed out: say which box is still empty and put the cursor there.
    if (!id.trim()) {
      setFieldErrors({ uniqueId: t("auth.needId") });
      idRef.current?.focus();
      return;
    }
    if (!password) {
      setFieldErrors({ password: t("auth.needPassword") });
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const out = await login(id, password);
      if (out.kind === "2fa") setTempToken(out.twoFactorToken);
      else go(out.user.role);
    } catch (err) {
      explain(err);
    } finally {
      setBusy(false);
    }
  };

  const onVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!tempToken) return;
    if (!codeReady) {
      setFieldErrors({ code: t("auth.needFullCode") });
      codeRef.current?.focus();
      return;
    }
    setFieldErrors({});
    setBusy(true);
    setError(null);
    try {
      const u = await verifyTwoFactor(tempToken, code);
      go(u.role);
    } catch (err) {
      explain(err);
    } finally {
      setBusy(false);
    }
  };

  if (tempToken) {
    return (
      <AuthLayout title={t("auth.twoFactorTitle")} subtitle={t("auth.twoFactorBody")}>
        <form onSubmit={onVerify} className="space-y-5" noValidate>
          <FormError message={error} />
          <Field label={t("auth.code")} hint={t("auth.backupCodeHint")} error={fieldErrors.code}>
            <Input
              ref={codeRef}
              autoCapitalize="characters"
              autoComplete="one-time-code"
              maxLength={11}
              value={code}
              onChange={(e) => {
                const v = e.target.value.toUpperCase().replace(/[^0-9A-F-]/g, "");
                setCode(v.slice(0, 11));
              }}
              className={cn("h-14 text-center text-2xl ltr-nums", isBackup ? "tracking-[0.2em]" : "tracking-[0.5em]")}
              placeholder="••••••"
            />
          </Field>
          <Button type="submit" size="lg" className={cn("w-full", !ready && "disabled:opacity-100")} loading={busy} disabled={!ready}>
            {t("auth.verify")}
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => setTempToken(null)}>
            <ArrowLeft className="rtl:rotate-180" /> {t("auth.backToLogin")}
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t("auth.loginTitle")}
      subtitle={t("auth.loginSubtitle")}
      aside={
        <Link
          href="/set-password"
          data-testid="first-time-card"
          className="surface group flex items-center gap-4 p-4 transition hover:border-primary/40 hover:shadow-lift sm:p-5"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-marigold/20 text-[hsl(var(--warning-ink))]">
            <KeyRound className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-base font-semibold">{t("auth.firstTimeTitle")}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">{t("auth.firstTimeBody")}</span>
            <span className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-primary">
              {t("auth.firstTimeAction")} <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
            </span>
          </span>
        </Link>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate data-testid="login-form">
        <FormError message={error} />
        {firstLoginHint && (
          <div className="rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-3 text-sm" data-testid="first-login-hint">
            <p className="text-muted-foreground">{t("auth.noPasswordYetHint")}</p>
            <Link
              href={`/set-password${id.trim() ? `?id=${encodeURIComponent(id.trim().toUpperCase())}` : ""}`}
              className="mt-1 inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
            >
              <KeyRound className="h-4 w-4" aria-hidden /> {t("auth.firstLoginLink")}
            </Link>
          </div>
        )}
        <Field label={t("auth.idLabel")} hint={t("auth.idHint")} error={fieldErrors.uniqueId ?? fieldErrors.email}>
          <Input
            ref={idRef}
            name="uniqueId"
            autoComplete="username"
            autoCapitalize="characters"
            spellCheck={false}
            required
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder={t("auth.idPlaceholder")}
            className="h-[52px] text-base ltr-nums placeholder:text-muted-foreground/45"
          />
        </Field>
        <Field label={t("auth.password")} error={fieldErrors.password}>
          <PasswordInput ref={passwordRef} name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-[52px] text-base" />
        </Field>
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">
            {t("auth.forgotPassword")}
          </Link>
        </div>
        <Button type="submit" size="lg" className={cn("w-full", !ready && "disabled:opacity-100")} loading={busy} disabled={!ready}>
          {!busy && <LogIn className="rtl:rotate-180" />}
          {busy ? t("auth.loggingIn") : t("auth.loginButton")}
        </Button>
      </form>
    </AuthLayout>
  );
}

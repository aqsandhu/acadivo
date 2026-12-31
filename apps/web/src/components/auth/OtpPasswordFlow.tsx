"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import type { Rec } from "@/lib/api/types";
import { useReady } from "@/lib/hooks/useReady";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { clearPasswordSetup, pendingPasswordSetup } from "@/lib/auth/passwordSetup";
import { AuthLayout } from "./AuthLayout";
import { PasswordInput, passwordOk } from "./PasswordInput";

type Step = "id" | "code" | "done";

/**
 * ID -> SMS code to the phone on record -> code + new password.
 * Used for a parent's first login and for "forgot password".
 */
export function OtpPasswordFlow({ mode }: { mode: "setup" | "reset" }) {
  const { t, locale } = useI18n();
  const ready = useReady();
  const router = useRouter();
  const { signInWith } = useAuth();
  const [step, setStep] = useState<Step>("id");
  const [uniqueId, setUniqueId] = useState("");
  const [phoneHint, setPhoneHint] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  /** The server has no SMS company (and, for "email", only email works): nothing was texted, say so. */
  const [noSms, setNoSms] = useState<null | "none" | "email">(null);
  /** From a login with a temporary password: proves the user, so no SMS code is needed. */
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const otpRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const pw2Ref = useRef<HTMLInputElement>(null);

  // Coming from the login page ("set your password first"): the ID is already known.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) return;
    const uid = id.trim().toUpperCase();
    setUniqueId(uid);
    const token = mode === "setup" ? pendingPasswordSetup(uid) : null;
    if (token) {
      setSetupToken(token);
      setNotice(t("auth.tempPasswordNotice"));
      setStep("code");
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (cooldown <= 0) return;
    const h = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(h);
  }, [cooldown]);

  const fail = (err: unknown) => {
    if (err instanceof ApiError) {
      const fe = err.fieldErrors;
      setFieldErrors({ ...fe, uniqueId: fe.identifier ?? fe.uniqueId, otp: fe.code ?? fe.otp });
      // 429 TOO_MANY_ATTEMPTS / OTP_RATE_LIMITED: the client already wrote "try again in N minutes".
      setError(err.status === 429 && (!err.code || err.code === "ERROR") ? t("auth.accountLocked") : err.message);
    } else setError(t("common.errorBody"));
  };

  const requestCode = async (e?: FormEvent) => {
    e?.preventDefault();
    // Never a greyed-out button: say what is missing and put the cursor there.
    if (!uniqueId.trim()) {
      setFieldErrors({ uniqueId: t("auth.needId") });
      idRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const { data } = await api.post<Rec>(
        mode === "setup" ? E.auth.firstLoginRequest : E.auth.forgotPassword,
        { identifier: uniqueId.trim().toUpperCase() },
        { skipAuthRefresh: true }
      );
      // A server without an SMS company cannot text a code: never pretend one is on its way.
      if (data?.smsAvailable === false) {
        setNoSms(mode === "reset" && data?.emailAvailable === true ? "email" : "none");
        return;
      }
      setPhoneHint((data?.maskedPhone as string) || null);
      // The API answers every ID the same way (maskedPhone is always null now) and explains in
      // data.message that a code went out *if* the ID is waiting for its first password.
      setNotice(mode === "setup" ? (locale === "en" && typeof data?.message === "string" && data.message ? data.message : t("auth.setupCodeIfEligible")) : null);
      if (data?.resendAfterSeconds) setCooldown(Number(data.resendAfterSeconds));
      setStep("code");
      setCooldown((c) => (c > 0 ? c : 60));
    } catch (err) {
      // A code was sent a moment ago: let them type that one instead of blocking on the first step.
      if (err instanceof ApiError && err.code === "OTP_COOLDOWN") {
        const wait = Number((err.details as Rec | undefined)?.retryAfterSeconds) || 60;
        setStep("code");
        setCooldown(wait);
        setError(null);
        setNotice(t("auth.codeAlreadySent"));
      } else fail(err);
    } finally {
      setBusy(false);
    }
  };

  const setPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!setupToken && otp.length !== 6) {
      otpRef.current?.focus();
      return setFieldErrors({ otp: t("auth.needCode") });
    }
    if (!pw) {
      pwRef.current?.focus();
      return setFieldErrors({ newPassword: t("auth.needNewPassword") });
    }
    if (!pw2) {
      pw2Ref.current?.focus();
      return setFieldErrors({ confirm: t("auth.needConfirm") });
    }
    if (!passwordOk(pw)) return setFieldErrors({ newPassword: t("auth.passwordTooWeak") });
    if (pw !== pw2) return setFieldErrors({ confirm: t("auth.passwordsDontMatch") });
    setBusy(true);
    setFieldErrors({});
    try {
      const identifier = uniqueId.trim().toUpperCase();
      const proof = setupToken ? { setupToken } : { code: otp };
      const { data } = await api.post<Rec>(mode === "setup" ? E.auth.firstLoginSet : E.auth.resetPassword, { identifier, ...proof, newPassword: pw }, { skipAuthRefresh: true });
      clearPasswordSetup();
      // First login signs the user straight in.
      if (data?.tokens && data?.user) {
        const u = signInWith(data);
        router.replace(homeFor(u.role));
        return;
      }
      setStep("done");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const steps: { key: Step; label: string }[] = [
    { key: "id", label: t("auth.stepId") },
    // Step 2 asks for the code and the new password together; with a temporary-password token
    // there is no code, only the new password. Step 3 is the success screen.
    { key: "code", label: setupToken ? t("auth.stepPassword") : t("auth.stepCode") },
    { key: "done", label: t("auth.stepDone") },
  ];
  const idx = steps.findIndex((s) => s.key === step);

  return (
    <AuthLayout title={mode === "setup" ? t("auth.setPasswordTitle") : t("auth.forgotTitle")} subtitle={mode === "setup" ? t("auth.setPasswordSubtitle") : t("auth.forgotSubtitle")}>
      <ol className="mb-6 flex items-center gap-2" aria-label={t("auth.stepsLabel")}>
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-1 items-center gap-2">
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ltr-nums",
                i <= idx ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              )}
              aria-current={i === idx ? "step" : undefined}
            >
              {i + 1}
            </span>
            <span className={cn("hidden text-xs font-medium sm:inline", i === idx ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
            {i < steps.length - 1 && <span className={cn("h-px flex-1", i < idx ? "bg-primary" : "bg-border")} aria-hidden />}
          </li>
        ))}
      </ol>

      {step === "id" && noSms && (
        <div role="alert" data-testid="no-sms" className="space-y-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3.5 text-sm">
          <p className="font-semibold">{t("auth.noSmsTitle")}</p>
          <p>{noSms === "email" ? t("auth.noSmsEmailBody") : mode === "setup" ? t("auth.noSmsSetupBody") : t("auth.noSmsResetBody")}</p>
        </div>
      )}

      {step === "id" && !noSms && (
        <form onSubmit={requestCode} className="space-y-5" noValidate>
          <FormError message={error} />
          <Field label={t("auth.idLabel")} hint={t("auth.idHint")} error={fieldErrors.uniqueId}>
            <Input
              ref={idRef}
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              value={uniqueId}
              onChange={(e) => setUniqueId(e.target.value)}
              placeholder="PRT-LHR001-0123"
              className="h-[52px] text-base ltr-nums placeholder:text-muted-foreground/45"
            />
          </Field>
          <Button type="submit" size="lg" className={cn("w-full", !ready && "disabled:opacity-100")} loading={busy} disabled={!ready}>
            {t("auth.sendCode")}
          </Button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={setPassword} className="space-y-5" noValidate>
          <div className="rounded-xl bg-primary/10 px-3.5 py-3 text-sm text-[hsl(var(--primary-ink))]">
            {notice ?? (phoneHint ? t("auth.codeSent", { phone: phoneHint }) : mode === "reset" ? t("auth.codeOrLinkSent") : t("auth.codeSentGeneric"))}
          </div>
          <FormError message={error} />
          {!setupToken && (
            <Field label={t("auth.otpLabel")} error={fieldErrors.otp}>
              <Input
                ref={otpRef}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="h-14 text-center text-2xl tracking-[0.5em] ltr-nums"
                placeholder="••••••"
              />
            </Field>
          )}
          <Field label={t("auth.newPassword")} hint={t("auth.passwordRules")} error={fieldErrors.newPassword}>
            <PasswordInput ref={pwRef} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} className="h-[52px] text-base" />
          </Field>
          <Field label={t("auth.confirmPassword")} error={fieldErrors.confirm}>
            <PasswordInput ref={pw2Ref} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} className="h-[52px] text-base" />
          </Field>
          <Button type="submit" size="lg" className={cn("w-full", !ready && "disabled:opacity-100")} loading={busy} disabled={!ready}>
            {t("auth.setPasswordButton")}
          </Button>
          <div className={cn("text-center text-sm", setupToken && "hidden")}>
            {cooldown > 0 ? (
              <span className="text-muted-foreground">{t("auth.resendIn", { s: cooldown })}</span>
            ) : (
              <button type="button" className="font-medium text-primary hover:underline" onClick={() => void requestCode()}>
                {t("auth.resendCode")}
              </button>
            )}
          </div>
        </form>
      )}

      {step === "done" && (
        <div className="space-y-6 text-center">
          <DrawnTick size={64} className="mx-auto" />
          <p className="text-lg font-semibold">{t("auth.passwordSet")}</p>
          <Button size="lg" className="w-full" onClick={() => router.push("/login")}>
            {t("auth.loginButton")}
          </Button>
        </div>
      )}

      {step !== "done" && (
        <Link href="/login" className="mt-6 flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("auth.backToLogin")}
        </Link>
      )}
    </AuthLayout>
  );
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { PasswordInput, passwordOk } from "@/components/auth/PasswordInput";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";

/** Reset from an emailed link: /reset-password?token=… */
export function ResetByLink() {
  const { t } = useI18n();
  const token = useSearchParams()?.get("token") ?? "";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Say straight away when the link is used or expired, instead of after a new password is typed.
  const [linkBad, setLinkBad] = useState(!token);
  useEffect(() => {
    if (!token) return;
    let live = true;
    api
      .post<{ valid?: boolean }>(E.auth.resetPasswordCheck, { token }, { skipAuthRefresh: true })
      .then((r) => {
        if (live && r.data?.valid === false) setLinkBad(true);
      })
      .catch(() => {
        /* offline / old server: the submit still checks the link */
      });
    return () => {
      live = false;
    };
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordOk(pw)) return setError(t("auth.passwordTooWeak"));
    if (pw !== pw2) return setError(t("auth.passwordsDontMatch"));
    setBusy(true);
    setError(null);
    try {
      await api.post(E.auth.resetPassword, { token, newPassword: pw }, { skipAuthRefresh: true });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "RESET_TOKEN_INVALID") setLinkBad(true);
      else setError(err instanceof ApiError ? err.message : t("common.errorBody"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t("auth.resetLinkTitle")}>
      {done ? (
        <div className="space-y-6 text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
          <p className="text-lg font-semibold">{t("auth.passwordSet")}</p>
          <Button asChild size="lg" className="w-full">
            <Link href="/login">{t("auth.loginButton")}</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5" noValidate>
          <FormError message={error ?? (linkBad ? t("auth.resetLinkInvalid") : null)} />
          {linkBad && (
            <Button asChild variant="outline" size="lg" className="w-full">
              <Link href="/forgot-password">{t("auth.requestNewLink")}</Link>
            </Button>
          )}
          <Field label={t("auth.newPassword")} hint={t("auth.passwordRules")}>
            <PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          <Field label={t("auth.confirmPassword")}>
            <PasswordInput autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={linkBad || !pw || !pw2}>
            {t("auth.setPasswordButton")}
          </Button>
          <Link href="/login" className="block text-center text-sm font-medium text-muted-foreground hover:text-foreground">
            {t("auth.backToLogin")}
          </Link>
        </form>
      )}
    </AuthLayout>
  );
}

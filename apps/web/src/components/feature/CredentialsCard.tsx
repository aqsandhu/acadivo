"use client";

import { useState } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

export interface Credential {
  label: string;
  uniqueId: string;
  password?: string | null;
}

/** Shows newly created login IDs (and a one-time temporary password) with copy buttons. */
/** `hideTitle`: the surrounding modal already says "Login IDs created". */
export function CredentialsCard({ items, hideTitle }: { items: Credential[]; hideTitle?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  const all = items.map((i) => `${i.label}: ${i.uniqueId}${i.password ? ` / ${i.password}` : ""}`).join("\n");
  return (
    <div className="rounded-xl border border-success/30 bg-success/5 p-4">
      {!hideTitle && (
        <div className="mb-3 flex items-center gap-2 text-success">
          <KeyRound className="h-5 w-5" aria-hidden />
          <p className="font-semibold">{t("common.generatedIds")}</p>
        </div>
      )}
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.uniqueId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{i.label}</p>
              <p className="font-mono text-base font-bold ltr-nums">{i.uniqueId}</p>
              {i.password && (
                <p className="font-mono text-sm ltr-nums">
                  {t("auth.password")}: <span className="font-semibold">{i.password}</span>
                </p>
              )}
            </div>
            <Button variant="ghost" size="icon-sm" aria-label={t("common.copy")} onClick={() => void copy(i.password ? `${i.uniqueId} ${i.password}` : i.uniqueId)}>
              {copied === (i.password ? `${i.uniqueId} ${i.password}` : i.uniqueId) ? <Check /> : <Copy />}
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">{t("common.shareIdsHint")}</p>
      {items.length > 1 && (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void copy(all)}>
          {copied === all ? <Check /> : <Copy />} {t("common.copy")}
        </Button>
      )}
    </div>
  );
}

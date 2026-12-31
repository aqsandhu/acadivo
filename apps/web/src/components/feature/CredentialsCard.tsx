"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, KeyRound, MessageCircle, Printer, Share2 } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

export interface Credential {
  label: string;
  uniqueId: string;
  password?: string | null;
}

/** 0300-1234567 / +92 300 1234567 → 923001234567 (what wa.me expects); "" when it is not a Pakistani mobile number. */
export function waNumber(phone?: string | null): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  if (/^03\d{9}$/.test(d)) return `92${d.slice(1)}`;
  if (/^923\d{9}$/.test(d)) return d;
  if (/^00923\d{9}$/.test(d)) return d.slice(2);
  return "";
}

/**
 * Newly created login IDs (and a one-time temporary password, when the school chose one) as a slip
 * the office can copy, print, or send to the family.
 * `hideTitle`: the surrounding modal already says "Login IDs created".
 * `phone`: the number the sign-in code goes to; it is named in the hint and opens WhatsApp for that number.
 */
export function CredentialsCard({ items, hideTitle, phone }: { items: Credential[]; hideTitle?: boolean; phone?: string | null }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const [origin, setOrigin] = useState("");
  const slip = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    setOrigin(window.location.origin);
  }, []);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  const hasPassword = items.some((i) => i.password);
  // No password exists yet unless the school typed one: the family chooses its own with an SMS code.
  // "Give this ID to the family" is right for a student or parent, not for a teacher or the office.
  const family = items.some((i) => /^(STD|PRT)-/.test(i.uniqueId));
  const how = hasPassword ? t("data.creds.howPassword") : family ? (phone ? t("data.creds.howSmsTo", { phone }) : t("data.creds.howSms")) : phone ? t("setup.howSmsToPerson", { phone }) : t("setup.howSmsPerson");
  const all = items.map((i) => `${i.label}: ${i.uniqueId}${i.password ? ` / ${i.password}` : ""}`).join("\n");
  const message = [t("data.creds.messageTitle"), all, hasPassword ? t("data.creds.msgPassword") : t("data.creds.msgSms"), origin ? `${origin}/login` : ""].filter(Boolean).join("\n");
  const wa = `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(message)}`;

  /** Print only the slip: everything else on the page is hidden for the moment of printing. */
  const print = () => {
    const node = slip.current;
    if (!node) return;
    const others = Array.from(document.body.children).filter((el) => el !== node && !el.classList.contains("print:hidden"));
    others.forEach((el) => el.classList.add("print:hidden"));
    const restore = () => {
      others.forEach((el) => el.classList.remove("print:hidden"));
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
    setTimeout(restore, 60_000);
  };

  return (
    <div className="rounded-2xl border border-success/30 bg-success/5 p-4">
      {!hideTitle && (
        <div className="mb-3 flex items-center gap-2 text-[hsl(var(--success-ink))]">
          <KeyRound className="h-5 w-5" aria-hidden />
          <p className="font-semibold">{t("common.generatedIds")}</p>
        </div>
      )}
      <ul className="space-y-2">
        {items.map((i) => {
          const text = i.password ? `${i.uniqueId} ${i.password}` : i.uniqueId;
          return (
            <li key={i.uniqueId} className="flex items-center justify-between gap-2 rounded-xl bg-card px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{i.label}</p>
                <p className="num-block font-mono text-base font-bold tracking-wide">{i.uniqueId}</p>
                {i.password && (
                  <p className="text-sm">
                    {t("auth.password")}: <span className="font-mono font-semibold ltr-nums">{i.password}</span>
                  </p>
                )}
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={`${t("common.copy")} ${i.uniqueId}`} onClick={() => void copy(text)}>
                {copied === text ? <Check className="text-success" /> : <Copy />}
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm leading-relaxed text-foreground/80">{how}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="outline" size="sm" onClick={() => void copy(all)}>
          {copied === all ? <Check className="text-success" /> : <Copy />} {copied === all ? t("data.creds.copied") : items.length > 1 ? t("data.creds.copyAll") : t("common.copy")}
        </Button>
        <Button variant="outline" size="sm" onClick={print}>
          <Printer /> {t("data.creds.printSlip")}
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={wa} target="_blank" rel="noopener noreferrer">
            <MessageCircle /> {t("data.creds.whatsapp")}
          </a>
        </Button>
        {canShare && (
          <Button variant="outline" size="sm" onClick={() => void navigator.share({ text: message }).catch(() => undefined)}>
            <Share2 /> {t("data.creds.share")}
          </Button>
        )}
      </div>
      {/* The printed slip. It lives at the end of <body> so it can be printed alone. */}
      {origin &&
        createPortal(
          <div ref={slip} className="hidden p-8 text-black print:block" dir="auto">
            <p className="text-xl font-bold">{t("data.creds.messageTitle")}</p>
            <table className="mt-4 w-full border-collapse text-start">
              <tbody>
                {items.map((i) => (
                  <tr key={i.uniqueId}>
                    <td className="border border-black/40 px-3 py-2 text-sm">{i.label}</td>
                    <td className="border border-black/40 px-3 py-2 font-mono text-lg font-bold" dir="ltr">
                      {i.uniqueId}
                      {i.password ? ` / ${i.password}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-sm">{how}</p>
            <p className="mt-2 font-mono text-sm" dir="ltr">
              {origin}/login
            </p>
          </div>,
          document.body
        )}
    </div>
  );
}

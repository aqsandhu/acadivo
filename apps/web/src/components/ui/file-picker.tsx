"use client";

import { useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import { uploadFile } from "@/lib/api/client";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "./button";

export interface Attachment {
  url: string;
  name: string;
}

/** Pick a file, upload it right away, and keep the returned URL. */
export function FilePicker({
  value,
  onChange,
  accept = "image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt",
  max = 3,
  kind = "document",
}: {
  value: Attachment[];
  onChange: (v: Attachment[]) => void;
  accept?: string;
  max?: number;
  kind?: "image" | "document";
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const out: Attachment[] = [];
      // A one-file picker (profile photo): the new choice replaces the old one instead of being dropped silently.
      const room = max === 1 ? 1 : max - value.length;
      for (const f of Array.from(files).slice(0, room)) {
        if (f.size > 10 * 1024 * 1024) throw new Error(`${f.name}: > 10 MB`);
        out.push(await uploadFile(f, kind === "image" || f.type.startsWith("image/") ? "image" : "document"));
      }
      onChange(max === 1 && out.length ? out : [...value, ...out]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };

  return (
    <div className="space-y-2">
      <input ref={ref} type="file" className="sr-only" accept={accept} multiple={max > 1} onChange={(e) => void onPick(e.target.files)} tabIndex={-1} />
      {value.length > 0 && (
        <ul className="space-y-1.5">
          {value.map((a, i) => (
            <li key={`${a.url}-${i}`} className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <Paperclip className="h-4 w-4 text-muted-foreground" aria-hidden />
              <a href={fileHref(a)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                {a.name}
              </a>
              <button type="button" aria-label={t("common.removeFile")} onClick={() => onChange(value.filter((_, j) => j !== i))} className="rounded p-1 hover:bg-muted">
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {value.length < max && (
        <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => ref.current?.click()}>
          {!busy && <Paperclip aria-hidden />}
          {busy ? t("common.uploading") : t("common.attachFile")}
        </Button>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Read attachments JSON from the API into a list. */
export function toAttachments(v: unknown): Attachment[] {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  return arr
    .map((a) => (typeof a === "string" ? { url: a, name: a.split("/").pop() ?? "file" } : { url: String((a as Attachment).url ?? ""), name: String((a as Attachment).name ?? "file") }))
    // Only web links: a javascript:/data: URL in stored data must never become a clickable link.
    .filter((a) => /^https?:\/\//i.test(a.url));
}

/** The link of one of our own files with its real name, so it is saved as "sheet.pdf" and not under the long stored name. */
export function fileHref(a: Attachment): string {
  try {
    const u = new URL(a.url);
    if (!u.pathname.includes("/uploads/") || !a.name || a.name === "file" || u.pathname.endsWith(`/${a.name}`)) return a.url;
    u.searchParams.set("name", a.name);
    return u.toString();
  } catch {
    return a.url;
  }
}

/** Read-only list of attachment links. */
export function AttachmentList({ value, className }: { value: unknown; className?: string }) {
  const items = toAttachments(value);
  if (!items.length) return null;
  return (
    <ul className={className ?? "flex flex-wrap gap-2"}>
      {items.map((a, i) => (
        <li key={`${a.url}-${i}`}>
          <a href={fileHref(a)} target="_blank" rel="noreferrer" className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-sm hover:bg-muted">
            <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{a.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

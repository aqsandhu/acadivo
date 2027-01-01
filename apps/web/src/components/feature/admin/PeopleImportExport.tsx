"use client";

import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { todayISODate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toaster";

export type PeopleEntity = "students" | "teachers" | "parents";

const exportPath: Record<PeopleEntity, string> = { students: E.export.students, teachers: E.export.teachers, parents: E.export.parents };
const importPath: Record<PeopleEntity, string> = { students: E.import.students, teachers: E.import.teachers, parents: E.import.parents };
const listPath: Record<PeopleEntity, string> = { students: E.schoolAdmin.students, teachers: E.schoolAdmin.teachers, parents: E.schoolAdmin.parents };

/**
 * Download a list as Excel or CSV (GET /export/:entity?format=…). Filters (e.g. classId) pass through.
 * Used by administration and the principal on the people pages, and by the fee and attendance screens.
 */
export function ExportMenu({ path, name, query }: { path: string; name: string; query?: Record<string, unknown> }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (format: "xlsx" | "csv") => {
    setBusy(true);
    try {
      await downloadFile(path, `${name}-${todayISODate()}.${format}`, { ...query, format });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" loading={busy} data-testid={`export-${name}`}>
          <Download /> {t("school.io.export")}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-50 min-w-[180px] rounded-xl border bg-popover p-1.5 shadow-lift">
          {(["xlsx", "csv"] as const).map((fmt) => (
            <DropdownMenu.Item
              key={fmt}
              onSelect={() => void run(fmt)}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted"
            >
              <FileSpreadsheet className="h-4 w-4 text-primary" /> {fmt === "xlsx" ? t("school.io.excel") : t("school.io.csv")}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function PeopleExport({ entity, classId }: { entity: PeopleEntity; classId?: string }) {
  return <ExportMenu path={exportPath[entity]} name={entity} query={classId ? { classId } : undefined} />;
}

/** "Import" button + modal: template download, file pick (.csv/.xlsx), result with created IDs and row errors. */
export function PeopleImport({ entity }: { entity: PeopleEntity }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid={`import-${entity}`}>
        <Upload /> {t("school.io.import")}
      </Button>
      {open && <ImportModal entity={entity} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImportModal({ entity, onClose }: { entity: PeopleEntity; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Rec | null>(null);
  const m = useMutation(
    () => {
      const fd = new FormData();
      if (file) fd.append("file", file);
      return api.post<Rec>(importPath[entity], fd, { timeoutMs: 120_000 });
    },
    {
      onSuccess: ({ data }) => {
        setResult((data ?? null) as Rec | null);
        if (Number(data?.imported ?? 0) > 0) {
          toast.success(t("school.io.importedToast", { n: f.number(Number(data?.imported ?? 0)) }));
          invalidate(listPath[entity], E.schoolAdmin.students, E.schoolAdmin.parents);
        }
      },
    }
  );
  const errors = asList<Rec>(result?.errors);
  const created = asList<Rec>(result?.created);
  // A site without SMS: every new person has a temporary password, shown (and downloadable) only now.
  const withPasswords = created.some((c) => c.temporaryPassword || c.parentPassword);
  const downloadPasswords = () => {
    const cell = (v: unknown) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
    const lines = created.flatMap((c) => [
      ...(c.temporaryPassword ? [[c.name, c.uniqueId, c.temporaryPassword]] : []),
      ...(c.parentPassword ? [[`${tx("enums.role.PARENT")} · ${String(c.name)}`, c.parentId, c.parentPassword]] : []),
    ]);
    const csv = [[t("common.name"), t("school.io.loginId"), t("auth.password")], ...lines].map((r) => r.map(cell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${entity}-logins-${todayISODate()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(`school.io.importTitle.${entity}`)}
      description={t("school.io.importHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button loading={m.pending} disabled={!file} onClick={() => void m.run()}>
            <Upload /> {t("school.io.importNow")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Button variant="link" className="h-auto px-0" onClick={() => void downloadFile(E.import.template(entity), `${entity}-import-template.csv`).catch((e: Error) => toast.error(e.message))}>
          <Download /> {t("school.io.template")}
        </Button>
        <Field label={t("school.io.chooseFile")} hint={t("school.io.fileHint")}>
          <Input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
            }}
          />
        </Field>
        <FormError message={m.error?.message} />
        {result && (
          <div className="space-y-2 rounded-xl border bg-muted/30 p-3 text-sm" role="status" data-testid="import-result">
            <p className="font-semibold">
              {t("school.io.summary", { ok: f.number(Number(result.imported ?? 0)), total: f.number(Number(result.totalRows ?? 0)), failed: f.number(Number(result.failed ?? 0)) })}
            </p>
            {withPasswords && (
              <div className="space-y-2 rounded-xl bg-warning/10 px-3 py-2.5" data-testid="import-passwords">
                <p>{t("school.io.passwordsHint")}</p>
                <Button size="sm" onClick={downloadPasswords}>
                  <Download /> {t("school.io.passwordsDownload")}
                </Button>
              </div>
            )}
            {created.length > 0 && (
              <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs">
                {created.map((c, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2">
                    <span>{String(c.name ?? "")}</span>
                    <span className="font-mono ltr-nums text-primary">{String(c.uniqueId ?? "")}</span>
                    {c.temporaryPassword ? <span className="font-mono ltr-nums">{String(c.temporaryPassword)}</span> : null}
                    {c.parentId ? <span className="font-mono ltr-nums text-muted-foreground">{String(c.parentId)}</span> : null}
                    {c.parentPassword ? <span className="font-mono ltr-nums text-muted-foreground">{String(c.parentPassword)}</span> : null}
                  </li>
                ))}
              </ul>
            )}
            {errors.length > 0 && (
              <ul className="max-h-40 list-inside list-disc overflow-y-auto text-xs text-destructive">
                {errors.map((e, i) => (
                  <li key={i}>
                    {t("school.io.row", { n: f.number(Number(e.row ?? 0)) })}: {String(e.message ?? "")}
                    {e.field ? ` (${String(e.field)})` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

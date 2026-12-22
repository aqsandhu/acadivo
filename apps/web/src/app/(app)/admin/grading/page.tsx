"use client";

import { useState } from "react";
import { CheckCircle2, Eye, EyeOff, Pencil, Plus, Sigma, Trash2, Wand2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { currentAcademicYear } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

interface Band {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  gpa: number;
  remarks?: string;
}

const BOARD: Band[] = [
  { grade: "A+", minPercentage: 80, maxPercentage: 100, gpa: 4, remarks: "Exceptional" },
  { grade: "A", minPercentage: 70, maxPercentage: 79.99, gpa: 3.7, remarks: "Excellent" },
  { grade: "B", minPercentage: 60, maxPercentage: 69.99, gpa: 3, remarks: "Very good" },
  { grade: "C", minPercentage: 50, maxPercentage: 59.99, gpa: 2.5, remarks: "Good" },
  { grade: "D", minPercentage: 40, maxPercentage: 49.99, gpa: 2, remarks: "Fair" },
  { grade: "E", minPercentage: 33, maxPercentage: 39.99, gpa: 1, remarks: "Satisfactory" },
  { grade: "F", minPercentage: 0, maxPercentage: 32.99, gpa: 0, remarks: "Fail" },
];

export default function GradingPage() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.result.gradingSchemes);
  const schemes = asList<Rec>(q.data, "schemes");
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      invalidate(E.result.gradingSchemes);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container">
      <PageHeader icon={<Sigma />} title={t("school.grading.title")} description={t("school.grading.subtitle")} />
      <div className="grid gap-6 xl:grid-cols-5">
        <Panel
          className="xl:col-span-3"
          title={t("school.grading.schemes")}
          action={
            <Button size="sm" onClick={() => setEdit(null)}>
              <Plus /> {t("school.grading.newScheme")}
            </Button>
          }
        >
          {q.initialLoading ? (
            <ListSkeleton rows={3} />
          ) : q.error && !q.data ? (
            <ErrorState error={q.error} onRetry={() => void q.reload()} />
          ) : schemes.length === 0 ? (
            <EmptyState compact icon={<Sigma className="h-7 w-7" />} action={<Button onClick={() => setEdit(null)}>{t("school.grading.newScheme")}</Button>} />
          ) : (
            <div className="space-y-4">
              {schemes.map((s) => (
                <article key={String(s.id)} className="rounded-xl border p-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{String(s.name)}</h3>
                    <Badge tone="outline">{String(s.academicYear ?? "")}</Badge>
                    {s.isDefault && (
                      <Badge tone="success">
                        <CheckCircle2 className="h-3 w-3" /> {t("school.grading.default")}
                      </Badge>
                    )}
                    <div className="ms-auto flex gap-1">
                      {!s.isDefault && (
                        <Button size="sm" variant="outline" onClick={() => void act(() => api.put(E.result.setDefaultScheme(String(s.id))), t("common.savedOk"))}>
                          {t("school.grading.makeDefault")}
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(s)}>
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("common.delete")}
                        onClick={async () => {
                          if (await confirm({ title: t("common.confirmDelete"), body: String(s.name), danger: true, confirmLabel: t("common.delete") })) void act(() => api.delete(E.result.gradingScheme(String(s.id))), t("common.deletedOk"));
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {asList<Band>(s.grades).map((b) => (
                      <div key={b.grade} className="min-w-[84px] rounded-lg bg-muted/60 px-3 py-2 text-center">
                        <p className="text-lg font-bold">{b.grade}</p>
                        <p className="text-xs text-muted-foreground ltr-nums">
                          {b.minPercentage}–{b.maxPercentage}%
                        </p>
                      </div>
                    ))}
                  </div>
                  {s.passPercentage != null && <p className="mt-2 text-xs text-muted-foreground">{t("school.grading.passPercentage")}: {String(s.passPercentage)}%</p>}
                </article>
              ))}
            </div>
          )}
        </Panel>
        <CompilePanel />
      </div>
      {edit !== undefined && <SchemeForm scheme={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function SchemeForm({ scheme, onClose }: { scheme: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(String(scheme?.name ?? "Board grading"));
  const [year, setYear] = useState(String(scheme?.academicYear ?? currentAcademicYear()));
  const [bands, setBands] = useState<Band[]>(scheme ? asList<Band>(scheme.grades) : BOARD);
  const [pass, setPass] = useState(String(scheme?.passPercentage ?? "33"));
  const [each, setEach] = useState(Boolean(scheme?.requirePassInEachSubject ?? true));
  const setBand = (i: number, k: keyof Band, v: string) => setBands((bs) => bs.map((b, j) => (j === i ? { ...b, [k]: k === "grade" || k === "remarks" ? v : Number(v) } : b)));
  const m = useMutation(
    () => {
      const body = { name, academicYear: year, grades: bands, passPercentage: Number(pass), requirePassInEachSubject: each, ...(scheme ? {} : { isDefault: true }) };
      return scheme ? api.put(E.result.gradingScheme(String(scheme.id)), body) : api.post(E.result.gradingSchemes, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.result.gradingSchemes);
        onClose();
      },
    }
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={scheme ? t("school.grading.editScheme") : t("school.grading.newScheme")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("common.name")} error={m.fieldErrors.name}>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("common.academicYear")} error={m.fieldErrors.academicYear}>
            <Input value={year} onChange={(e) => setYear(e.target.value)} className="ltr-nums" />
          </Field>
          <Field label={t("school.grading.passPercentage")}>
            <Input type="number" min={0} max={100} value={pass} onChange={(e) => setPass(e.target.value)} />
          </Field>
        </FormGrid>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="p-1 text-start">{t("school.grading.grade")}</th>
                <th className="p-1 text-start">{t("school.grading.min")}</th>
                <th className="p-1 text-start">{t("school.grading.max")}</th>
                <th className="p-1 text-start">{t("school.grading.gpa")}</th>
                <th className="p-1 text-start">{t("school.grading.remark")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {bands.map((b, i) => (
                <tr key={i}>
                  <td className="p-1">
                    <Input aria-label={t("school.grading.grade")} value={b.grade} onChange={(e) => setBand(i, "grade", e.target.value)} className="h-9 w-16" />
                  </td>
                  <td className="p-1">
                    <Input aria-label={t("school.grading.min")} type="number" value={b.minPercentage} onChange={(e) => setBand(i, "minPercentage", e.target.value)} className="h-9 w-20" />
                  </td>
                  <td className="p-1">
                    <Input aria-label={t("school.grading.max")} type="number" value={b.maxPercentage} onChange={(e) => setBand(i, "maxPercentage", e.target.value)} className="h-9 w-20" />
                  </td>
                  <td className="p-1">
                    <Input aria-label={t("school.grading.gpa")} type="number" step="0.1" value={b.gpa} onChange={(e) => setBand(i, "gpa", e.target.value)} className="h-9 w-16" />
                  </td>
                  <td className="p-1">
                    <Input aria-label={t("school.grading.remark")} value={b.remarks ?? ""} onChange={(e) => setBand(i, "remarks", e.target.value)} className="h-9" />
                  </td>
                  <td className="p-1">
                    <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => setBands((bs) => bs.filter((_, j) => j !== i))}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {m.fieldErrors.grades && <p className="text-xs text-destructive">{m.fieldErrors.grades}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setBands((bs) => [...bs, { grade: "", minPercentage: 0, maxPercentage: 0, gpa: 0 }])}>
            <Plus /> {t("school.grading.addBand")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setBands(BOARD)}>
            <Wand2 /> {t("school.grading.boardPreset")}
          </Button>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={each} onChange={(e) => setEach(e.target.checked)} /> {t("school.grading.eachSubject")}
        </label>
      </div>
    </Modal>
  );
}

function CompilePanel() {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const [scope, setScope] = useState({ classId: "", sectionId: "", academicYear: currentAcademicYear(), term: "FIRST" });
  const body = () => ({ classId: scope.classId, ...(scope.sectionId ? { sectionId: scope.sectionId } : {}), academicYear: scope.academicYear, term: scope.term });
  const compile = useMutation(() => api.post<Rec>(E.result.compile, body()), {
    onSuccess: ({ data }) => toast.success(t("school.grading.compiled", { n: pickNum(data, "compiled", "count", "results") || asList(data).length })),
  });
  const publish = useMutation((on: boolean) => api.post(on ? E.result.publish : E.result.unpublish, body()), { onSuccess: () => toast.success(t("school.grading.published")) });
  const err = compile.error ?? publish.error;
  return (
    <Panel className="h-fit xl:col-span-2" title={t("school.grading.results")} description={t("school.grading.resultsHint")}>
      <div className="space-y-4">
        <FormError message={err?.message} />
        <FormGrid>
          <Field label={t("common.class")}>
            <Select value={scope.classId} onChange={(e) => setScope((p) => ({ ...p, classId: e.target.value, sectionId: "" }))} options={classOptions} placeholder={t("common.selectClass")} />
          </Field>
          <Field label={t("common.section")} optional>
            <Select value={scope.sectionId} onChange={(e) => setScope((p) => ({ ...p, sectionId: e.target.value }))} options={sectionsOf(scope.classId)} placeholder={t("comms.compose.allSections")} disabled={!scope.classId} />
          </Field>
          <Field label={t("school.reports.term")}>
            <Select value={scope.term} onChange={(e) => setScope((p) => ({ ...p, term: e.target.value }))} options={["FIRST", "SECOND", "THIRD", "FINAL"].map((x) => ({ value: x, label: tx(`classroom.terms.${x}`) }))} />
          </Field>
          <Field label={t("common.academicYear")}>
            <Input value={scope.academicYear} onChange={(e) => setScope((p) => ({ ...p, academicYear: e.target.value }))} className="ltr-nums" />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap gap-2">
          <Button loading={compile.pending} disabled={!scope.classId} onClick={() => void compile.run()}>
            <Sigma /> {t("school.grading.compile")}
          </Button>
          <Button variant="outline" loading={publish.pending} disabled={!scope.classId} onClick={() => void publish.run(true)}>
            <Eye /> {t("school.grading.publish")}
          </Button>
          <Button variant="ghost" disabled={!scope.classId || publish.pending} onClick={() => void publish.run(false)}>
            <EyeOff /> {t("school.grading.unpublish")}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

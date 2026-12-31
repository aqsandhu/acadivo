"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Eye, EyeOff, Pencil, Plus, Sigma, Trash2, Wand2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn, currentAcademicYear } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { MenuItem, RowMenu } from "@/components/feature/school/RowMenu";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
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

export function GradingManager() {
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
      <div className="grid items-start gap-6 xl:grid-cols-5">
        <CompilePanel />
        <Panel
          className="xl:col-span-3"
          title={t("school.grading.schemes")}
          description={t("school.grading.schemesSub")}
          action={
            <Button variant="outline" onClick={() => setEdit(null)}>
              <Plus /> {t("school.grading.newScheme")}
            </Button>
          }
        >
          {q.initialLoading ? (
            <ListSkeleton rows={3} />
          ) : q.error && !q.data ? (
            <ErrorState error={q.error} onRetry={() => void q.reload()} />
          ) : schemes.length === 0 ? (
            <EmptyState compact title={t("school.grading.noScheme")} description={t("school.grading.noSchemeBody")} action={<Button onClick={() => setEdit(null)}>{t("school.grading.newScheme")}</Button>} />
          ) : (
            <div className="space-y-4">
              {schemes.map((s) => {
                const bands = asList<Band>(s.grades);
                return (
                  <article key={String(s.id)} className={cn("rounded-2xl border p-4", s.isDefault && "border-area-violet/35 bg-area-violet/[.04]")} data-testid="grading-scheme">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-semibold">{String(s.name)}</h3>
                      <span className="text-sm text-muted-foreground ltr-nums">{String(s.academicYear ?? "")}</span>
                      {s.isDefault && (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3 w-3" /> {t("school.grading.default")}
                        </Badge>
                      )}
                      <div className="ms-auto flex items-center gap-1">
                        {!s.isDefault && (
                          <Button size="sm" variant="outline" onClick={() => void act(() => api.put(E.result.setDefaultScheme(String(s.id))), t("common.savedOk"))}>
                            {t("school.grading.makeDefault")}
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setEdit(s)}>
                          <Pencil /> {t("common.edit")}
                        </Button>
                        <RowMenu label={`${t("common.more")} — ${String(s.name)}`}>
                          <MenuItem
                            icon={<Trash2 />}
                            danger
                            onSelect={async () => {
                              if (await confirm({ title: t("common.confirmDelete"), body: String(s.name), danger: true, confirmLabel: t("common.delete") })) void act(() => api.delete(E.result.gradingScheme(String(s.id))), t("common.deletedOk"));
                            }}
                          >
                            {t("school.grading.deleteScheme")}
                          </MenuItem>
                        </RowMenu>
                      </div>
                    </div>
                    {/* The grade ladder: best grade first, the failing one in red. */}
                    <ol className="grid grid-cols-4 gap-1.5 sm:grid-cols-7" aria-label={t("school.grading.grade")}>
                      {bands.map((b, i) => {
                        const fail = s.passPercentage != null && Number(b.maxPercentage) < Number(s.passPercentage);
                        return (
                          <li
                            key={b.grade}
                            className={cn("rounded-xl px-2 py-2 text-center", fail ? "bg-destructive/10" : "bg-area-violet/[.12] dark:bg-area-violet/[.16]")}
                            style={fail ? undefined : { opacity: 1 - (i / Math.max(1, bands.length)) * 0.45 }}
                          >
                            <p className={cn("font-display text-lg font-semibold leading-tight", fail ? "text-[hsl(var(--destructive-ink))]" : "text-area-violet")}>{b.grade}</p>
                            <p className="whitespace-nowrap text-xs text-foreground ltr-nums">
                              {Math.round(b.minPercentage)}–{Math.round(b.maxPercentage)}%
                            </p>
                          </li>
                        );
                      })}
                    </ol>
                    {s.passPercentage != null && (
                      <p className="mt-3 text-sm text-muted-foreground">
                        {t("school.grading.passMarkValue", { n: String(s.passPercentage) })}
                        {s.requirePassInEachSubject ? ` · ${t("school.grading.eachSubject")}` : ""}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </Panel>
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
  const { confirm, dialog } = useConfirm();
  const { classes, classOptions, sectionsOf, data: classesData } = useClasses();
  const [scope, setScope] = useState({ classId: "", sectionId: "", academicYear: currentAcademicYear(), term: "FIRST" });
  const [done, setDone] = useState<{ kind: "compiled" | "published" | "hidden"; n?: number; label: string } | null>(null);
  // Never start on "choose a class": the first class is ready.
  useEffect(() => {
    if (!scope.classId && classes.length) setScope((p) => ({ ...p, classId: classes[0]!.id }));
  }, [classes, scope.classId]);
  const change = (patch: Partial<typeof scope>) => {
    setScope((p) => ({ ...p, ...patch }));
    setDone(null);
  };
  const sections = sectionsOf(scope.classId);
  const label = [classOptions.find((c) => c.value === scope.classId)?.label, sections.find((x) => x.value === scope.sectionId)?.label].filter(Boolean).join(" – ") + ` · ${tx(`classroom.terms.${scope.term}`)}`;
  const body = () => ({ classId: scope.classId, ...(scope.sectionId ? { sectionId: scope.sectionId } : {}), academicYear: scope.academicYear, term: scope.term });
  const compile = useMutation(() => api.post<Rec>(E.result.compile, body()), {
    onSuccess: ({ data }) => {
      const n = pickNum(data, "compiled", "count", "results") || asList(data).length;
      toast.success(t("school.grading.compiled", { n }));
      setDone({ kind: "compiled", n, label });
    },
  });
  const publish = useMutation(async (on: boolean) => {
    await api.post(on ? E.result.publish : E.result.unpublish, body());
    toast.success(on ? t("school.grading.published") : t("school.grading.hidden"));
    setDone({ kind: on ? "published" : "hidden", label });
  });
  const askPublish = async () => {
    if (await confirm({ title: t("school.grading.publishAsk", { label }), body: t("school.grading.publishAskBody"), confirmLabel: t("school.grading.publish") })) void publish.run(true);
  };
  const askHide = async () => {
    if (await confirm({ title: t("school.grading.hideAsk", { label }), body: t("school.grading.hideAskBody"), danger: true, canUndo: true, confirmLabel: t("school.grading.unpublish") })) void publish.run(false);
  };
  const err = compile.error ?? publish.error;
  const step = (n: number, text: string) => (
    <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-area-violet/[.14] font-display text-xs text-area-violet ltr-nums">{n}</span>
      {text}
    </p>
  );
  // A new school has no class to compile results for: say so instead of three steps that cannot work.
  if (classesData && classes.length === 0)
    return (
      <Panel className="xl:col-span-2" title={t("school.grading.results")} description={t("school.grading.resultsHint")}>
        <NeedFirst compact body={t("setup.needClassResults")} links={[{ to: "classes", label: t("setup.goClasses") }]} />
      </Panel>
    );
  return (
    <Panel className="xl:col-span-2" title={t("school.grading.results")} description={t("school.grading.resultsHint")}>
      <div className="space-y-5">
        <FormError message={err?.message} />
        <div>
          {step(1, t("school.grading.stepWhich"))}
          {classOptions.length > 0 && classOptions.length <= 8 ? (
            <ChipGroup single label={t("common.class")} value={[scope.classId]} onChange={(v) => change({ classId: v[0] ?? "", sectionId: "" })} options={classOptions} />
          ) : (
            <Field label={t("common.class")}>
              <Select value={scope.classId} onChange={(e) => change({ classId: e.target.value, sectionId: "" })} options={classOptions} placeholder={t("common.selectClass")} />
            </Field>
          )}
          {sections.length > 1 && (
            <ChipGroup single className="mt-2" label={t("common.section")} value={[scope.sectionId]} onChange={(v) => change({ sectionId: v[0] ?? "" })} options={[{ value: "", label: t("comms.compose.allSections") }, ...sections]} />
          )}
          <ChipGroup single className="mt-2" label={t("school.reports.term")} value={[scope.term]} onChange={(v) => change({ term: v[0] ?? "FIRST" })} options={["FIRST", "SECOND", "THIRD", "FINAL"].map((x) => ({ value: x, label: tx(`classroom.terms.${x}`) }))} />
          <details className="mt-3 text-sm">
            <summary className="inline-flex min-h-9 cursor-pointer items-center text-muted-foreground hover:text-foreground">{t("school.grading.moreOptions")}</summary>
            <div className="mt-2 max-w-[12rem]">
              <Field label={t("common.academicYear")}>
                <Input value={scope.academicYear} onChange={(e) => change({ academicYear: e.target.value })} className="ltr-nums" />
              </Field>
            </div>
          </details>
        </div>
        <div>
          {step(2, t("school.grading.stepCompile"))}
          <Button className="w-full sm:w-auto" loading={compile.pending} onClick={() => (scope.classId ? void compile.run() : toast.info(t("school.exams.needClass")))}>
            <Sigma /> {t("school.grading.compile")}
          </Button>
        </div>
        <div>
          {step(3, t("school.grading.stepPublish"))}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={done?.kind === "compiled" ? "default" : "outline"} loading={publish.pending} onClick={() => (scope.classId ? void askPublish() : toast.info(t("school.exams.needClass")))}>
              <Eye /> {t("school.grading.publish")}
            </Button>
            <Button variant="ghost" className="text-muted-foreground" disabled={publish.pending} onClick={() => (scope.classId ? void askHide() : toast.info(t("school.exams.needClass")))}>
              <EyeOff /> {t("school.grading.unpublish")}
            </Button>
          </div>
        </div>
        {done && (
          <div className="flex items-center gap-3 rounded-2xl bg-success/10 p-3.5" role="status" data-testid="grading-done">
            <DrawnTick size={40} />
            <div className="min-w-0 text-sm">
              <p className="font-semibold">
                {done.kind === "compiled" ? t("school.grading.compiled", { n: done.n ?? 0 }) : done.kind === "published" ? t("school.grading.published") : t("school.grading.hidden")}
              </p>
              <p className="text-muted-foreground">
                {done.label}
                {done.kind === "compiled" ? ` · ${t("school.grading.nextPublish")}` : done.kind === "published" ? ` · ${t("school.grading.nextSeen")}` : ""}
              </p>
            </div>
          </div>
        )}
      </div>
      {dialog}
    </Panel>
  );
}
